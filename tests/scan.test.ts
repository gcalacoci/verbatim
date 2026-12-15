import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { meeting, meetingVersion } from "../src/db/schema.js";
import { scanOnce, type ScanState } from "../src/scan.js";
import { freshDb, readFixture } from "./helpers.js";

let db: Awaited<ReturnType<typeof freshDb>>;
let dir: string;
beforeAll(async () => {
  db = await freshDb();
});
beforeEach(async () => {
  await db.execute(sql`truncate meeting_version, meeting cascade`);
  dir = mkdtempSync(join(tmpdir(), "verbatim-scan-"));
});

const put = (rel: string, text: string) => {
  const p = join(dir, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, text);
  return p;
};

describe("scanOnce", () => {
  it("ingests new files and counts them", async () => {
    put("2026-02-10 14-30 Quick sync.md", readFixture("impromptu-you-them.md"));
    put("2026-03-04 10-00 Weekly.md", readFixture("calendar-three-speakers.md"));
    const c = await scanOnce(dir, db, "machine-a");
    expect(c).toEqual({ seen: 2, new: 2, changed: 0, unchanged: 0, failed: 0 });
    expect(await db.select().from(meeting)).toHaveLength(2);
  });

  it("a second scan finds everything unchanged and writes nothing", async () => {
    put("a.md", readFixture("impromptu-you-them.md"));
    const state: ScanState = new Map();
    await scanOnce(dir, db, "machine-a", state);
    const c = await scanOnce(dir, db, "machine-a", state);
    expect(c).toEqual({ seen: 1, new: 0, changed: 0, unchanged: 1, failed: 0 });
    expect(await db.select().from(meetingVersion)).toHaveLength(1);
  });

  it("without carried state, unchanged content still writes nothing", async () => {
    put("a.md", readFixture("impromptu-you-them.md"));
    await scanOnce(dir, db, "machine-a");
    const c = await scanOnce(dir, db, "machine-a");
    expect(c.unchanged).toBe(1);
    expect(await db.select().from(meetingVersion)).toHaveLength(1);
  });

  it("detects a changed file even when size is equal, by mtime", async () => {
    const text = readFixture("impromptu-you-them.md");
    const p = put("a.md", text);
    const state: ScanState = new Map();
    await scanOnce(dir, db, "machine-a", state);
    const edited = text.replace("Quick sync about the demo", "Quick sync about the demu");
    expect(edited.length).toBe(text.length);
    writeFileSync(p, edited);
    const future = new Date(Date.now() + 60_000);
    utimesSync(p, future, future);
    const c = await scanOnce(dir, db, "machine-a", state);
    expect(c).toEqual({ seen: 1, new: 0, changed: 1, unchanged: 0, failed: 0 });
    const [m] = await db.select().from(meeting);
    expect(m!.title).toBe("Quick sync about the demu");
    expect(await db.select().from(meetingVersion)).toHaveLength(2);
  });

  it("counts a broken file as failed and still ingests the others", async () => {
    put("good.md", readFixture("impromptu-you-them.md"));
    put("bad.md", "---\nyogurt-id: x\n---\n\n## Transcript\n\n**A** (zzz)\n\nbroken\n\x00");
    put("good2.md", readFixture("calendar-three-speakers.md"));
    const c = await scanOnce(dir, db, "machine-a");
    expect(c.new).toBe(2);
    expect(c.failed).toBe(1);
    expect(c.seen).toBe(3);
    expect(await db.select().from(meeting)).toHaveLength(2);
  });

  it("walks nested folders", async () => {
    put("a/b/c/deep.md", readFixture("impromptu-you-them.md"));
    put("top.md", readFixture("calendar-three-speakers.md"));
    const c = await scanOnce(dir, db, "machine-a");
    expect(c.new).toBe(2);
  });

  it("ignores files no adapter detects", async () => {
    put("notes.txt", "hello");
    put("plain.md", "# Just a markdown note\n\nNothing here.\n");
    put("img.png", "not really");
    const c = await scanOnce(dir, db, "machine-a");
    expect(c).toEqual({ seen: 0, new: 0, changed: 0, unchanged: 0, failed: 0 });
    expect(await db.select().from(meeting)).toHaveLength(0);
  });

  describe("machine folders", () => {
    const text = (id: string) => readFixture("impromptu-you-them.md").replace(/yogurt-id: .*/, `yogurt-id: ${id}`);

    it("uses the default machine for root files and the folder name for listed folders, at any depth", async () => {
      put("root.md", text("11111111-0000-4000-8000-000000000001"));
      put("desk-b/one.md", text("11111111-0000-4000-8000-000000000002"));
      put("desk-b/deep/er/two.md", text("11111111-0000-4000-8000-000000000003"));
      const c = await scanOnce(dir, db, "desk-a", new Map(), { machineFolders: ["desk-b"] });
      expect(c.new).toBe(3);
      const rows = await db.select().from(meeting);
      expect(rows.map((m) => m.sourceMachine).sort()).toEqual(["desk-a", "desk-b", "desk-b"]);
    });

    it("falls back to the default machine for an unlisted folder", async () => {
      put("desk-c/one.md", text("11111111-0000-4000-8000-000000000004"));
      await scanOnce(dir, db, "desk-a", new Map(), { machineFolders: ["desk-b"] });
      expect((await db.select().from(meeting))[0]!.sourceMachine).toBe("desk-a");
    });

    it("keeps the same Yogurt id on two machines as two meetings", async () => {
      const t = text("11111111-0000-4000-8000-000000000005");
      put("desk-b/same.md", t);
      put("desk-c/same.md", t);
      await scanOnce(dir, db, "desk-a", new Map(), { machineFolders: ["desk-b", "desk-c"] });
      const rows = await db.select().from(meeting);
      expect(rows.map((m) => m.sourceMachine).sort()).toEqual(["desk-b", "desk-c"]);
    });
  });
});
