import type { Adapter, ParsedMeeting, TranscriptLine } from "./types.js";

/**
 * Yogurt's own record as its MCP returned it: one JSON document holding the raw text of the
 * get_meeting reply and of the get_transcript (format "lines") reply, exactly as received,
 * in a fixed key order: {"v":1,"meeting":"<raw>","transcript":"<raw>"}.
 *
 * The document is the original and is never rebuilt, so render returns it unchanged.
 */

export interface YogurtMcpLayout {
  /** The stored document, byte for byte. */
  text: string;
}

const FORMAT = "yogurt-mcp";

function readDoc(text: string): { meeting: string; transcript: string } {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("not a yogurt-mcp document (not JSON)");
  }
  const d = doc as { v?: unknown; meeting?: unknown; transcript?: unknown } | null;
  if (!d || typeof d !== "object" || d.v !== 1 || typeof d.meeting !== "string" || typeof d.transcript !== "string") {
    throw new Error("not a yogurt-mcp document (expected v 1 with meeting and transcript strings)");
  }
  return { meeting: d.meeting, transcript: d.transcript };
}

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const iso = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

function parse(text: string): ParsedMeeting<YogurtMcpLayout> {
  const raw = readDoc(text);
  let m: Record<string, unknown>;
  let lines: unknown;
  try {
    m = JSON.parse(raw.meeting) as Record<string, unknown>;
    lines = JSON.parse(raw.transcript);
  } catch {
    throw new Error("yogurt-mcp document holds a reply that is not JSON");
  }
  if (!m || typeof m !== "object" || Array.isArray(m) || !Array.isArray(lines)) {
    throw new Error("yogurt-mcp document has an unexpected reply shape");
  }
  const attendees = Array.isArray(m.attendees)
    ? m.attendees.map((a) => (a && typeof a === "object" ? str((a as { name?: unknown }).name) : null)).filter((n): n is string => n !== null)
    : Array.isArray(m.people)
      ? m.people.filter((n): n is string => typeof n === "string" && n !== "")
      : [];
  const transcript: TranscriptLine[] = lines.map((l) => {
    const x = l as { speaker?: unknown; start_ms?: unknown; end_ms?: unknown; text?: unknown };
    return {
      speaker: typeof x.speaker === "string" ? x.speaker : "",
      start_ms: typeof x.start_ms === "number" ? x.start_ms : 0,
      end_ms: typeof x.end_ms === "number" ? x.end_ms : null,
      text: typeof x.text === "string" ? x.text : "",
    };
  });
  return {
    sourceId: str(m.id),
    started_at: iso(m.start),
    ended_at: iso(m.end),
    title: str(m.title),
    attendees,
    summary_md: typeof m.summary === "string" ? m.summary : "",
    my_notes_md: typeof m.myNotes === "string" ? m.myNotes : "",
    transcript,
    layout: { text },
  };
}

export const yogurtMcp: Adapter<YogurtMcpLayout> = {
  tool: "yogurt",
  format: FORMAT,
  parserVersion: "yogurt-mcp/1",
  detect(_fileName, text) {
    try {
      readDoc(text);
      return true;
    } catch {
      return false;
    }
  },
  parse,
  render: (m) => m.layout.text,
};
