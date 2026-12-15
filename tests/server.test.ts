import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { meeting, meetingVersion } from "../src/db/schema.js";
import { ingestFile } from "../src/ingest.js";
import { createApp } from "../src/server.js";
import { freshDb, loginVia, readFixture, registerVia, withCookie } from "./helpers.js";

let db: Awaited<ReturnType<typeof freshDb>>;
let app: ReturnType<typeof withCookie>;
let rome: ReturnType<typeof withCookie>;
beforeAll(async () => {
  db = await freshDb();
  const plain = createApp(db);
  const zoned = createApp(db, { timezone: "Europe/Rome" });
  const { cookie } = await registerVia(plain, "reader.one"); // first user; the same account works on both apps
  app = withCookie(plain, cookie);
  rome = withCookie(zoned, (await loginVia(zoned, "reader.one")).cookie);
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
    expect(html).not.toContain("yogurt-md");
    expect(html).toContain('rel="stylesheet"');
    expect(html).toContain('name="q"');
    expect(html.indexOf("Weekly sync: planning")).toBeLessThan(html.indexOf("Quick sync about the demo"));
    expect(html).not.toMatch(/<script|https?:\/\//i);
  });

  it("shows machine and user, or unsorted, on the list and the meeting page", async () => {
    await ingestFile({ name: "2026-02-10 14-30 Quick sync about the demo.md", text: readFixture("impromptu-you-them.md") }, db, "desk-b", { sourceUser: "user-x" });
    expect(await (await app.request("/")).text()).toContain("desk-b · user-x");
    let [m] = await db.select().from(meeting);
    expect(await (await app.request(`/m/${m!.id}`)).text()).toContain("desk-b · user-x");
    await db.delete(meetingVersion);
    await db.delete(meeting);
    await ingestFile({ name: "2026-02-10 14-30 Quick sync about the demo.md", text: readFixture("impromptu-you-them.md") }, db, "desk-b");
    expect(await (await app.request("/")).text()).toContain("desk-b · unsorted");
    [m] = await db.select().from(meeting);
    expect(await (await app.request(`/m/${m!.id}`)).text()).toContain("desk-b · unsorted");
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
  it("serves one stylesheet with light and dark themes and nothing external", async () => {
    const res = await app.request("/style.css");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/css/);
    const css = await res.text();
    expect(css).toContain("prefers-color-scheme: dark");
    expect(css).toContain("position: sticky");
    expect(css).not.toMatch(/https?:|@import|url\(/i);
  });

  it("shows times in the display time zone", async () => {
    await seed();
    const utc = await (await app.request("/")).text();
    expect(utc).toContain("Wed 4 Mar 2026");
    expect(utc).toContain("10:00");
    const local = await (await rome.request("/")).text();
    expect(local).toContain("11:00");
    expect(local).not.toContain("UTC");
  });

  it("groups meetings by day in the display zone, newest first, with duration and speaker count", async () => {
    const base = readFixture("calendar-three-speakers.md");
    const mk = (id: string, date: string) =>
      base
        .replace("7c1e0a52-0002-4a11-9a01-aaaaaaaaaaa2", id)
        .replace("2026-03-04T10:00:00.000Z", date)
        .replace(/^end: .*\n/m, "")
        .replaceAll("Weekly sync: planning", `Meeting ${id.slice(-1)}`)
        .replace("**You** (0:20)", "**You** (42:00)");
    await ingestFile({ name: "a.md", text: mk("7c1e0a52-0002-4a11-9a01-bbbbbbbbbbb1", "2026-03-04T10:00:00.000Z") }, db, "m");
    await ingestFile({ name: "b.md", text: mk("7c1e0a52-0002-4a11-9a01-bbbbbbbbbbb2", "2026-03-04T23:30:00.000Z") }, db, "m");
    const utc = await (await app.request("/")).text();
    expect(utc.match(/class="day"/g)).toHaveLength(1);
    const local = await (await rome.request("/")).text();
    expect(local.match(/class="day"/g)).toHaveLength(2);
    expect(local.indexOf("Thu 5 Mar 2026")).toBeLessThan(local.indexOf("Wed 4 Mar 2026"));
    expect(local.indexOf("Meeting 2")).toBeLessThan(local.indexOf("Meeting 1"));
    expect(local).toContain("42 min");
    expect(local).toContain("3 speakers");
  });

  it("folds the summary by default and opens it when a search hits it", async () => {
    await ingestFile({ name: "x.md", text: readFixture("calendar-three-speakers.md") }, db, "m");
    const [m] = await db.select().from(meeting);
    const plain = await (await app.request(`/m/${m!.id}`)).text();
    expect(plain).toContain('<details class="summary-all"><summary>');
    const hit = await (await app.request(`/m/${m!.id}?q=Tuesday`)).text();
    expect(hit).toContain('<details class="summary-all" open>');
  });

  it("renders the summary as markdown in open collapsible sections and escapes raw HTML", async () => {
    const text = readFixture("calendar-three-speakers.md").replace("Short summary line.", "**Bold** <script>alert(1)</script>");
    await ingestFile({ name: "x.md", text }, db, "m");
    const [m] = await db.select().from(meeting);
    const html = await (await app.request(`/m/${m!.id}`)).text();
    expect(html).toContain("<strong>Bold</strong>");
    expect(html).not.toContain("**Bold**");
    expect(html).not.toMatch(/^\s*## /m);
    expect(html).toContain('<details class="summary-all"><summary>Summary</summary>');
    expect(html).toContain("<details open>");
    expect(html).toContain("<summary>Decisions</summary>");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("yogurt-md");
  });

  it("renders turns with a speaker chip, m:ss stamp and an anchor each", async () => {
    await seed();
    const [m] = await db.select().from(meeting).where(sql`title = 'Weekly sync: planning'`);
    const html = await (await rome.request(`/m/${m!.id}`)).text();
    expect(html).toContain('id="t-0"');
    expect(html).toContain('id="t-2"');
    expect(html).not.toContain('id="t-3"');
    expect(html).toMatch(/class="chip"[^>]*>Ana Rossi</);
    expect(html).toContain("Wed 4 Mar 2026, 11:00");
  });

  it("highlights matches in turns and summary, numbers the hits and shows the match bar", async () => {
    await seed();
    const [m] = await db.select().from(meeting).where(sql`title = 'Weekly sync: planning'`);
    const html = await (await app.request(`/m/${m!.id}?q=morning`)).text();
    expect(html.match(/<mark id="hit-\d+">/g)).toHaveLength(2); // two turns say morning
    expect(html).toContain('id="hit-1"');
    expect(html).toContain('id="hit-2"');
    expect(html).not.toContain('id="hit-3"');
    expect(html).toContain("2 matches");
    expect(html).toContain('href="#hit-2"');
    const none = await (await app.request(`/m/${m!.id}?q=zzzqqq`)).text();
    expect(none).toContain("0 matches");
    expect(none).not.toContain("<mark");
  });

  it("escapes before marking: a turn with a script tag and a match stays inert", async () => {
    const text = readFixture("impromptu-you-them.md").replace("Hi, can you hear me?", "<script>alert(1)</script> demo");
    await ingestFile({ name: "2026-02-10 14-30 x.md", text }, db, "m");
    const [m] = await db.select().from(meeting);
    const html = await (await app.request(`/m/${m!.id}?q=demo%20script`)).text();
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;");
    expect(html).toContain("alert(1)");
    expect(html).toMatch(/&lt;<mark id="hit-\d+">script<\/mark>&gt;/);
    const list = await (await app.request("/?q=demo%20script")).text();
    expect(list).not.toContain("<script>alert");
  });

  it("search results show a clean snippet with marks and link to the first hit", async () => {
    await seed();
    const html = await (await app.request("/?q=morning")).text();
    expect(html).toContain("<mark>morning</mark>");
    expect(html).not.toContain("[[");
    expect(html).not.toContain("]]");
    expect(html).toMatch(/href="\/m\/[0-9a-f-]{36}\?q=morning#hit-1"/);
    expect(html).toContain("Wed 4 Mar 2026");
    expect(html).not.toContain("yogurt-md");
  });

  it("JSON search returns plain text plus match ranges, no raw markers", async () => {
    await seed();
    const hits = (await (await app.request("/api/search?q=morning")).json()) as {
      snippet: string;
      matches: [number, number][];
    }[];
    expect(hits).toHaveLength(1);
    const h = hits[0]!;
    expect(h.snippet).not.toMatch(/\[\[|\]\]/);
    expect(h.matches.length).toBeGreaterThan(0);
    for (const [a, b] of h.matches) expect(h.snippet.slice(a, b).toLowerCase()).toBe("morning");
  });

  it("the theme query only works in demo mode", async () => {
    const plain = await (await app.request("/?theme=dark")).text();
    expect(plain).not.toContain("data-theme");
    const demo = createApp(db, { demo: true });
    expect(await (await demo.request("/?theme=dark")).text()).toContain('data-theme="dark"');
    expect(await (await demo.request("/?theme=%22%3E")).text()).not.toContain("data-theme");
  });
});
