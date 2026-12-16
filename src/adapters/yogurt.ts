import type { Adapter, ParseContext, ParsedMeeting, TranscriptLine } from "./types.js";

/**
 * Yogurt Markdown export: front matter, `# Title`, `## ` summary sections, `## Transcript`,
 * then turns `**Speaker** (m:ss)` or `(h:mm:ss)` each followed by text.
 *
 * Round trip is the hard rule: the layout keeps every line the common fields do not
 * cover, in order, so render(parse(md)) === md. Transcript text and timestamps are
 * rendered from the common fields; everything else comes from the layout.
 */

export interface FrontMatterEntry {
  /** The key, or "" for lines that belong to no key (kept as they are). */
  key: string;
  /** Raw lines: the `key: value` line plus any continuation lines (lists, indents). */
  lines: string[];
}

export type Part =
  | { t: "fm" }
  | { t: "raw"; lines: string[] }
  | { t: "title"; line: string }
  | { t: "section"; heading: string; body: string[] }
  | { t: "transcriptHeading"; line: string }
  | {
      t: "turn";
      style: "ms" | "hms";
      /** Blank lines between the header and the text. */
      lead: number;
      /** Blank lines after the text, before the next header or the end. */
      trail: number;
      /** The header line verbatim, only when it differs from the standard one. */
      rawHeader?: string;
    };

export interface YogurtLayout {
  eol: "\n" | "\r\n";
  finalNewline: boolean;
  frontMatter: FrontMatterEntry[] | null;
  parts: Part[];
}

const FORMAT = "yogurt-md";
const PARSER_VERSION = "yogurt-md/1";

const KEY_LINE = /^([A-Za-z0-9_][A-Za-z0-9_.-]*):(?:\s|$)/;
const TURN_HEADER = /^\*\*(.+)\*\* \((\d+):(\d{2})(?::(\d{2}))?\)\r?$/;
const TRANSCRIPT_HEADING = /^## Transcript\r?$/;

