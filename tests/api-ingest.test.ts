import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { meeting, meetingVersion, source as source_ } from "../src/db/schema.js";
import { ingestFile } from "../src/ingest.js";
import { createApp } from "../src/server.js";
import { createSource, issueToken, listSources, revokeSource } from "../src/sources.js";
import { freshDb, readFixture } from "./helpers.js";

let db: Awaited<ReturnType<typeof freshDb>>;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  db = await freshDb();
  app = createApp(db);
});
beforeEach(async () => {
  await db.execute(sql`truncate meeting_version, meeting, source, sessions, invites, settings, users cascade`);
});

const post = (body: unknown, token?: string, raw = false) =>
  app.request("/api/v1/meetings", {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: raw ? (body as string) : JSON.stringify(body),
  });

const TEXT = () => readFixture("impromptu-you-them.md");
const ID = "7c1e0a52-0001-4a11-9a01-aaaaaaaaaaa1";

async function mk(machine = "desk-a", person = "Ann Example") {
  return createSource(db, { tool: "yogurt", machine, person });
}

describe("POST /api/v1/meetings: auth", () => {
  it("401 JSON without a header, with a wrong token, and with a revoked one", async () => {
    const { source, token } = await mk();
    for (const t of [undefined, "vbs_nope"]) {
      const res = await post({ format: "yogurt-md", source_id: "x", text: TEXT() }, t);
      expect(res.status).toBe(401);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(await res.json()).toHaveProperty("error");
    }
    await revokeSource(db, source.id);
    expect((await post({ format: "yogurt-md", source_id: "x", text: TEXT() }, token)).status).toBe(401);
    expect(await db.select().from(meeting)).toHaveLength(0);
  });

  it("does not use the browser login or its form token", async () => {
    const { token } = await mk();
    expect((await post({ format: "yogurt-md", source_id: ID, text: TEXT() }, token)).status).toBe(200);
  });
});

describe("POST /api/v1/meetings: validation", () => {
  it("400 for bad JSON, wrong types, empty source_id or text", async () => {
    const { token } = await mk();
    expect((await post("{nope", token, true)).status).toBe(400);
    expect((await post([1], token)).status).toBe(400);
    expect((await post({ format: 1, source_id: "x", text: "t" }, token)).status).toBe(400);
    expect((await post({ format: "yogurt-md", source_id: 5, text: "t" }, token)).status).toBe(400);
    expect((await post({ format: "yogurt-md", source_id: "", text: "t" }, token)).status).toBe(400);
    expect((await post({ format: "yogurt-md", source_id: "x", text: "" }, token)).status).toBe(400);
    expect((await post({ format: "yogurt-md", source_id: "x" }, token)).status).toBe(400);
  });

  it("413 over 10 MB", async () => {
    const { token } = await mk();
    const res = await post({ format: "yogurt-md", source_id: "x", text: "a".repeat(10 * 1024 * 1024 + 1) }, token);
    expect(res.status).toBe(413);
    expect(await db.select().from(meeting)).toHaveLength(0);
  });

  it("422 for a format with no adapter", async () => {
    const { token } = await mk();
    const res = await post({ format: "no-such-format", source_id: "x", text: "t" }, token);
    expect(res.status).toBe(422);
    expect(await res.json()).toHaveProperty("error");
  });
});

