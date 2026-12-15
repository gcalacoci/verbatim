import { desc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { Db } from "./ingest.js";
import { meeting } from "./db/schema.js";

const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STYLE =
  "body{font:16px/1.5 system-ui,sans-serif;max-width:48rem;margin:1rem auto;padding:0 1rem}" +
  "li{margin:.4rem 0}small{color:#555}pre{white-space:pre-wrap;font:inherit}" +
  "input[name=q]{width:70%;padding:.3rem}";

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;
}

const fmtDate = (d: Date | null) => (d ? d.toISOString().slice(0, 16).replace("T", " ") + " UTC" : "no date");

function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

interface Hit {
  id: string;
  title: string | null;
  started_at: Date | null;
  format: string;
  snippet?: string;
  rank?: number;
}

async function search(db: Db, q: string, limit = 50): Promise<Hit[]> {
  if (!q.trim()) return [];
  const query = sql`websearch_to_tsquery('simple', ${q})`;
  const rows = await db.execute(sql`
    select id, title, started_at, format,
      ts_rank(fts, ${query}) as rank,
      ts_headline('simple',
        coalesce(title, '') || ' | ' || summary_md || ' | ' || my_notes_md || ' | ' || search_text,
        ${query}, 'StartSel=[[, StopSel=]], MaxWords=25, MinWords=8, MaxFragments=1') as snippet
    from meeting
    where fts @@ ${query}
    order by rank desc, started_at desc nulls last
    limit ${limit}`);
  const list = (Array.isArray(rows) ? rows : (rows as { rows: unknown[] }).rows) as Record<string, unknown>[];
  return list.map((r) => ({
    id: String(r.id),
    title: (r.title as string | null) ?? null,
    started_at: r.started_at ? new Date(r.started_at as string | Date) : null,
    format: String(r.format),
    snippet: String(r.snippet ?? ""),
    rank: Number(r.rank),
  }));
}

function meetingItem(h: Hit): string {
  return `<li><a href="/m/${esc(h.id)}">${esc(h.title ?? "(untitled)")}</a> <small>${esc(fmtDate(h.started_at))} &middot; ${esc(h.format)}</small>${
    h.snippet ? `<br><small>${esc(h.snippet)}</small>` : ""
  }</li>`;
}

/** The read-only web view. Server-rendered, no scripts, no outside resources; every value is escaped. */
export function createApp(db: Db): Hono {
  const app = new Hono();

  app.get("/healthz", async (c) => {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(meeting);
    return c.json({ ok: true, meetings: row?.n ?? 0 });
  });

  app.get("/api/search", async (c) => {
    const hits = await search(db, c.req.query("q") ?? "");
    return c.json(hits.map((h) => ({ ...h, started_at: h.started_at?.toISOString() ?? null })));
  });

  app.get("/", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    const form = `<form method="get" action="/"><input name="q" type="search" value="${esc(q)}" placeholder="Search meetings" aria-label="Search"> <button>Search</button></form>`;
    let list: Hit[];
    let heading: string;
    if (q) {
      list = await search(db, q);
      heading = `${list.length} result${list.length === 1 ? "" : "s"} for ${esc(q)}`;
    } else {
      const rows = await db
        .select({ id: meeting.id, title: meeting.title, started_at: meeting.startedAt, format: meeting.format })
        .from(meeting)
        .orderBy(sql`${meeting.startedAt} desc nulls last`, desc(meeting.firstSeenAt))
        .limit(500);
      list = rows;
      heading = "Meetings";
    }
    const items = list.length ? `<ul>${list.map(meetingItem).join("")}</ul>` : "<p>Nothing here.</p>";
    return c.html(page("verbatim", `<h1>verbatim</h1>${form}<h2>${heading}</h2>${items}`));
  });

  app.get("/m/:id", async (c) => {
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.html(page("Not found", "<p>No such meeting.</p>"), 404);
    const [m] = await db.select().from(meeting).where(eq(meeting.id, id));
    if (!m) return c.html(page("Not found", "<p>No such meeting.</p>"), 404);
    const turns = m.transcript
      .map(
        (t) =>
          `<p><strong>${esc(m.speakers[t.speaker] ?? t.speaker)}</strong> <small>${esc(clock(t.start_ms))}</small><br>${esc(t.text).replace(/\n/g, "<br>")}</p>`,
      )
      .join("");
    const body =
      `<p><a href="/">&larr; All meetings</a></p><h1>${esc(m.title ?? "(untitled)")}</h1>` +
      `<p><small>${esc(fmtDate(m.startedAt))} &middot; ${esc(m.format)}</small></p>` +
      (m.summaryMd ? `<h2>Summary</h2><pre>${esc(m.summaryMd)}</pre>` : "") +
      `<h2>Transcript</h2>${turns || "<p>No transcript.</p>"}`;
    return c.html(page(m.title ?? "Meeting", body));
  });

  return app;
}
