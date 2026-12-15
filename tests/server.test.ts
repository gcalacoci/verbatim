import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { meeting } from "../src/db/schema.js";
import { ingestFile } from "../src/ingest.js";
import { createApp } from "../src/server.js";
import { freshDb, readFixture } from "./helpers.js";

let db: Awaited<ReturnType<typeof freshDb>>;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  db = await freshDb();
  app = createApp(db);
});
beforeEach(async () => {
  await db.execute(sql`truncate meeting_version, meeting cascade`);
});

async function seed() {
  await ingestFile({ name: "2026-02-10 14-30 Quick sync about the demo.md", text: readFixture("impromptu-you-them.md") }, db, "m");
  await ingestFile({ name: "2026-03-04 10-00 Weekly.md", text: readFixture("calendar-three-speakers.md") }, db, "m");
}

describe("server", () => {
  it("healthz reports the meeting count", async () => {
    expect(await (await app.request("/healthz")).json()).toEqual({ ok: true, meetings: 0 });
    await seed();
    expect(await (await app.request("/healthz")).json()).toEqual({ ok: true, meetings: 2 });
  });

  it("lists meetings newest first with title, date and format", async () => {
    await seed();
    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    const html = await res.text();
    expect(html).toContain("Weekly sync: planning");
    expect(html).toContain("yogurt-md");
    expect(html).toContain('name="q"');
    expect(html.indexOf("Weekly sync: planning")).toBeLessThan(html.indexOf("Quick sync about the demo"));
    expect(html).not.toMatch(/<script|https?:\/\//i);
  });

  it("shows one meeting with summary and transcript turns", async () => {
    await seed();
    const [m] = await db.select().from(meeting).where(sql`title = 'Weekly sync: planning'`);
    const res = await app.request(`/m/${m!.id}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Weekly sync: planning");
    expect(html).toContain("Ship on Tuesday");
    expect(html).toContain("Ana Rossi");
    expect(html).toContain("0:05");
    expect(html).toContain("Good morning everyone.");
  });

  it("returns 404 for an unknown or malformed id", async () => {
    expect((await app.request("/m/00000000-0000-4000-8000-000000000000")).status).toBe(404);
    expect((await app.request("/m/not-a-uuid")).status).toBe(404);
  });

  it("search finds a word from a turn", async () => {
    await seed();
    const res = await app.request("/api/search?q=morning");
    expect(res.status).toBe(200);
    const hits = (await res.json()) as { id: string; title: string; snippet: string; rank: number }[];
    expect(hits).toHaveLength(1);
    expect(hits[0]!.title).toBe("Weekly sync: planning");
    expect(hits[0]!.snippet.toLowerCase()).toContain("morning");
  });

  it("search finds a word from the title", async () => {
    await seed();
    const hits = (await (await app.request("/api/search?q=demo")).json()) as { title: string }[];
    expect(hits.map((h) => h.title)).toEqual(["Quick sync about the demo"]);
  });

  it("empty or unmatched search returns an empty list", async () => {
    await seed();
    expect(await (await app.request("/api/search?q=")).json()).toEqual([]);
    expect(await (await app.request("/api/search?q=zzzqqq")).json()).toEqual([]);
  });

  it("the home page renders search results for ?q=", async () => {
    await seed();
    const html = await (await app.request("/?q=budget")).text();
    expect(html).toContain("Weekly sync: planning");
    expect(html).not.toContain("Quick sync about the demo");
  });

  it("escapes HTML in a turn, a title and the search query", async () => {
    const text = readFixture("impromptu-you-them.md")
      .replace("Quick sync about the demo", "T <img src=x onerror=1>")
      .replace(/^(\*\*.+\*\* \(\d+:\d{2}\)\n\n).*$/m, "$1<script>alert(1)</script>");
    expect(text).toContain("<script>alert(1)</script>");
    await ingestFile({ name: "2026-02-10 14-30 x.md", text }, db, "m");
    const [m] = await db.select().from(meeting);
    const page = await (await app.request(`/m/${m!.id}`)).text();
    expect(page).not.toContain("<script>");
    expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(page).not.toContain("<img");
    const home = await (await app.request("/")).text();
    expect(home).not.toContain("<img");
    const q = await (await app.request("/?q=%3Cscript%3E")).text();
    expect(q).not.toContain("<script>");
    expect(q).toContain("&lt;script&gt;");
  });
});