describe("POST /api/v1/meetings: ingest", () => {
  it("creates, then unchanged, then updated; one version row per change", async () => {
    const { source, token } = await mk("desk-a", "Ann Example");
    const text = TEXT();
    const r1 = await post({ format: "yogurt-md", source_id: ID, text }, token);
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as { id: string; status: string; round_trip_ok: boolean };
    expect(j1.status).toBe("created");
    expect(j1.round_trip_ok).toBe(true);

    const [m] = await db.select().from(meeting);
    expect(m!.id).toBe(j1.id);
    expect(m!.sourceText).toBe(text);
    expect(m!.sourceRef).toBe(source.id);
    expect(m!.sourceMachine).toBe("desk-a");
    expect(m!.sourceUser).toBe("Ann Example");
    expect(m!.sourcePath).toBeNull();
    expect(m!.sourceId).toBe(ID);

    const j2 = (await (await post({ format: "yogurt-md", source_id: ID, text }, token)).json()) as { id: string; status: string };
    expect(j2).toMatchObject({ id: j1.id, status: "unchanged" });
    expect(await db.select().from(meetingVersion)).toHaveLength(1);

    const changed = text.replace("\n", "\n\n");
    const j3 = (await (await post({ format: "yogurt-md", source_id: ID, text: changed }, token)).json()) as { id: string; status: string };
    expect(j3).toMatchObject({ id: j1.id, status: "updated" });
    expect(await db.select().from(meeting)).toHaveLength(1);
    expect(await db.select().from(meetingVersion)).toHaveLength(2);
    const [after] = await db.select().from(meeting).where(eq(meeting.id, j1.id));
    expect(after!.sourceText).toBe(changed);
  });

  it("keeps text exactly as received, including CRLF and no final newline", async () => {
    const { token } = await mk();
    for (const f of ["crlf.md", "no-final-newline.md"]) {
      const text = readFixture(f);
      const res = (await (await post({ format: "yogurt-md", source_id: `id-${f}`, text }, token)).json()) as { id: string };
      const [m] = await db.select().from(meeting).where(eq(meeting.id, res.id));
      expect(m!.sourceText).toBe(text);
    }
  });

  it("two sources on one machine with the same source_id do not collide", async () => {
    const a = await mk("desk-a", "Ann Example");
    const b = await mk("desk-a", "Bob Sample");
    const ra = (await (await post({ format: "yogurt-md", source_id: ID, text: TEXT() }, a.token)).json()) as { id: string; status: string };
    const rb = (await (await post({ format: "yogurt-md", source_id: ID, text: TEXT() }, b.token)).json()) as { id: string; status: string };
    expect(ra.status).toBe("created");
    expect(rb.status).toBe("created");
    expect(rb.id).not.toBe(ra.id);
    const rows = await db.select().from(meeting);
    expect(rows.map((r) => r.sourceRef).sort()).toEqual([a.source.id, b.source.id].sort());
  });

  it("the file scan path still works and sets source_ref", async () => {
    const text = TEXT();
    const r1 = await ingestFile({ name: "a.md", text }, db, "desk-a");
    const r2 = await ingestFile({ name: "a.md", text }, db, "desk-a");
    expect(r1.status).toBe("inserted");
    expect(r2.status).toBe("unchanged");
    const [m] = await db.select().from(meeting);
    expect(m!.sourceRef).not.toBeNull();
    expect(m!.sourcePath).toBe("a.md");
  });
});

describe("file scan then API, same meeting", () => {
  const sameId = (t: string) => t;
  it("scan first: the API call with that source's token updates the one meeting", async () => {
    const r1 = await ingestFile({ name: "desk-a/Ann Example/m.md", text: sameId(TEXT()) }, db, "desk-a", { sourceUser: "Ann Example" });
    const sources = await listSources(db);
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ tool: "yogurt", machine: "desk-a", person: "Ann Example", tokenHash: null });
    const [row] = await db.select().from(meeting);
    expect(row!.sourceRef).toBe(sources[0]!.id);
    const token = await issueToken(db, sources[0]!.id);
    const res = await post({ format: "yogurt-md", source_id: row!.sourceId, text: TEXT() + "\n" }, token);
    expect(res.status).toBe(200);
    const all = await db.select().from(meeting);
    expect(all).toHaveLength(1);
    expect(all[0]!.id).toBe(r1.meetingId);
  });

  it("source first: the scan reuses the existing source row, and no meeting has a null source_ref", async () => {
    const { source } = await mk("desk-a", "Ann Example");
    await ingestFile({ name: "desk-a/Ann Example/m.md", text: TEXT() }, db, "desk-a", { sourceUser: "Ann Example" });
    await ingestFile({ name: "m2.md", text: TEXT().replace(/^/, "") }, db, "desk-b", { sourceUser: null });
    expect(await db.select().from(source_)).toHaveLength(2);
    const all = await db.select().from(meeting);
    expect(all.every((m) => m.sourceRef !== null)).toBe(true);
    expect(all.some((m) => m.sourceRef === source.id)).toBe(true);
  });
});
