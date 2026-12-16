import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import {
  createInvite,
  createSession,
  csrfFor,
  deleteSession,
  findSession,
  listUsers,
  login,
  newToken,
  openRegistration,
  registerMode,
  registerUser,
  sameSecret,
  setRegistrationWindow,
  type SessionUser,
} from "./auth.js";
import { settings } from "./db/schema.js";
import { createSource, issueToken, listSources, revokeSource } from "./sources.js";
import type { Db } from "./ingest.js";
import { esc, formatDateTime, page } from "./view.js";

/** Login, registration, the admin page, the session guard and CSRF checks. */

export const SESSION_COOKIE = "verbatim_session";
export const CSRF_COOKIE = "verbatim_csrf";

export type AppEnv = { Variables: { user: SessionUser | null; csrf: string } };

export interface AuthOptions {
  now: () => Date;
  cookieSecure: boolean;
  sessionDays: number;
  timezone: string;
  /** Demo only: no login at all. */
  disabled: boolean;
}

const OPEN_PATHS = new Set(["/healthz", "/login", "/register", "/style.css"]);
/** Machine endpoints with their own bearer-token check: no browser session, no form token. */
export const TOKEN_PATHS = new Set(["/api/v1/meetings"]);
const bar = (extra: string) => `<header class="bar"><div class="bar-row"><a class="brand" href="/">verbatim</a>${extra}</div></header>`;

/** Same-site paths only: anything else becomes "/". */
export function safeNext(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  if (raw.includes("\\") || /[\u0000-\u001f\u007f]/.test(raw)) return "/";
  try {
    return new URL(raw, "http://same.invalid").origin === "http://same.invalid" ? raw : "/";
  } catch {
    return "/";
  }
}

