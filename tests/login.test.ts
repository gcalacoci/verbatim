import { sql } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword, listUsers, normalizeUsername, passwordProblem, resetPassword, verifyPassword } from "../src/auth.js";
import { sessions, users } from "../src/db/schema.js";
import { ingestFile } from "../src/ingest.js";
import { safeNext } from "../src/login.js";
import { createApp } from "../src/server.js";
import {
  PASSWORD,
  cookieHeader,
  freshDb,
  loginVia,
  openForm,
  pageToken,
  postForm,
  readFixture,
  registerVia,
  setCookies,
  withCookie,
} from "./helpers.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

let db: Awaited<ReturnType<typeof freshDb>>;
let now = new Date("2026-12-15T10:00:00Z");
let app: ReturnType<typeof createApp>;
const advance = (ms: number) => (now = new Date(now.getTime() + ms));

beforeAll(async () => {
  db = await freshDb();
  app = createApp(db, { now: () => now });
});
beforeEach(async () => {
  now = new Date("2026-12-15T10:00:00Z");
  await db.execute(sql`truncate sessions, invites, settings, users cascade`);
});
afterEach(() => vi.restoreAllMocks());

async function admin(name = "admin.one") {
  const r = await registerVia(app, name);
  return withCookie(app, r.cookie);
}

/** The admin makes an invite; returns the token from the shown URL. */
async function makeInvite(a: ReturnType<typeof withCookie>) {
  const csrf = await pageToken(a);
  const html = await (await postForm(a, "/admin/invite", { csrf }, "", { cookie: a.cookie })).text();
  return /\/register\?invite=([\w-]+)/.exec(html)![1]!;
}