function formatTs(ms: number, style: "ms" | "hms"): string {
  const total = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (style === "hms") {
    return `${Math.floor(total / 3600)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  }
  return `${Math.floor(total / 60)}:${pad(total % 60)}`;
}

function headerLine(speaker: string, ms: number, style: "ms" | "hms"): string {
  return `**${speaker}** (${formatTs(ms, style)})`;
}

function unquote(v: string): string {
  const s = v.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s) as string;
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

function entryValue(e: FrontMatterEntry): string {
  const first = e.lines[0] ?? "";
  return first.slice(first.indexOf(":") + 1).trim();
}

function entryList(e: FrontMatterEntry): string[] {
  const inline = entryValue(e);
  if (inline.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(inline);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      /* fall through to a plain split */
    }
    return inline
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map(unquote)
      .filter(Boolean);
  }
  const items = e.lines
    .slice(1)
    .map((l) => /^\s*-\s+(.*)$/.exec(l)?.[1])
    .filter((v): v is string => v !== undefined)
    .map(unquote);
  if (items.length) return items;
  return inline ? [unquote(inline)] : [];
}

function toIso(v: string | undefined): string | null {
  if (!v) return null;
  const d = new Date(unquote(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Date, and optionally a time, from a file name such as "2026-02-10 14-30 Title.md". Read as UTC. */
function fromFileName(fileName: string | undefined): { startedAt: string | null; title: string | null } {
  if (!fileName) return { startedAt: null, title: null };
  const base = fileName.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, "");
  const m = /(\d{4})-(\d{2})-(\d{2})(?:[ T_-]+(\d{2})[-:.h]?(\d{2}))?/.exec(base);
  if (!m) return { startedAt: null, title: base.trim() || null };
  const [, y, mo, d, h, mi] = m;
  const date = new Date(Date.UTC(+y!, +mo! - 1, +d!, h ? +h : 0, mi ? +mi : 0));
  const rest = (base.slice(0, m.index) + base.slice(m.index + m[0].length)).replace(/^[\s_-]+|[\s_-]+$/g, "");
  return { startedAt: Number.isNaN(date.getTime()) ? null : date.toISOString(), title: rest || null };
}

function parse(text: string, ctx: ParseContext = {}): ParsedMeeting<YogurtLayout> {
  const crlf = text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
  const eol: "\n" | "\r\n" = crlf ? "\r\n" : "\n";
  const lines = text.split(eol);
  const finalNewline = text.endsWith(eol);
  if (finalNewline) lines.pop();

  const parts: Part[] = [];
  let frontMatter: FrontMatterEntry[] | null = null;
  let i = 0;

  if (lines[0] === "---") {
    const close = lines.indexOf("---", 1);
    if (close > 0) {
      frontMatter = [];
      for (const l of lines.slice(1, close)) {
        const last = frontMatter.at(-1);
        if (KEY_LINE.test(l)) frontMatter.push({ key: KEY_LINE.exec(l)![1]!, lines: [l] });
        else if (last && last.key !== "") last.lines.push(l);
        else if (last) last.lines.push(l);
        else frontMatter.push({ key: "", lines: [l] });
      }
      parts.push({ t: "fm" });
      i = close + 1;
    }
  }

  const raw = (l: string) => {
    const last = parts.at(-1);
    if (last?.t === "raw") last.lines.push(l);
    else parts.push({ t: "raw", lines: [l] });
  };

  const transcript: TranscriptLine[] = [];
  const bodies: string[][] = [];
  let hasTitle = false;
  let inTranscript = false;
  let titleText: string | null = null;
  let currentSection: { heading: string; body: string[] } | null = null;
  const sections: { heading: string; body: string[] }[] = [];

  for (; i < lines.length; i++) {
    const l = lines[i]!;
    if (inTranscript) {
      const h = TURN_HEADER.exec(l);
      if (h) {
        const speaker = h[1]!;
        const style = h[4] !== undefined ? "hms" : "ms";
        const secs = style === "hms" ? +h[2]! * 3600 + +h[3]! * 60 + +h[4]! : +h[2]! * 60 + +h[3]!;
        const start_ms = secs * 1000;
        const turn: Part = { t: "turn", style, lead: 0, trail: 0 };
        if (headerLine(speaker, start_ms, style) !== l) turn.rawHeader = l;
        parts.push(turn);
        transcript.push({ speaker, start_ms, end_ms: null, text: "" });
        bodies.push([]);
      } else if (bodies.length) {
        bodies.at(-1)!.push(l);
      } else {
        raw(l);
      }
      continue;
    }
    if (TRANSCRIPT_HEADING.test(l)) {
      parts.push({ t: "transcriptHeading", line: l });
      inTranscript = true;
      currentSection = null;
    } else if (l.startsWith("## ")) {
      currentSection = { heading: l, body: [] };
      sections.push(currentSection);
      parts.push({ t: "section", heading: l, body: currentSection.body });
    } else if (currentSection) {
      currentSection.body.push(l);
    } else if (!hasTitle && l.startsWith("# ")) {
      hasTitle = true;
      titleText = l.slice(2).replace(/\r$/, "").trim();
      parts.push({ t: "title", line: l });
    } else {
      raw(l);
    }
  }

  // Split each turn body into leading blanks, text, trailing blanks.
  let turnIdx = 0;
  for (const p of parts) {
    if (p.t !== "turn") continue;
    const body = bodies[turnIdx]!;
    let a = 0;
    while (a < body.length && body[a] === "") a++;
    if (a === body.length) {
      p.lead = a;
      transcript[turnIdx]!.text = "";
    } else {
      let b = body.length;
      while (body[b - 1] === "") b--;
      p.lead = a;
      p.trail = body.length - b;
      transcript[turnIdx]!.text = body.slice(a, b).join(eol === "\r\n" ? "\r\n" : "\n");
    }
    turnIdx++;
  }
  for (let k = 0; k < transcript.length - 1; k++) transcript[k]!.end_ms = transcript[k + 1]!.start_ms;

  // Derived common fields.
  const fm = new Map<string, FrontMatterEntry>();
  for (const e of frontMatter ?? []) if (e.key && !fm.has(e.key)) fm.set(e.key, e);
  const fmVal = (k: string) => (fm.has(k) ? entryValue(fm.get(k)!) : undefined);
  const fromName = fromFileName(ctx.fileName);

  const started_at = toIso(fmVal("date") ?? fmVal("start")) ?? fromName.startedAt;
  let ended_at = toIso(fmVal("end"));
  const last = transcript.at(-1);
  if (!ended_at && started_at && last) ended_at = new Date(new Date(started_at).getTime() + last.start_ms).toISOString();

  const title =
    (titleText || null) ??
    (fmVal("title") ? unquote(fmVal("title")!) : null) ??
    (fmVal("event-title") ? unquote(fmVal("event-title")!) : null) ??
    fromName.title;

  const notes = sections.filter((s) => /^## My notes\s*$/i.test(s.heading));
  const summaries = sections.filter((s) => !notes.includes(s));
  const flat = (s: { heading: string; body: string[] }) => [s.heading, ...s.body].join("\n").trim();
  const sourceId = fmVal("yogurt-id") ? unquote(fmVal("yogurt-id")!) : null;

  return {
    sourceId: sourceId || null,
    started_at,
    ended_at,
    title,
    attendees: fm.has("attendees") ? entryList(fm.get("attendees")!) : [],
    summary_md: summaries.map(flat).join("\n\n"),
    my_notes_md: notes.map((s) => s.body.join("\n").trim()).join("\n\n"),
    transcript,
    layout: { eol, finalNewline, frontMatter, parts },
  };
}

function render(m: ParsedMeeting<YogurtLayout>): string {
  const { eol, finalNewline, frontMatter, parts } = m.layout;
  const out: string[] = [];
  let turn = 0;
  for (const p of parts) {
    switch (p.t) {
      case "fm":
        out.push("---", ...(frontMatter ?? []).flatMap((e) => e.lines), "---");
        break;
      case "raw":
        out.push(...p.lines);
        break;
      case "title":
        out.push(p.line);
        break;
      case "section":
        out.push(p.heading, ...p.body);
        break;
      case "transcriptHeading":
        out.push(p.line);
        break;
      case "turn": {
        const t = m.transcript[turn++];
        if (!t) throw new Error("layout has more turns than the transcript");
        out.push(p.rawHeader ?? headerLine(t.speaker, t.start_ms, p.style));
        for (let k = 0; k < p.lead; k++) out.push("");
        if (t.text !== "") out.push(...t.text.split(eol === "\r\n" ? "\r\n" : "\n"));
        for (let k = 0; k < p.trail; k++) out.push("");
        break;
      }
    }
  }
  return out.join(eol) + (finalNewline ? eol : "");
}

function detect(fileName: string, text: string): boolean {
  if (!/\.md$/i.test(fileName)) return false;
  return /^yogurt-id:/m.test(text) || (/^## Transcript\r?$/m.test(text) && /^\*\*.+\*\* \(\d+:\d{2}/m.test(text));
}

export const yogurt: Adapter<YogurtLayout> = {
  tool: "yogurt",
  format: FORMAT,
  parserVersion: PARSER_VERSION,
  detect,
  parse,
  render,
};
