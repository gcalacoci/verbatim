/** One spoken turn, with the source tool's own speaker label. */
export interface TranscriptLine {
  speaker: string;
  start_ms: number;
  /** Start of the next turn; null for the last turn. */
  end_ms: number | null;
  text: string;
}

export interface ParseContext {
  /** File name or path, used only to fill what the file itself lacks. */
  fileName?: string;
}

/**
 * The common meeting shape every adapter produces. `layout` is the adapter's own
 * lossless pass-through: everything the source text holds that the common fields do not.
 */
export interface ParsedMeeting<Layout = unknown> {
  /** The tool's own id, or null when the file has none (ingest then hashes the path). */
  sourceId: string | null;
  started_at: string | null;
  ended_at: string | null;
  title: string | null;
  attendees: string[];
  summary_md: string;
  my_notes_md: string;
  transcript: TranscriptLine[];
  layout: Layout;
}

export interface Adapter<Layout = any> {
  /** The source tool this adapter reads, for example "yogurt". Several adapters of one tool share it. */
  tool: string;
  /** Open adapter name stored in meeting.format, for example "yogurt-md". */
  format: string;
  /** Bump when parse output changes; ingest can then re-derive rows from source_text. */
  parserVersion: string;
  detect(fileName: string, text: string): boolean;
  parse(text: string, ctx?: ParseContext): ParsedMeeting<Layout>;
  /** Back to the source text. render(parse(text)) must equal text byte for byte. */
  render(meeting: ParsedMeeting<Layout>): string;
  /** Optional: the payload for a tool that accepts imports. Read-only sources omit it. */
  export?(meeting: ParsedMeeting<Layout>): unknown;
}
