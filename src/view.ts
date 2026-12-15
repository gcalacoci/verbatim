import MarkdownIt from "markdown-it";

/** Pure helpers for the web page: time, safe Markdown, highlighting, snippets. No database, no I/O. */

export const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** One whole HTML page: header and body are already escaped HTML, the title is escaped here. */
export function page(title: string, header: string, body: string, theme?: string): string {
  const attr = theme ? ` data-theme="${theme}"` : "";
  return (
    `<!doctype html><html lang="en"${attr}><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light dark"><title>${esc(title)}</title>` +
    `<link rel="stylesheet" href="/style.css"></head><body>${header}<main>${body}</main></body></html>`
  );
}

// ---- time -----------------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function zoned(d: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    weekday: get("weekday"),
    year: get("year"),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: get("hour").padStart(2, "0"),
    minute: get("minute").padStart(2, "0"),
  };
}

/** "Tue 15 Dec 2026, 11:47" in the given zone. */
export function formatDateTime(d: Date | null, timeZone: string): string {
  if (!d) return "no date";
  const z = zoned(d, timeZone);
  return `${z.weekday} ${z.day} ${MONTHS[z.month - 1]} ${z.year}, ${z.hour}:${z.minute}`;
}

/** "Tue 15 Dec 2026". */
export function formatDay(d: Date, timeZone: string): string {
  const z = zoned(d, timeZone);
  return `${z.weekday} ${z.day} ${MONTHS[z.month - 1]} ${z.year}`;
}

/** "11:47". */
export function formatTime(d: Date, timeZone: string): string {
  const z = zoned(d, timeZone);
  return `${z.hour}:${z.minute}`;
}

/** "2026-12-15", the calendar day in the given zone. */
export function dayKey(d: Date, timeZone: string): string {
  const z = zoned(d, timeZone);
  return `${z.year}-${String(z.month).padStart(2, "0")}-${String(z.day).padStart(2, "0")}`;
}

/** "42 min", "1 h", "2 h 2 min". Empty when unknown. */
export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return "";
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** m:ss, or h:mm:ss from an hour on. */
export function clock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const ss = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

// ---- search terms and highlighting ----------------------------------------------------------

const WORD = /[\p{L}\p{N}_]+/gu;

/**
 * A whole-word, case-insensitive matcher for the words of a web-search style query.
 * Quotes and `or` are dropped, `-word` is excluded. Null when nothing is left.
 */
export function searchRegex(q: string): RegExp | null {
  const kept = q.replace(/(^|\s)-[\p{L}\p{N}_]+/gu, " ");
  const words = [...new Set((kept.match(WORD) ?? []).filter((w) => w.toLowerCase() !== "or").map((w) => w.toLowerCase()))];
  if (!words.length) return null;
  words.sort((a, b) => b.length - a.length);
  const alt = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alt})(?![\\p{L}\\p{N}_])`, "giu");
}

export interface HitCounter {
  n: number;
}

/**
 * Wrap matches in <mark> inside HTML that is already escaped. Tags and entities are never
 * touched. With a counter, each mark gets id="hit-N", numbered in document order.
 */
export function highlightHtml(html: string, re: RegExp | null, counter?: HitCounter): string {
  if (!re) return html;
  return html
    .split(/(<[^>]*>|&#?\w+;)/)
    .map((piece, i) => {
      if (i % 2 === 1) return piece;
      return piece.replace(re, (m) => (counter ? `<mark id="hit-${++counter.n}">${m}</mark>` : `<mark>${m}</mark>`));
    })
    .join("");
}

/** Escape plain text and wrap the given [start, end) ranges in <mark>. */
export function markRanges(text: string, ranges: [number, number][]): string {
  let out = "";
  let at = 0;
  for (const [a, b] of ranges) {
    out += esc(text.slice(at, a)) + `<mark>${esc(text.slice(a, b))}</mark>`;
    at = b;
  }
  return out + esc(text.slice(at));
}

// ---- Markdown -------------------------------------------------------------------------------

/** Raw HTML off: anything that looks like a tag in the source is shown as text. */
const md = new MarkdownIt({ html: false, linkify: false, breaks: false });

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

/** Markdown to one line of plain text, for snippets. */
export function plainText(src: string): string {
  return md
    .render(src)
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]!)
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The summary as safe HTML. Each `##` section becomes an open <details>; text before the
 * first one is shown plain. Matches are marked and numbered through the counter.
 */
export function renderSummary(src: string, re: RegExp | null, counter?: HitCounter): string {
  const tokens = md.parse(src, {});
  const groups: { title: string | null; body: typeof tokens }[] = [{ title: null, body: [] }];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.type === "heading_open" && t.tag === "h2" && t.level === 0) {
      const inline = tokens[i + 1];
      groups.push({ title: inline ? md.renderer.renderInline(inline.children ?? [], md.options, {}) : "", body: [] });
      i += 2; // inline and heading_close
      continue;
    }
    groups[groups.length - 1]!.body.push(t);
  }
  const hl = (h: string) => highlightHtml(h, re, counter);
  let out = "";
  for (const g of groups) {
    const body = g.body.length ? `<div class="md">${hl(md.renderer.render(g.body, md.options, {}))}</div>` : "";
    if (g.title === null) out += body;
    else out += `<details open><summary>${hl(g.title)}</summary>${body}</details>`;
  }
  return out;
}

// ---- snippets -------------------------------------------------------------------------------

export interface Snippet {
  text: string;
  /** [start, end) offsets into text, in UTF-16 code units. */
  matches: [number, number][];
}

/** A short plain-text window around the first match, with the match ranges. */
export function makeSnippet(source: string, re: RegExp | null, window = 200, lead = 60): Snippet {
  const text = source.replace(/\s+/g, " ").trim();
  const first = re ? (text.search(re) < 0 ? 0 : text.search(re)) : 0;
  let start = 0;
  let end = text.length;
  if (text.length > window) {
    start = Math.max(0, first - lead);
    end = Math.min(text.length, start + window);
    if (start > 0) {
      const sp = text.indexOf(" ", start);
      if (sp !== -1 && sp < first) start = sp + 1;
    }
    if (end < text.length) {
      const sp = text.lastIndexOf(" ", end);
      if (sp > first) end = sp;
    }
  }
  const out = (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
  const matches = re ? [...out.matchAll(re)].map((m) => [m.index, m.index + m[0].length] as [number, number]) : [];
  return { text: out, matches };
}

// ---- speakers -------------------------------------------------------------------------------

/** A stable hue (0-359) from a speaker label; the stylesheet turns it into a readable chip. */
export function speakerHue(label: string): number {
  let h = 2166136261;
  for (let i = 0; i < label.length; i++) {
    h ^= label.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h % 360;
}