describe("registration", () => {
  it("the first user becomes admin and is logged in", async () => {
    const form = await openForm(app, "/register");
    expect(form.res.status).toBe(200);
    const res = await postForm(app, "/register", { csrf: form.csrf, username: "Ana.Test", password: PASSWORD, password2: PASSWORD }, form.cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(setCookies(res)["verbatim_session"]).toBeTruthy();
    const [u] = await db.select().from(users);
    expect(u!.username).toBe("ana.test"); // lower-cased
    expect(u!.isAdmin).toBe(true);
    expect(u!.passwordHash).not.toContain(PASSWORD);
  });

  it("a second registration is refused while closed", async () => {
    await admin();
    const page = await app.request("/register");
    expect(page.status).toBe(403);
    expect(await page.text()).toContain("Registration is closed");
    const form = await openForm(app, "/login"); // a valid pre-login token, but registration is shut
    const res = await postForm(app, "/register", { csrf: form.csrf, username: "second", password: PASSWORD, password2: PASSWORD }, form.cookie);
    expect(res.status).toBe(403);
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("rejects a short password, a mismatch and a bad username", async () => {
    const form = await openForm(app, "/register");
    const send = (f: Record<string, string>) => postForm(app, "/register", { csrf: form.csrf, ...f }, form.cookie);
    expect((await send({ username: "ana.test", password: "short", password2: "short" })).status).toBe(400);
    expect((await send({ username: "ana.test", password: PASSWORD, password2: PASSWORD + "x" })).status).toBe(400);
    expect((await send({ username: "a b", password: PASSWORD, password2: PASSWORD })).status).toBe(400);
    expect(await db.select().from(users)).toHaveLength(0);
    expect(passwordProblem("123456789")).toMatch(/10/);
    expect(passwordProblem("1234567890")).toBeNull();
    expect(normalizeUsername(" Ana.Test ")).toBe("ana.test");
  });

  it("refuses a username that is already taken", async () => {
    const a = await admin("taken.name");
    const csrf = await pageToken(a);
    await postForm(a, "/admin/registration/open", { csrf }, a.cookie);
    const res = await registerVia(app, "Taken.Name");
    expect(res.res.status).toBe(400);
    expect(await res.res.text()).toContain("taken");
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("an invite works once, then fails", async () => {
    const a = await admin();
    const token = await makeInvite(a);
    const first = await registerVia(app, "invited.one", PASSWORD, token);
    expect(first.res.status).toBe(303);
    const rows = await db.select().from(users).where(sql`username = 'invited.one'`);
    expect(rows[0]!.isAdmin).toBe(false);
    const again = await registerVia(app, "invited.two", PASSWORD, token);
    expect(again.res.status).toBe(403);
    expect((await app.request(`/register?invite=${token}`)).status).toBe(403);
    expect(await db.select().from(users)).toHaveLength(2);
  });

  it("an invite is shown as a full URL and expires after 7 days", async () => {
    const a = await admin();
    const token = await makeInvite(a);
    advance(7 * DAY - MIN);
    expect((await app.request(`/register?invite=${token}`)).status).toBe(200);
    advance(2 * MIN);
    expect((await app.request(`/register?invite=${token}`)).status).toBe(403);
    expect((await registerVia(app, "late.comer", PASSWORD, token)).res.status).toBe(403);
  });

  it("the invite link carries the request host", async () => {
    const a = await admin();
    const csrf = await pageToken(a);
    const res = await app.request("http://verbatim.example.org/admin/invite", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: a.cookie },
      body: `csrf=${csrf}`,
    });
    expect(await res.text()).toMatch(/value="http:\/\/verbatim\.example\.org\/register\?invite=[\w-]+"/);
  });

  it("an open window allows registration, then closes by time or by the button", async () => {
    const a = await admin();
    const csrf = await pageToken(a);
    expect((await postForm(a, "/admin/registration/open", { csrf }, a.cookie)).status).toBe(303);
    expect((await app.request("/register")).status).toBe(200);
    expect((await registerVia(app, "window.user")).res.status).toBe(303);
    advance(24 * HOUR + MIN);
    expect((await app.request("/register")).status).toBe(403);

    await postForm(a, "/admin/registration/open", { csrf }, a.cookie);
    expect((await app.request("/register")).status).toBe(200);
    await postForm(a, "/admin/registration/close", { csrf }, a.cookie);
    expect((await app.request("/register")).status).toBe(403);
  });
});

describe("login page register link", () => {
  const link = async () => (await app.request("/login")).text().then((h) => h.includes('href="/register"'));

  it("is shown while there are no users", async () => {
    expect(await link()).toBe(true);
  });

  it("is hidden once the first user exists and registration is closed", async () => {
    await admin();
    expect(await link()).toBe(false);
  });

  it("is shown while the registration window is open", async () => {
    const a = await admin();
    const csrf = await pageToken(a);
    await postForm(a, "/admin/registration/open", { csrf }, a.cookie);
    expect(await link()).toBe(true);
    advance(25 * HOUR);
    expect(await link()).toBe(false);
  });
});

describe("login", () => {
  beforeEach(async () => {
    await admin("lina.test");
    await db.delete(sessions); // the registration's own session is not under test
  });

  it("accepts the right password and refuses a wrong one the same way for a missing user", async () => {
    const ok = await loginVia(app, "LINA.test");
    expect(ok.res.status).toBe(303);
    expect(ok.cookie).toMatch(/^verbatim_session=/);
    const wrong = await loginVia(app, "lina.test", "wrong-password-1");
    const ghost = await loginVia(app, "nobody.here", "wrong-password-1");
    expect(wrong.res.status).toBe(401);
    expect(ghost.res.status).toBe(401);
    expect(wrong.cookie).toBe("");
    const a = (await wrong.res.text()).replace(/value="[^"]*"/g, "");
    const b = (await ghost.res.text()).replace(/value="[^"]*"/g, "");
    expect(a).toContain("Wrong username or password.");
    expect(a).toBe(b.replace("nobody.here", "lina.test"));
  });

  it("locks the account after 5 failures in a row and unlocks after 15 minutes", async () => {
    for (let i = 0; i < 5; i++) expect((await loginVia(app, "lina.test", "wrong-password-1")).res.status).toBe(401);
    const locked = await loginVia(app, "lina.test"); // right password, still refused
    expect(locked.res.status).toBe(429);
    expect(locked.cookie).toBe("");
    expect(await locked.res.text()).toContain("Try again in 15 minutes");
    advance(14 * MIN);
    expect((await loginVia(app, "lina.test")).res.status).toBe(429);
    advance(2 * MIN);
    expect((await loginVia(app, "lina.test")).res.status).toBe(303);
  });

  it("a success resets the failure count", async () => {
    for (let i = 0; i < 4; i++) await loginVia(app, "lina.test", "wrong-password-1");
    expect((await loginVia(app, "lina.test")).res.status).toBe(303);
    for (let i = 0; i < 4; i++) await loginVia(app, "lina.test", "wrong-password-1");
    expect((await loginVia(app, "lina.test")).res.status).toBe(303);
  });

  it("sets a cookie that is HttpOnly, SameSite=Lax, Path=/, Secure and lasts 30 days", async () => {
    const { res } = await loginVia(app, "lina.test");
    const line = res.headers.getSetCookie().find((l) => l.startsWith("verbatim_session="))!;
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/SameSite=Lax/i);
    expect(line).toMatch(/Path=\//);
    expect(line).toMatch(/Secure/i);
    expect(line).toMatch(/Max-Age=2592000/);
    const row = (await db.select().from(sessions))[0]!;
    expect(row.expiresAt.getTime() - now.getTime()).toBe(30 * DAY);
    expect(row.id).not.toBe(setCookies(res)["verbatim_session"]); // only the hash is stored
  });

  it("COOKIE_SECURE=false and a shorter session are honoured", async () => {
    const plain = createApp(db, { now: () => now, cookieSecure: false, sessionDays: 2 });
    const { res } = await loginVia(plain, "lina.test");
    const line = res.headers.getSetCookie().find((l) => l.startsWith("verbatim_session="))!;
    expect(line).not.toMatch(/Secure/i);
    expect(line).toMatch(/Max-Age=172800/);
  });

  it("logout ends the session", async () => {
    const { cookie } = await loginVia(app, "lina.test");
    const me = withCookie(app, cookie);
    expect((await me.request("/")).status).toBe(200);
    const csrf = await pageToken(me, "/");
    const res = await postForm(me, "/logout", { csrf }, cookie);
    expect(res.status).toBe(303);
    expect(await db.select().from(sessions)).toHaveLength(0);
    expect((await me.request("/")).status).toBe(302); // the old cookie is dead
  });

  it("an expired session is refused, and expired rows are cleaned at the next login", async () => {
    const { cookie } = await loginVia(app, "lina.test");
    advance(30 * DAY + MIN);
    const res = await withCookie(app, cookie).request("/");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toMatch(/^\/login/);
    expect(await db.select().from(sessions)).toHaveLength(1);
    await loginVia(app, "lina.test");
    expect(await db.select().from(sessions)).toHaveLength(1); // the old row is gone, the new one stays
  });

  it("shows the username and a logout button in the page header", async () => {
    const { cookie } = await loginVia(app, "lina.test");
    const html = await (await withCookie(app, cookie).request("/")).text();
    expect(html).toContain("lina.test");
    expect(html).toContain('action="/logout"');
  });

  it("next= keeps same-site paths and drops anything else", async () => {
    const go = async (next: string) => (await loginVia(app, "lina.test", PASSWORD, next)).res.headers.get("location");
    expect(await go("/m/abc?q=x")).toBe("/m/abc?q=x");
    expect(await go("https://evil.example/")).toBe("/");
    expect(await go("//evil.example/")).toBe("/");
    expect(await go("/\\evil.example")).toBe("/");
    expect(safeNext("javascript:alert(1)")).toBe("/");
    expect(safeNext(undefined)).toBe("/");
    expect(safeNext("/ok")).toBe("/ok");
  });
});

describe("guard", () => {
  it("sends every page to /login with the way back, and /api to a 401", async () => {
    await admin();
    for (const path of ["/", "/?q=budget", "/m/00000000-0000-4000-8000-000000000000", "/admin", "/anything"]) {
      const res = await app.request(path, { redirect: "manual" });
      expect(res.status, path).toBe(302);
      expect(res.headers.get("location"), path).toBe(`/login?next=${encodeURIComponent(path)}`);
    }
    const api = await app.request("/api/search?q=morning");
    expect(api.status).toBe(401);
    expect(await api.json()).toEqual({ error: "login required" });
  });

  it("leaves /healthz, /login, /register and the stylesheet open", async () => {
    await admin();
    expect((await app.request("/healthz")).status).toBe(200);
    expect((await app.request("/login")).status).toBe(200);
    expect((await app.request("/register")).status).toBe(403); // reachable, just closed
    expect((await app.request("/style.css")).status).toBe(200);
  });

  it("lets a logged-in user through to the search API", async () => {
    const me = await admin();
    await ingestFile({ name: "2026-03-04 10-00 Weekly.md", text: readFixture("calendar-three-speakers.md") }, db, "m");
    expect((await me.request("/api/search?q=morning")).status).toBe(200);
  });
});

describe("cross-site protection", () => {
  it("refuses a POST without a form token", async () => {
    await admin("lina.test");
    const form = await openForm(app, "/login");
    expect((await postForm(app, "/login", { username: "lina.test", password: PASSWORD }, form.cookie)).status).toBe(403);
    expect((await postForm(app, "/login", { csrf: "wrong", username: "lina.test", password: PASSWORD }, form.cookie)).status).toBe(403);
    expect((await postForm(app, "/login", { csrf: form.csrf, username: "lina.test", password: PASSWORD })).status).toBe(403); // no cookie
    const { cookie } = await loginVia(app, "lina.test");
    expect((await postForm(app, "/logout", {}, cookie)).status).toBe(403);
    expect((await postForm(app, "/logout", { csrf: form.csrf }, cookie)).status).toBe(403); // a pre-login token is no session token
    expect((await postForm(app, "/admin/invite", {}, cookie)).status).toBe(403);
  });

  it("refuses a POST from another origin even with valid tokens", async () => {
    await admin("lina.test");
    const form = await openForm(app, "/login");
    const body = { csrf: form.csrf, username: "lina.test", password: PASSWORD };
    expect((await postForm(app, "/login", body, form.cookie, { origin: "https://evil.example" })).status).toBe(403);
    expect((await postForm(app, "/login", body, form.cookie, { origin: "null" })).status).toBe(403);
    expect((await postForm(app, "/login", body, form.cookie, { origin: "http://localhost" })).status).toBe(303);
  });
});

describe("admin", () => {
  it("is for admins only", async () => {
    const a = await admin();
    const token = await makeInvite(a);
    const { cookie } = await registerVia(app, "plain.user", PASSWORD, token);
    const me = withCookie(app, cookie);
    expect((await me.request("/admin")).status).toBe(403);
    const csrf = await pageToken(me, "/");
    expect((await postForm(me, "/admin/invite", { csrf }, cookie)).status).toBe(403);
    expect((await postForm(me, "/admin/registration/open", { csrf }, cookie)).status).toBe(403);
    expect((await a.request("/admin")).status).toBe(200);
    const html = await (await a.request("/admin")).text();
    expect(html).toContain("plain.user");
  });
});

describe("command line helpers", () => {
  it("reset-password changes the hash, clears the lockout and ends sessions", async () => {
    await admin("lina.test");
    const old = (await db.select().from(users))[0]!.passwordHash;
    for (let i = 0; i < 5; i++) await loginVia(app, "lina.test", "wrong-password-1");
    expect((await loginVia(app, "lina.test")).res.status).toBe(429);
    expect(await resetPassword(db, "Lina.Test", "brand-new-password")).toBe(true);
    const row = (await db.select().from(users))[0]!;
    expect(row.passwordHash).not.toBe(old);
    expect(row.failedLogins).toBe(0);
    expect(row.lockedUntil).toBeNull();
    expect(await db.select().from(sessions)).toHaveLength(0);
    expect((await loginVia(app, "lina.test")).res.status).toBe(401);
    expect((await loginVia(app, "lina.test", "brand-new-password")).res.status).toBe(303);
    expect(await resetPassword(db, "ghost.user", "brand-new-password")).toBe(false);
    await expect(resetPassword(db, "lina.test", "short")).rejects.toThrow(/10/);
  });

  it("lists users and hashes with a random salt", async () => {
    await admin("lina.test");
    const list = await listUsers(db);
    expect(list.map((u) => [u.username, u.isAdmin])).toEqual([["lina.test", true]]);
    const h1 = await hashPassword(PASSWORD);
    const h2 = await hashPassword(PASSWORD);
    expect(h1).not.toBe(h2);
    expect(h1.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword(PASSWORD, h1)).toBe(true);
    expect(await verifyPassword(PASSWORD + "x", h1)).toBe(false);
    expect(await verifyPassword(PASSWORD, "garbage")).toBe(false);
  });
});

describe("secrets stay out of output", () => {
  it("no password in any page or log line", async () => {
    const secret = "very-distinct-secret-777";
    const spies = (["log", "error", "warn", "info", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const pages: string[] = [];
    const form = await openForm(app, "/register");
    const bad = await postForm(app, "/register", { csrf: form.csrf, username: "ok.name", password: secret, password2: secret + "x" }, form.cookie);
    pages.push(await bad.text());
    const r = await registerVia(app, "ok.name", secret);
    pages.push(await (await app.request("/", { headers: { cookie: r.cookie } })).text());
    pages.push(await (await app.request("/admin", { headers: { cookie: r.cookie } })).text());
    const wrong = await loginVia(app, "ok.name", secret + "nope");
    pages.push(await wrong.res.text());
    const good = await loginVia(app, "ok.name", secret);
    pages.push(good.res.headers.get("location") ?? "", cookieHeader(setCookies(good.res)));
    for (const p of pages) expect(p).not.toContain(secret);
    const logged = spies.flatMap((s) => s.mock.calls.map((c) => c.join(" "))).join("\n");
    expect(logged).not.toContain(secret);
  });
});