/** The nav links, the username and a logout button for the page header; empty when nobody is logged in. */
export function headerTools(c: Context<AppEnv>): string {
  const user = c.get("user");
  if (!user) return "";
  const path = c.req.path;
  const cur = (on: boolean) => (on ? ` aria-current="page"` : "");
  return (
    `<nav class="tools" aria-label="Main"><a href="/"${cur(path === "/" || path.startsWith("/m/"))}>Meetings</a>` +
    (user.isAdmin ? `<a href="/admin"${cur(path.startsWith("/admin"))}>Admin</a>` : "") +
    `</nav>` +
    `<div class="account"><span class="who" title="${esc(user.username)}">${esc(user.username)}</span>` +
    `<form class="logout" method="post" action="/logout"><input type="hidden" name="csrf" value="${esc(c.get("csrf"))}"><button class="btn quiet">Log out</button></form></div>`
  );
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

export function mountAuth(app: Hono<AppEnv>, db: Db, o: AuthOptions): void {
  const cookieBase = { httpOnly: true, sameSite: "Lax", path: "/", secure: o.cookieSecure } as const;

  const sameOrigin = (c: Context<AppEnv>, origin: string): boolean => {
    let host: string;
    try {
      host = new URL(origin).host;
    } catch {
      return false; // "null" and other junk
    }
    const allowed = [c.req.header("host"), c.req.header("x-forwarded-host"), new URL(c.req.url).host];
    return allowed.some((h) => h !== undefined && h.toLowerCase() === host.toLowerCase());
  };

  // 1. A POST with an Origin from another site is refused before anything else.
  app.use("*", async (c, next) => {
    if (c.req.method === "POST") {
      const origin = c.req.header("origin");
      if (origin !== undefined && !sameOrigin(c, origin)) return c.text("Forbidden: cross-origin request.", 403);
    }
    await next();
  });

  // 2. Who is this, and are they allowed here?
  app.use("*", async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const user = token && !o.disabled ? await findSession(db, token, o.now()) : null;
    c.set("user", user);
    c.set("csrf", user && token ? csrfFor(token) : "");
    if (!o.disabled && !TOKEN_PATHS.has(c.req.path) && !user && !OPEN_PATHS.has(c.req.path)) {
      if (c.req.path.startsWith("/api/")) return c.json({ error: "login required" }, 401);
      const here = c.req.path + new URL(c.req.url).search;
      return c.redirect(c.req.method === "GET" ? `/login?next=${encodeURIComponent(here)}` : "/login", 302);
    }
    await next();
  });

  // 3. Every POST form carries a token: tied to the session, or (login, register) matching the pre-login cookie.
  app.use("*", async (c, next) => {
    if (c.req.method === "POST" && !o.disabled && !TOKEN_PATHS.has(c.req.path)) {
      const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
      const pre = c.req.path === "/login" || c.req.path === "/register";
      const expected = pre ? getCookie(c, CSRF_COOKIE) : c.get("csrf");
      if (!sameSecret(str(body.csrf), expected)) return c.text("Forbidden: missing or wrong form token.", 403);
    }
    await next();
  });

  const preToken = (c: Context<AppEnv>): string => {
    const have = getCookie(c, CSRF_COOKIE);
    if (have) return have;
    const t = newToken();
    setCookie(c, CSRF_COOKIE, t, cookieBase);
    return t;
  };

  const startSession = async (c: Context<AppEnv>, userId: string) => {
    const s = await createSession(db, userId, o.now(), o.sessionDays);
    setCookie(c, SESSION_COOKIE, s.token, { ...cookieBase, expires: s.expiresAt, maxAge: o.sessionDays * 86400 });
  };

  const field = (label: string, name: string, type: string, extra = "") =>
    `<label>${esc(label)}<input name="${name}" type="${type}" required ${extra}></label>`;

  const loginPage = async (c: Context<AppEnv>, next: string, username: string, error: string, status: 200 | 401 | 429) =>
    c.html(
      page(
        "Log in",
        bar(""),
        `<div class="auth"><h1>Log in</h1>${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}` +
          `<form class="form" method="post" action="/login"><input type="hidden" name="csrf" value="${esc(preToken(c))}"><input type="hidden" name="next" value="${esc(next)}">` +
          field("Username", "username", "text", `value="${esc(username)}" autocomplete="username" autocapitalize="none" autofocus`) +
          field("Password", "password", "password", `autocomplete="current-password"`) +
          `<button class="btn">Log in</button></form>` +
          ((await registerMode(db, o.now())) === "closed" ? "" : `<p><a href="/register">Create account</a></p>`) +
          `</div>`,
      ),
      status,
    );

  app.get("/login", async (c) => {
    const next = safeNext(c.req.query("next"));
    if (c.get("user")) return c.redirect(next, 302);
    return loginPage(c, next, "", "", 200);
  });

  app.post("/login", async (c) => {
    const body = await c.req.parseBody();
    const next = safeNext(body.next);
    const username = str(body.username);
    const r = await login(db, username, str(body.password), o.now(), o.sessionDays);
    if (r.ok) {
      setCookie(c, SESSION_COOKIE, r.token, { ...cookieBase, expires: r.expiresAt, maxAge: o.sessionDays * 86400 });
      return c.redirect(next, 303);
    }
    if (r.reason === "locked") {
      return loginPage(c, next, username, `Too many failed attempts. Try again in ${r.minutes} ${r.minutes === 1 ? "minute" : "minutes"}.`, 429);
    }
    return loginPage(c, next, username, "Wrong username or password.", 401);
  });

  app.post("/logout", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) await deleteSession(db, token);
    deleteCookie(c, SESSION_COOKIE, cookieBase);
    return c.redirect("/login", 303);
  });

  const closedPage = (c: Context<AppEnv>) =>
    c.html(
      page("Registration closed", bar(""), `<div class="auth"><h1>Registration is closed</h1><p class="lead">Ask the administrator for an invite link.</p><p><a href="/login">Log in</a></p></div>`),
      403,
    );

  const registerPage = (c: Context<AppEnv>, invite: string, username: string, error: string, status: 200 | 400) =>
    c.html(
      page(
        "Create account",
        bar(""),
        `<div class="auth"><h1>Create account</h1>${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}` +
          `<form class="form" method="post" action="/register"><input type="hidden" name="csrf" value="${esc(preToken(c))}"><input type="hidden" name="invite" value="${esc(invite)}">` +
          field("Username", "username", "text", `value="${esc(username)}" autocomplete="username" autocapitalize="none" autofocus`) +
          field("Password (at least 10 characters)", "password", "password", `autocomplete="new-password" minlength="10"`) +
          field("Password again", "password2", "password", `autocomplete="new-password" minlength="10"`) +
          `<button class="btn">Create account</button></form><p><a href="/login">I already have an account</a></p></div>`,
      ),
      status,
    );

  app.get("/register", async (c) => {
    if (c.get("user")) return c.redirect("/", 302);
    const invite = c.req.query("invite") ?? "";
    if ((await registerMode(db, o.now(), invite)) === "closed") return closedPage(c);
    return registerPage(c, invite, "", "", 200);
  });

  app.post("/register", async (c) => {
    const body = await c.req.parseBody();
    const invite = str(body.invite);
    const username = str(body.username);
    if (str(body.password) !== str(body.password2)) {
      if ((await registerMode(db, o.now(), invite)) === "closed") return closedPage(c);
      return registerPage(c, invite, username, "The two passwords differ.", 400);
    }
    const r = await registerUser(db, { username, password: str(body.password), inviteToken: invite || undefined }, o.now());
    if (!r.ok) return r.closed ? closedPage(c) : registerPage(c, invite, username, r.error, 400);
    await startSession(c, r.userId);
    return c.redirect("/", 303);
  });

  // ---- admin ----
  const adminPage = async (c: Context<AppEnv>, inviteUrl?: string) => {
    const user = c.get("user")!;
    const now = o.now();
    const [row] = await db.select().from(settings);
    const until = row?.registrationOpenUntil ?? null;
    const isOpen = until !== null && until > now;
    const rows = (await listUsers(db))
      .map(
        (u) =>
          `<tr><td data-label="Username"><strong>${esc(u.username)}</strong></td><td data-label="Role"><span class="pill${u.isAdmin ? " ok" : ""}">${u.isAdmin ? "admin" : "user"}</span></td>` +
          `<td data-label="Created" class="nowrap">${esc(formatDateTime(u.createdAt, o.timezone))}</td>` +
          `<td data-label="Status">${u.lockedUntil && u.lockedUntil > now ? `<span class="pill bad">locked</span>` : ""}</td></tr>`,
      )
      .join("");
    const tok = esc(c.get("csrf"));
    const post = (action: string, label: string, quiet = false) =>
      `<form method="post" action="${action}"><input type="hidden" name="csrf" value="${tok}"><button class="btn${quiet ? " quiet" : ""}">${esc(label)}</button></form>`;
    const body =
      `<h1>Admin</h1>` +
      (inviteUrl
        ? `<div class="notice"><p>One-time invite link, valid for 7 days. It is shown only now:</p><p><input class="invite" readonly value="${esc(inviteUrl)}" aria-label="Invite link"></p></div>`
        : "") +
      `<div class="section"><h2>Invites</h2>${post("/admin/invite", "Create invite link")}</div>` +
      `<div class="section"><h2>Registration</h2><p class="lead">${isOpen ? `Open until ${esc(formatDateTime(until, o.timezone))}.` : "Closed."}</p>` +
      `<div class="actions">${post("/admin/registration/open", "Open registration for 24 hours")}${isOpen ? post("/admin/registration/close", "Close registration", true) : ""}</div></div>` +
      `<div class="section"><h2>Sources</h2><p class="lead"><a href="/admin/sources">Manage sources and their tokens</a></p></div>` +
      `<h2>Users</h2><div class="table-wrap"><table><thead><tr><th>Username</th><th>Role</th><th>Created</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    return c.html(page("Admin", bar(headerTools(c)), body));
  };

  const forbidden = (c: Context<AppEnv>) =>
    c.html(page("Not allowed", bar(headerTools(c)), `<h1>Not allowed</h1><p>This page is for the administrator.</p>`), 403);
  const isAdmin = (c: Context<AppEnv>) => c.get("user")?.isAdmin === true;

  /** The origin the admin is using, so the invite link works from where they are. */
  const requestOrigin = (c: Context<AppEnv>): string => {
    const url = new URL(c.req.url);
    const proto = (c.req.header("x-forwarded-proto") ?? "").split(",")[0]!.trim();
    const hostHeader = (c.req.header("x-forwarded-host") ?? c.req.header("host") ?? "").split(",")[0]!.trim();
    const host = /^[A-Za-z0-9.\-:[\]]+$/.test(hostHeader) ? hostHeader : url.host;
    return `${proto === "http" || proto === "https" ? proto : url.protocol.replace(":", "")}://${host}`;
  };

  app.get("/admin", (c) => (isAdmin(c) ? adminPage(c) : forbidden(c)));
  app.post("/admin/invite", async (c) => {
    if (!isAdmin(c)) return forbidden(c);
    const token = await createInvite(db, c.get("user")!.id, o.now());
    return adminPage(c, `${requestOrigin(c)}/register?invite=${token}`);
  });
  app.post("/admin/registration/open", async (c) => {
    if (!isAdmin(c)) return forbidden(c);
    await openRegistration(db, o.now());
    return c.redirect("/admin", 303);
  });
  app.post("/admin/registration/close", async (c) => {
    if (!isAdmin(c)) return forbidden(c);
    await setRegistrationWindow(db, null);
    return c.redirect("/admin", 303);
  });

  // ---- sources ----
  const sourcesPage = async (c: Context<AppEnv>, shown?: { token: string; label: string }, error = "") => {
    const tok = esc(c.get("csrf"));
    const form = (action: string, label: string, cls = "") =>
      `<form method="post" action="${action}"><input type="hidden" name="csrf" value="${tok}"><button class="btn${cls ? ` ${cls}` : ""}">${esc(label)}</button></form>`;
    const rows = (await listSources(db))
      .map((s) => {
        const status = s.revokedAt ? "revoked" : s.tokenHash ? "active" : "no token";
        const tone = s.revokedAt ? "bad" : s.tokenHash ? "ok" : "warn";
        return (
          `<tr><td data-label="Tool"><strong>${esc(s.tool)}</strong></td><td data-label="Machine">${esc(s.machine)}</td><td data-label="Person">${esc(s.person)}</td>` +
          `<td data-label="Last seen" class="nowrap">${s.lastSeenAt ? esc(formatDateTime(s.lastSeenAt, o.timezone)) : "never"}</td><td data-label="Status"><span class="pill ${tone}">${status}</span></td>` +
          `<td class="actions-cell nowrap"><div class="actions">${form(`/admin/sources/${s.id}/token`, "New token", "quiet")}${s.revokedAt ? "" : form(`/admin/sources/${s.id}/revoke`, "Revoke", "danger")}</div></td></tr>`
        );
      })
      .join("");
    const body =
      `<h1>Sources</h1>` +
      (error ? `<p class="error" role="alert">${esc(error)}</p>` : "") +
      (shown
        ? `<div class="notice"><p>Token for ${esc(shown.label)}: copy it now, it is not shown again.</p><p><input class="invite" readonly value="${esc(shown.token)}" aria-label="Token"></p></div>`
        : "") +
      `<div class="section"><h2>Add a source</h2><form class="form" method="post" action="/admin/sources"><input type="hidden" name="csrf" value="${tok}">` +
      field("Tool (for example yogurt)", "tool", "text", `autocapitalize="none"`) +
      field("Machine", "machine", "text") +
      field("Person", "person", "text") +
      `<button class="btn">Create source and token</button></form></div>` +
      `<h2>Sources</h2><div class="table-wrap"><table><thead><tr><th>Tool</th><th>Machine</th><th>Person</th><th>Last seen</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>`;
    return c.html(page("Sources", bar(headerTools(c)), body));
  };

  app.get("/admin/sources", (c) => (isAdmin(c) ? sourcesPage(c) : forbidden(c)));
  app.post("/admin/sources", async (c) => {
    if (!isAdmin(c)) return forbidden(c);
    const body = await c.req.parseBody();
    const tool = str(body.tool).trim();
    const machine = str(body.machine).trim();
    const person = str(body.person).trim();
    if (!tool || !machine || !person) return sourcesPage(c, undefined, "Tool, machine and person are all required.");
    try {
      const r = await createSource(db, { tool, machine, person });
      return sourcesPage(c, { token: r.token, label: `${tool} on ${machine} for ${person}` });
    } catch {
      return sourcesPage(c, undefined, "That tool, machine and person already exist.");
    }
  });
  app.post("/admin/sources/:id/token", async (c) => {
    if (!isAdmin(c)) return forbidden(c);
    try {
      const token = await issueToken(db, c.req.param("id"));
      return sourcesPage(c, { token, label: "the source" });
    } catch {
      return sourcesPage(c, undefined, "Unknown source.");
    }
  });
  app.post("/admin/sources/:id/revoke", async (c) => {
    if (!isAdmin(c)) return forbidden(c);
    await revokeSource(db, c.req.param("id"), o.now()).catch(() => undefined);
    return c.redirect("/admin/sources", 303);
  });
}
