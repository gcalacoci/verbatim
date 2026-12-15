import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema.js";

export const FIXTURE_DIR = join(import.meta.dirname, "fixtures");

export function fixtureNames(): string[] {
  return readdirSync(FIXTURE_DIR).filter((n) => n.endsWith(".md")).sort();
}

export function readFixture(name: string): string {
  return readFileSync(join(FIXTURE_DIR, name), "utf8");
}

export async function freshDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: join(import.meta.dirname, "..", "drizzle") });
  return db;
}

// ---- login helpers (synthetic users only) -------------------------------------------------------

export const PASSWORD = "test-test-test";

type Requester = { request: (path: string, init?: RequestInit) => Response | Promise<Response> };

/** Cookie name to value for every Set-Cookie header on a response. */
export function setCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const i = pair!.indexOf("=");
    out[pair!.slice(0, i)] = pair!.slice(i + 1);
  }
  return out;
}

export const cookieHeader = (jar: Record<string, string>) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");

/** POST a urlencoded form. */
export function postForm(app: Requester, path: string, fields: Record<string, string>, cookie = "", headers: Record<string, string> = {}) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(cookie ? { cookie } : {}), ...headers },
    body: new URLSearchParams(fields).toString(),
    redirect: "manual",
  });
}

/** Opens a form page and returns its token plus the pre-login cookie jar. */
export async function openForm(app: Requester, path: string) {
  const res = await app.request(path);
  const jar = setCookies(res);
  const html = await res.text();
  const csrf = /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "";
  return { res, html, jar, csrf, cookie: cookieHeader(jar) };
}

/** Registers through the real form. Returns the response and the session cookie header (empty on failure). */
export async function registerVia(app: Requester, username: string, password = PASSWORD, invite = "") {
  const form = await openForm(app, `/register${invite ? `?invite=${invite}` : ""}`);
  const res = await postForm(app, "/register", { csrf: form.csrf, username, password, password2: password, invite }, form.cookie);
  const session = setCookies(res)["verbatim_session"];
  return { res, cookie: session ? `verbatim_session=${session}` : "" };
}

/** Logs in through the real form. Returns the response and the session cookie header (empty on failure). */
export async function loginVia(app: Requester, username: string, password = PASSWORD, next = "") {
  const form = await openForm(app, "/login");
  const res = await postForm(app, "/login", { csrf: form.csrf, username, password, next }, form.cookie);
  const session = setCookies(res)["verbatim_session"];
  return { res, cookie: session ? `verbatim_session=${session}` : "" };
}

/** An app wrapper that sends the cookie on every request. */
export function withCookie(app: Requester, cookie: string) {
  return {
    cookie,
    request: (path: string, init: RequestInit = {}) =>
      app.request(path, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), cookie } }),
  };
}

/** The session token for a logged-in wrapper's form posts. */
export async function pageToken(app: Requester, path = "/admin") {
  const html = await (await app.request(path)).text();
  return /name="csrf" value="([^"]+)"/.exec(html)?.[1] ?? "";
}
