import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256 } from "../src/auth.js";
import { meeting, source } from "../src/db/schema.js";
import { authenticateSource, createSource, issueToken, listSources, revokeSource } from "../src/sources.js";
import { createApp } from "../src/server.js";
import { freshDb, loginVia, pageToken, postForm, registerVia, withCookie } from "./helpers.js";

let db: Awaited<ReturnType<typeof freshDb>>;

beforeAll(async () => {
  db = await freshDb();
});
beforeEach(async () => {
  await db.execute(sql`truncate source, sessions, invites, settings, users cascade`);
});

describe("sources module", () => {
  it("stores the hash, not the token", async () => {
    const { source: s, token } = await createSource(db, { tool: "yogurt", machine: "desk-a", person: "Ann Example" });
    expect(token).toMatch(/^vbs_[A-Za-z0-9_-]{43}$/);
    const [row] = await db.select().from(source).where(eq(source.id, s.id));
    expect(row!.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it("authenticates a good token and stamps last_seen_at", async () => {
    const { source: s, token } = await createSource(db, { tool: "yogurt", machine: "desk-a", person: "ann" });
    expect(s.lastSeenAt).toBeNull();
    const got = await authenticateSource(db, token);
    expect(got?.id).toBe(s.id);
    const [row] = await db.select().from(source).where(eq(source.id, s.id));
    expect(row!.lastSeenAt).not.toBeNull();
  });

  it("refuses unknown and revoked tokens", async () => {
    expect(await authenticateSource(db, "vbs_nope")).toBeNull();
    expect(await authenticateSource(db, "")).toBeNull();
    const { source: s, token } = await createSource(db, { tool: "yogurt", machine: "desk-a", person: "ann" });
    await revokeSource(db, s.id);
    expect(await authenticateSource(db, token)).toBeNull();
    const [row] = await db.select().from(source).where(eq(source.id, s.id));
    expect(row!.revokedAt).not.toBeNull();
  });

  it("rotating a token invalidates the old one", async () => {
    const { source: s, token: old } = await createSource(db, { tool: "yogurt", machine: "desk-a", person: "ann" });
    const fresh = await issueToken(db, s.id);
    expect(fresh).not.toBe(old);
    expect(await authenticateSource(db, old)).toBeNull();
    expect((await authenticateSource(db, fresh))?.id).toBe(s.id);
  });

  it("lists sources and keeps tool+machine+person unique", async () => {
    await createSource(db, { tool: "yogurt", machine: "desk-a", person: "ann" });
    await createSource(db, { tool: "yogurt", machine: "desk-b", person: "ann" });
    expect(await listSources(db)).toHaveLength(2);
    await expect(createSource(db, { tool: "yogurt", machine: "desk-a", person: "ann" })).rejects.toThrow();
  });
});

describe("backfill migration", () => {
  it("creates one source per machine and user and links the meetings", async () => {
    const dir = join(import.meta.dirname, "..", "drizzle");
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const idx = files.findIndex((f) => f.startsWith("0003_"));
    expect(idx).toBeGreaterThan(0);
    const client = new PGlite();
    const run = async (f: string) => {
      for (const part of readFileSync(join(dir, f), "utf8").split("--> statement-breakpoint")) {
        if (part.trim()) await client.exec(part);
      }
    };
    for (const f of files.slice(0, idx)) await run(f);
    const ins = (id: string, machine: string, user: string | null) =>
      client.query(
        `insert into meeting (source_machine, source_id, source_user, source_text, format, content_hash, transcript, parser_version, round_trip_ok)
         values ($1, $2, $3, 'x', 'yogurt-md', 'h', '[]'::jsonb, '1', true)`,
        [machine, id, user],
      );
    await ins("m1", "desk-a", "ann");
    await ins("m2", "desk-a", "ann");
    await ins("m3", "desk-a", null);
    await ins("m4", "desk-b", "bob");
    for (const f of files.slice(idx)) await run(f);
    const srcs = await client.query<{ tool: string; machine: string; person: string; token_hash: string | null }>(
      "select tool, machine, person, token_hash from source order by machine, person",
    );
    expect(srcs.rows).toEqual([
      { tool: "yogurt", machine: "desk-a", person: "ann", token_hash: null },
      { tool: "yogurt", machine: "desk-a", person: "unknown", token_hash: null },
      { tool: "yogurt", machine: "desk-b", person: "bob", token_hash: null },
    ]);
    const links = await client.query<{ source_id: string; machine: string; person: string }>(
      "select m.source_id, s.machine, s.person from meeting m join source s on s.id = m.source_ref order by m.source_id",
    );
    expect(links.rows.map((r) => [r.source_id, r.machine, r.person])).toEqual([
      ["m1", "desk-a", "ann"],
      ["m2", "desk-a", "ann"],
      ["m3", "desk-a", "unknown"],
      ["m4", "desk-b", "bob"],
    ]);
    const kept = await client.query<{ n: number }>("select count(*)::int n from meeting where source_ref is not null and source_user is not null");
    expect(kept.rows[0]!.n).toBe(3);
  });

  it("meeting.source_ref exists in the schema", () => {
    expect(meeting.sourceRef).toBeDefined();
  });
});

describe("admin sources page", () => {
  const now = new Date("2026-12-15T10:00:00Z");
  let app: ReturnType<typeof createApp>;
  beforeAll(() => {
    app = createApp(db, { now: () => now });
  });

  it("sends a logged-out visitor to login", async () => {
    const res = await app.request("/admin/sources");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("/login");
  });

  it("refuses a logged-in non-admin with 403", async () => {
    await registerVia(app, "admin.one");
    // registration is closed after the first user; open it through an invite
    const a = withCookie(app, (await loginVia(app, "admin.one")).cookie);
    const csrf = await pageToken(a);
    const html = await (await postForm(a, "/admin/invite", { csrf }, "", { cookie: a.cookie })).text();
    const invite = /\/register\?invite=([\w-]+)/.exec(html)![1]!;
    const u = withCookie(app, (await registerVia(app, "plain.user", undefined, invite)).cookie);
    expect((await u.request("/admin/sources")).status).toBe(403);
    const tok = await pageToken(a);
    const res = await postForm(u, "/admin/sources", { csrf: tok, tool: "yogurt", machine: "m", person: "p" }, "", { cookie: u.cookie });
    expect(res.status).toBe(403);
    expect(await listSources(db)).toHaveLength(0);
  });

  it("admin creates a source, sees the token once, can rotate and revoke", async () => {
    const a = withCookie(app, (await registerVia(app, "admin.one")).cookie);
    const empty = await a.request("/admin/sources");
    expect(empty.status).toBe(200);
    const csrf = await pageToken(a, "/admin/sources");
    const created = await postForm(a, "/admin/sources", { csrf, tool: "yogurt", machine: "desk-a", person: "Ann Example" }, "", { cookie: a.cookie });
    expect(created.status).toBe(200);
    const html = await created.text();
    const token = /vbs_[A-Za-z0-9_-]{43}/.exec(html)![0];
    expect(html).toContain("copy it now, it is not shown again");
    expect((await authenticateSource(db, token))?.machine).toBe("desk-a");
    // a fresh view never shows it again
    const again = await (await a.request("/admin/sources")).text();
    expect(again).not.toContain(token);
    expect(again).toContain("desk-a");
    expect(again).toContain("Ann Example");

    const [s] = await listSources(db);
    const rot = await (await postForm(a, `/admin/sources/${s!.id}/token`, { csrf }, "", { cookie: a.cookie })).text();
    const token2 = /vbs_[A-Za-z0-9_-]{43}/.exec(rot)![0];
    expect(token2).not.toBe(token);
    expect(await authenticateSource(db, token)).toBeNull();
    expect(await authenticateSource(db, token2)).not.toBeNull();

    const rev = await postForm(a, `/admin/sources/${s!.id}/revoke`, { csrf }, "", { cookie: a.cookie });
    expect(rev.status).toBe(303);
    expect(await authenticateSource(db, token2)).toBeNull();
    expect(await (await a.request("/admin/sources")).text()).toContain("revoked");
  });

  it("rejects a create without a form token", async () => {
    const a = withCookie(app, (await registerVia(app, "admin.one")).cookie);
    const res = await postForm(a, "/admin/sources", { tool: "yogurt", machine: "m", person: "p" }, "", { cookie: a.cookie });
    expect(res.status).toBe(403);
  });
});
