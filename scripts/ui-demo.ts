// Logged-in demo for looking at every page: PGlite in memory, synthetic fixtures, synthetic users and sources.
// Run with `PORT=3100 npx tsx scripts/ui-demo.ts`. Open /__login?as=admin or /__login?as=user to get a session.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { serve } from "@hono/node-server";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { Hono } from "hono";
import { createSession, openRegistration, registerUser } from "../src/auth.js";
import * as schema from "../src/db/schema.js";
import { ingestFile } from "../src/ingest.js";
import { createApp } from "../src/server.js";
import { createSource, issueToken } from "../src/sources.js";

const root = join(import.meta.dirname, "..");
const fixtures = join(root, "tests", "fixtures");
const db = drizzle(new PGlite(), { schema });
await migrate(db, { migrationsFolder: join(root, "drizzle") });

const names = readdirSync(fixtures).filter((n) => n.endsWith(".md")).sort();
let i = 0;
for (const n of names) {
  const day = String(10 + Math.floor(i / 2)).padStart(2, "0");
  const hour = String(9 + (i % 2) * 5).padStart(2, "0");
  await ingestFile({ name: `2026-12-${day} ${hour}-30 ${n.replace(/\.md$/, "").replace(/-/g, " ")}.md`, text: readFileSync(join(fixtures, n), "utf8") }, db, "demo");
  i++;
}

const now = new Date();
const admin = await registerUser(db, { username: "ada.admin", password: "demo-demo-demo" }, now);
if (!admin.ok) throw new Error("admin");
await openRegistration(db, now);
const user = await registerUser(db, { username: "lina.test", password: "demo-demo-demo" }, now);
if (!user.ok) throw new Error("user");
const a = await createSource(db, { tool: "yogurt", machine: "workstation-one", person: "Ada Admin" });
await createSource(db, { tool: "yogurt", machine: "a-very-long-machine-name-for-wrapping", person: "Lina Test" });
const b = await createSource(db, { tool: "notes-sync", machine: "laptop-two", person: "Lina Test" });
await issueToken(db, b.source.id);
void a;

const inner = createApp(db, { timezone: "Europe/Rome", cookieSecure: false });
const app = new Hono();
app.get("/__login", async (c) => {
  const s = await createSession(db, c.req.query("as") === "user" ? user.userId : admin.userId, new Date(), 30);
  return new Response(null, { status: 302, headers: { location: c.req.query("to") ?? "/", "set-cookie": `verbatim_session=${s.token}; Path=/; HttpOnly; SameSite=Lax` } });
});
// ?w=400&src=/path shows a page inside a frame of that width, so narrow-screen rules apply on a wide window.
app.get("/__frame", (c) => {
  const w = Math.min(2000, Math.max(200, Number(c.req.query("w")) || 400));
  const src = (c.req.query("src") ?? "/").replace(/"/g, "");
  return c.html(`<body style="margin:0;background:#888"><iframe src="${src}" style="width:${w}px;height:100vh;border:0;display:block;margin:0 auto;background:#fff"></iframe></body>`);
});
app.all("*", async (c) => {
  const res = await inner.fetch(c.req.raw);
  // Demo only: always re-read the stylesheet while it is being edited.
  if (c.req.path === "/style.css") {
    const h = new Headers(res.headers);
    h.set("cache-control", "no-store");
    return new Response(res.body, { status: res.status, headers: h });
  }
  // Demo only: ?theme=light|dark on any page forces a theme, for screenshots.
  const theme = c.req.query("theme");
  if ((theme === "light" || theme === "dark") && (res.headers.get("content-type") ?? "").includes("text/html")) {
    return new Response((await res.text()).replace('<html lang="en"', `<html lang="en" data-theme="${theme}"`), { status: res.status, headers: res.headers });
  }
  return res;
});
serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 3100) });
console.log("ui demo ready");
