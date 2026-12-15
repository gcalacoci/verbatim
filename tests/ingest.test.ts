import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { yogurt } from "../src/adapters/yogurt.js";
import type { Adapter } from "../src/adapters/types.js";
import { meeting, meetingVersion } from "../src/db/schema.js";
import { ingestFile } from "../src/ingest.js";
import { freshDb, readFixture } from "./helpers.js";

let db: Awaited<ReturnType<typeof freshDb>>;
beforeAll(async () => {
  db = await freshDb();
});
beforeEach(async () => {
  await db.execute(sql`truncate meeting_version, meeting cascade`);
});

const NAME = "2026-02-10 14-30 Quick sync about the demo.md";

describe("ingestFile", () => {
  it("inserts a new meeting with derived fields and one version row", async () => {
    const text = readFixture("impromptu-you-them.md");
    const r = await ingestFile({ name: NAME, text }, db, "machine-a");
    expect(r.status).toBe("inserted");
    const rows = await db.select().from(meeting);
    expect(rows).toHaveLength(1);
    const m = rows[0]!;
    expect(m.sourceText).toBe(text);
    expect(m.sourceMachine).toBe("machine-a");
    expect(m.sourceId).toBe("7c1e0a52-0001-4a11-9a01-aaaaaaaaaaa1");
    expect(m.format).toBe("yogurt-md");
    expect(m.roundTripOk).toBe(true);
    expect(m.parserVersion).toBe(yogurt.parserVersion);
    expect(m.title).toBe("Quick sync about the demo");
    expect(m.transcript).toHaveLength(3);
    expect(m.contentHash).toMatch(/^[0-9a-f]{64}$/);
    const versions = await db.select().from(meetingVersion);
    expect(versions).toHaveLength(1);
    expect(versions[0]!.contentHash).toBe(m.contentHash);
    expect(versions[0]!.sizeBytes).toBe(Buffer.byteLength(text));
  });

  it("is a no-op on the same hash", async () => {
    const text = readFixture("impromptu-you-them.md");
    await ingestFile({ name: NAME, text }, db, "machine-a");
    const before = (await db.select().from(meeting))[0]!;
    const r = await ingestFile({ name: NAME, text }, db, "machine-a");
    expect(r.status).toBe("unchanged");
    const after = await db.select().from(meeting);
    expect(after).toHaveLength(1);
    expect(after[0]!.updatedAt).toEqual(before.updatedAt);
    expect(await db.select().from(meetingVersion)).toHaveLength(1);
  });

  it("updates in place when the content changes and records a new version", async () => {
    const text = readFixture("impromptu-you-them.md");
    await ingestFile({ name: NAME, text }, db, "machine-a");
    const changed = text.replace("Next check-in on Friday.", "Next check-in on Monday.");
    const r = await ingestFile({ name: NAME, text: changed }, db, "machine-a");
    expect(r.status).toBe("updated");
    const rows = await db.select().from(meeting);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.sourceText).toBe(changed);
    expect(rows[0]!.summaryMd).toContain("Monday");
    const versions = await db.select().from(meetingVersion).where(eq(meetingVersion.meetingId, rows[0]!.id));
    expect(versions).toHaveLength(2);
    expect(new Set(versions.map((v) => v.contentHash)).size).toBe(2);
  });

  it("keeps the same source id on two machines apart", async () => {
    const text = readFixture("impromptu-you-them.md");
    await ingestFile({ name: NAME, text }, db, "machine-a");
    await ingestFile({ name: NAME, text }, db, "machine-b");
    expect(await db.select().from(meeting)).toHaveLength(2);
  });

  it("uses a path hash as source id when the file has none", async () => {
    const text = "# T\n\n## Transcript\n\n**You** (0:01)\n\nHi\n";
    await ingestFile({ name: "inbox/a.md", text }, db, "machine-a");
    await ingestFile({ name: "inbox/b.md", text }, db, "machine-a");
    const rows = await db.select().from(meeting);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.sourceId).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]!.sourceId).not.toBe(rows[1]!.sourceId);
  });

  it("reads a file from disk by path", async () => {
    const { FIXTURE_DIR } = await import("./helpers.js");
    const r = await ingestFile(`${FIXTURE_DIR}/long-call.md`, db, "machine-a");
    expect(r.status).toBe("inserted");
    expect((await db.select().from(meeting))[0]!.transcript).toHaveLength(40);
  });

  it("stores source text and marks round_trip_ok=false when render differs", async () => {
    const lossy: Adapter = {
      ...yogurt,
      render: (m) => yogurt.render(m).toUpperCase(),
    };
    const text = readFixture("impromptu-you-them.md");
    const r = await ingestFile({ name: NAME, text }, db, "machine-a", { adapters: [lossy] });
    expect(r.status).toBe("inserted");
    expect(r.roundTripOk).toBe(false);
    const m = (await db.select().from(meeting))[0]!;
    expect(m.sourceText).toBe(text);
    expect(m.roundTripOk).toBe(false);
  });

  it("stores source text and round_trip_ok=false when render throws", async () => {
    const broken: Adapter = {
      ...yogurt,
      render: () => {
        throw new Error("boom");
      },
    };
    const text = readFixture("impromptu-you-them.md");
    const r = await ingestFile({ name: NAME, text }, db, "machine-a", { adapters: [broken] });
    expect(r.roundTripOk).toBe(false);
    expect((await db.select().from(meeting))[0]!.sourceText).toBe(text);
  });

  it("rejects a file no adapter recognises", async () => {
    await expect(ingestFile({ name: "note.md", text: "just a note\n" }, db, "machine-a")).rejects.toThrow(
      /no adapter/i,
    );
  });

  it("fills the full-text column", async () => {
    await ingestFile({ name: NAME, text: readFixture("calendar-three-speakers.md") }, db, "machine-a");
    const res = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from meeting where fts @@ plainto_tsquery('simple', 'budget')`,
    );
    expect(res.rows[0]!.n).toBe(1);
    const res2 = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from meeting where fts @@ plainto_tsquery('simple', 'tuesday')`,
    );
    expect(res2.rows[0]!.n).toBe(1);
  });
});
