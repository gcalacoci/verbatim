import { desc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { headerTools, mountAuth, type AppEnv } from "./login.js";
import type { Db } from "./ingest.js";
import { meeting } from "./db/schema.js";
import { adapterByFormat } from "./adapters/index.js";
import { ingestText } from "./ingest.js";
import { authenticateSource } from "./sources.js";
import type { TranscriptLine } from "./adapters/types.js";
import { CSS } from "./style.js";
import {
  clock,
  dayKey,
  esc,
  formatDateTime,
  formatDay,
  formatDuration,
  formatTime,
  highlightHtml,
  makeSnippet,
  markRanges,
  page,
  plainText,
  renderSummary,
  searchRegex,
  speakerHue,
  type HitCounter,
} from "./view.js";

const MAX_BODY = 10 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AppOptions {
  /** IANA zone for every date and time shown. Default UTC. */
  timezone?: string;
  /** Demo only: lets ?theme=dark|light force a theme, for screenshots. */
  demo?: boolean;
  /** The clock; tests pass a fake one. */
  now?: () => Date;
  /** Secure flag on the cookies. Default true; false only for plain http on a trusted network. */
  cookieSecure?: boolean;
  /** Session lifetime in days. Default 30. */
  sessionDays?: number;
}

function searchForm(action: string, q: string, label: string): string {
  return `<form class="search" method="get" action="${esc(action)}" role="search"><input name="q" type="search" value="${esc(q)}" placeholder="${esc(label)}" aria-label="${esc(label)}"><button>Search</button></form>`;
}

interface Hit {
  id: string;
  title: string | null;
  started_at: Date | null;
  format: string;
  snippet: string;
  /** [start, end) offsets into snippet, UTF-16 code units. */
  matches: [number, number][];
  rank: number;
}

const asList = (rows: unknown): Record<string, unknown>[] =>
  (Array.isArray(rows) ? rows : (rows as { rows: unknown[] }).rows) as Record<string, unknown>[];

const asJson = <T>(v: unknown, fallback: T): T => {
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return (v ?? fallback) as T;
};

async function search(db: Db, q: string, limit = 50): Promise<Hit[]> {
  if (!q.trim()) return [];
  const query = sql`websearch_to_tsquery('simple', ${q})`;
  const rows = await db.execute(sql`
    select id, title, started_at, format, transcript, summary_md, my_notes_md,
      ts_rank(fts, ${query}) as rank
    from meeting
    where fts @@ ${query}
    order by rank desc, started_at desc nulls last
    limit ${limit}`);
  const re = searchRegex(q);
  return asList(rows).map((r) => {
    const turns = asJson<TranscriptLine[]>(r.transcript, []);
    const sources = [
      ...turns.map((t) => t.text),
      plainText(String(r.summary_md ?? "")),
      plainText(String(r.my_notes_md ?? "")),
    ];
    const from = re ? sources.find((s) => s.search(re) >= 0) : undefined;
    const snip = from === undefined ? { text: "", matches: [] as [number, number][] } : makeSnippet(from, re);
    return {
      id: String(r.id),
      title: (r.title as string | null) ?? null,
      started_at: r.started_at ? new Date(r.started_at as string | Date) : null,
      format: String(r.format),
      snippet: snip.text,
      matches: snip.matches,
      rank: Number(r.rank),
    };
  });
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The read-only web view. Server-rendered, no external resources; every value is escaped. */
export function createApp(db: Db, opts: AppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const tz = opts.timezone ?? "UTC";
  mountAuth(app, db, {
    now: opts.now ?? (() => new Date()),
    cookieSecure: opts.cookieSecure ?? true,
    sessionDays: opts.sessionDays ?? 30,
    timezone: tz,
    disabled: opts.demo === true,
  });
  const themeOf = (q: string | undefined) => (opts.demo && (q === "dark" || q === "light") ? q : undefined);

  app.get("/healthz", async (c) => {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(meeting);
    return c.json({ ok: true, meetings: row?.n ?? 0 });
  });

  // Machine endpoint: a source token, not the browser login (see TOKEN_PATHS in login.ts).
  app.post("/api/v1/meetings", async (c) => {
    const m = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "");
    const src = m ? await authenticateSource(db, m[1]!, (opts.now ?? (() => new Date()))()) : null;
    if (!src) return c.json({ error: "valid source token required" }, 401);

    const declared = Number(c.req.header("content-length") ?? 0);
    if (declared > MAX_BODY) return c.json({ error: "body over 10 MB" }, 413);
    const raw = await c.req.text();
    if (Buffer.byteLength(raw) > MAX_BODY) return c.json({ error: "body over 10 MB" }, 413);

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ error: "body is not JSON" }, 400);
    }
    const b = body as Record<string, unknown> | null;
    if (!b || typeof b !== "object" || Array.isArray(b)) return c.json({ error: "body must be a JSON object" }, 400);
    const { format, source_id: sourceId, text } = b;
    if (typeof format !== "string" || typeof sourceId !== "string" || typeof text !== "string") {
      return c.json({ error: "format, source_id and text must be strings" }, 400);
    }
    if (!sourceId.trim() || !text) return c.json({ error: "source_id and text must not be empty" }, 400);

    const adapter = adapterByFormat(format);
    if (!adapter) return c.json({ error: `unknown format: ${format}` }, 422);

    let r;
    try {
      r = await ingestText(db, { adapter, text, sourceId, machine: src.machine, sourceUser: src.person, sourceRef: src.id, sourcePath: null });
    } catch (err) {
      return c.json({ error: `could not read text as ${format}: ${(err as Error).message}` }, 422);
    }
    const status = r.status === "inserted" ? "created" : r.status;
    return c.json({ id: r.meetingId, status, round_trip_ok: r.roundTripOk });
  });

  app.get("/style.css", (c) => c.body(CSS, 200, { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=300" }));

  app.get("/api/search", async (c) => {
    const hits = await search(db, c.req.query("q") ?? "");
    return c.json(hits.map((h) => ({ ...h, started_at: h.started_at?.toISOString() ?? null })));
  });

  app.get("/", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    const theme = themeOf(c.req.query("theme"));
    const header = `<header class="bar"><div class="bar-row"><a class="brand" href="/">verbatim</a>${searchForm("/", q, "Search meetings")}${headerTools(c)}</div></header>`;
    let body: string;

    if (q) {
      const re = searchRegex(q);
      const hits = await search(db, q);
      const href = (id: string) => `/m/${esc(id)}?q=${esc(encodeURIComponent(q))}#hit-1`;
      const cards = hits
        .map(
          (h) =>
            `<li><a class="card" href="${href(h.id)}"><span class="title">${highlightHtml(esc(h.title ?? "(untitled)"), re)}</span>` +
            `<span class="meta">${esc(formatDateTime(h.started_at, tz))}</span>` +
            (h.snippet ? `<span class="snippet">${markRanges(h.snippet, h.matches)}</span>` : "") +
            `</a></li>`,
        )
        .join("");
      body =
        `<h1>${plural(hits.length, "result", "results")} for &ldquo;${esc(q)}&rdquo;</h1>` +
        (hits.length ? `<ul class="cards">${cards}</ul>` : `<p class="empty">Nothing found.</p>`);
    } else {
      const rows = await db
        .select({
          id: meeting.id,
          title: meeting.title,
          started_at: meeting.startedAt,
          machine: meeting.sourceMachine,
          user: meeting.sourceUser,
          last_ms: sql<string | number | null>`(${meeting.transcript}->-1->>'start_ms')::double precision`,
          speakers: sql<number>`(select count(distinct e->>'speaker') from jsonb_array_elements(${meeting.transcript}) e)::int`,
        })
        .from(meeting)
        .orderBy(sql`${meeting.startedAt} desc nulls last`, desc(meeting.firstSeenAt))
        .limit(500);

      const groups = new Map<string, { label: string; items: string[] }>();
      for (const r of rows) {
        const key = r.started_at ? dayKey(r.started_at, tz) : "none";
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { label: r.started_at ? formatDay(r.started_at, tz) : "No date", items: [] }));
        const meta = [
          r.started_at ? formatTime(r.started_at, tz) : "",
          formatDuration(r.last_ms === null ? null : Number(r.last_ms)),
          r.speakers > 0 ? plural(r.speakers, "speaker", "speakers") : "",
          `${r.machine} · ${r.user ?? "unsorted"}`,
        ].filter(Boolean);
        g.items.push(
          `<li><a class="card" href="/m/${esc(r.id)}"><span class="title">${esc(r.title ?? "(untitled)")}</span><span class="meta">${esc(meta.join(" · "))}</span></a></li>`,
        );
      }
      body = groups.size
        ? [...groups.values()].map((g) => `<h2 class="day">${esc(g.label)}</h2><ul class="cards">${g.items.join("")}</ul>`).join("")
        : `<p class="empty">No meetings yet.</p>`;
    }
    return c.html(page("verbatim", header, body, theme));
  });

  app.get("/m/:id", async (c) => {
    const theme = themeOf(c.req.query("theme"));
    const notFound = () =>
      c.html(page("Not found", `<header class="bar"><div class="bar-row"><a class="brand" href="/">verbatim</a>${headerTools(c)}</div></header>`, "<p>No such meeting.</p>", theme), 404);
    const id = c.req.param("id");
    if (!UUID.test(id)) return notFound();
    const [m] = await db.select().from(meeting).where(eq(meeting.id, id));
    if (!m) return notFound();

    const q = (c.req.query("q") ?? "").trim();
    const re = searchRegex(q);
    const counter: HitCounter = { n: 0 };

    // Document order decides the hit numbers: summary first, then the turns.
    const summaryHtml = m.summaryMd.trim() ? renderSummary(m.summaryMd, re, counter) : "";
    // The whole summary folds away so the transcript is in view; a search opens it to show its hits.
    const summary = summaryHtml ? `<details class="summary-all"${counter.n > 0 ? " open" : ""}><summary>Summary</summary>${summaryHtml}</details>` : "";
    const turns = m.transcript
      .map((t, i) => {
        const name = m.speakers[t.speaker] ?? t.speaker;
        const text = highlightHtml(esc(t.text), re, counter).replace(/\n/g, "<br>");
        return (
          `<article class="turn" id="t-${i}" style="--h:${speakerHue(t.speaker)}">` +
          `<div class="turn-head"><span class="chip">${esc(name)}</span><a class="ts" href="#t-${i}">${esc(clock(t.start_ms))}</a></div>` +
          `<p>${text}</p></article>`
        );
      })
      .join("");

    const last = m.transcript.at(-1);
    const speakerCount = new Set(m.transcript.map((t) => m.speakers[t.speaker] ?? t.speaker)).size;
    const meta = [
      formatDateTime(m.startedAt, tz),
      formatDuration(last ? last.start_ms : null),
      speakerCount ? plural(speakerCount, "speaker", "speakers") : "",
      `${m.sourceMachine} · ${m.sourceUser ?? "unsorted"}`,
    ].filter(Boolean);

    const n = counter.n;
    let matchBar = "";
    let script = "";
    if (q) {
      const links = Array.from({ length: n }, (_, i) => `<a href="#hit-${i + 1}">${i + 1}</a>`).join("");
      matchBar =
        `<div class="matches"><span class="count">${plural(n, "match", "matches")}</span>` +
        (n ? `<a class="nav" data-nav="prev" href="#hit-${n}" aria-label="Previous match">&uarr;</a><a class="nav" data-nav="next" href="#hit-1" aria-label="Next match">&darr;</a>` : "") +
        (n ? `<details class="hitlist"><summary>All</summary><div class="links">${links}</div></details>` : "") +
        `<a href="/m/${esc(id)}">Clear</a></div>`;
      if (n) {
        // Optional: prev/next follow the current hit. Without it the links jump to the last and first hit.
        script = `<script>(function(){var n=${n};function cur(){var m=/hit-(\\d+)/.exec(location.hash);return m?+m[1]:0}document.querySelectorAll("[data-nav]").forEach(function(a){a.addEventListener("click",function(e){e.preventDefault();var c=cur(),t=a.dataset.nav==="next"?(c%n)+1:(c<=1?n:c-1);location.hash="hit-"+t})})})()</script>`;
      }
    }

    const header =
      `<header class="bar"><div class="bar-row"><a class="brand" href="/">verbatim</a>${searchForm(`/m/${id}`, q, "Search this meeting")}${headerTools(c)}</div>${matchBar}</header>`;
    const body =
      `<h1>${esc(m.title ?? "(untitled)")}</h1><p class="lead">${esc(meta.join(" · "))}</p>` +
      summary +
      `<h2 class="transcript-title">Transcript</h2>${turns || `<p class="empty">No transcript.</p>`}${script}`;
    return c.html(page(m.title ?? "Meeting", header, body, theme));
  });

  return app;
}
