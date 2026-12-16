import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { Adapter } from "./adapters/types.js";
import { yogurt } from "./adapters/yogurt.js";
import * as schema from "./db/schema.js";
import { meeting, meetingVersion } from "./db/schema.js";
import { ensureSource } from "./sources.js";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface IngestOptions {
  /** Adapters to try, first match wins. Defaults to the built-in ones. */
  adapters?: Adapter[];
  /** Folder-derived owner of the file; null when unknown. Updated on re-ingest when it changes. */
  sourceUser?: string | null;
}

export interface IngestResult {
  status: "inserted" | "updated" | "unchanged";
  meetingId: string;
  roundTripOk: boolean;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export interface IngestTextInput {
  adapter: Adapter;
  text: string;
  /** File name or path; used to fill what the text lacks and, for files, stored as source_path. */
  name?: string;
  /** The tool's own id when the caller knows it (API); otherwise parsed from the text, else the hash of the name. */
  sourceId?: string;
  machine: string;
  sourceUser: string | null;
  /** The source row that delivered this meeting. Default: the row for (adapter tool, machine, sourceUser or "unknown"), created if missing. Dedupe is per source. */
  sourceRef?: string | null;
  /** Stored as source_path. Default: name, or null when there is no name. */
  sourcePath?: string | null;
}

/**
 * The one ingest path, shared by the file scan and the API. Same content hash: no write.
 * New or changed: upsert the meeting (source_text is the truth, the rest is derived from it)
 * and add one meeting_version row. A failed round trip still stores source_text, with round_trip_ok=false.
 */
export async function ingestText(db: Db, input: IngestTextInput): Promise<IngestResult> {
  const { adapter, text, machine } = input;
  const sourceUser = input.sourceUser;
  const sourceRef = input.sourceRef ?? (await ensureSource(db, { tool: adapter.tool, machine, person: sourceUser ?? "unknown" })).id;
  const contentHash = sha256(text);
  const parsed = adapter.parse(text, input.name === undefined ? undefined : { fileName: input.name });
  const sourceId = input.sourceId ?? parsed.sourceId ?? sha256(input.name ?? "");
  const sourcePath = input.sourcePath !== undefined ? input.sourcePath : (input.name ?? null);

  let roundTripOk = false;
  try {
    roundTripOk = adapter.render(parsed) === text;
  } catch {
    roundTripOk = false;
  }

  const searchText = [...new Set(parsed.transcript.map((t) => t.speaker)), ...parsed.transcript.map((t) => t.text)].join("\n");

  return db.transaction(async (tx) => {
    const key = and(eq(meeting.sourceRef, sourceRef), eq(meeting.sourceId, sourceId));
    const [existing] = await tx
      .select({ id: meeting.id, contentHash: meeting.contentHash, sourceUser: meeting.sourceUser })
      .from(meeting)
      .where(key);

    if (existing && existing.contentHash === contentHash) {
      if (existing.sourceUser !== sourceUser) {
        await tx.update(meeting).set({ sourceUser, updatedAt: new Date() }).where(eq(meeting.id, existing.id));
      }
      const [row] = await tx.select({ ok: meeting.roundTripOk }).from(meeting).where(eq(meeting.id, existing.id));
      return { status: "unchanged", meetingId: existing.id, roundTripOk: row!.ok };
    }

    const derived = {
      sourceUser,
      sourceText: text,
      format: adapter.format,
      sourcePath,
      contentHash,
      transcript: parsed.transcript,
      parserVersion: adapter.parserVersion,
      roundTripOk,
      startedAt: parsed.started_at ? new Date(parsed.started_at) : null,
      endedAt: parsed.ended_at ? new Date(parsed.ended_at) : null,
      title: parsed.title,
      attendees: parsed.attendees,
      summaryMd: parsed.summary_md,
      myNotesMd: parsed.my_notes_md,
      searchText,
    };

    let id: string;
    let status: IngestResult["status"];
    if (existing) {
      await tx.update(meeting).set({ ...derived, updatedAt: new Date() }).where(eq(meeting.id, existing.id));
      id = existing.id;
      status = "updated";
    } else {
      const [row] = await tx
        .insert(meeting)
        .values({ sourceMachine: machine, sourceId, sourceRef, ...derived })
        .returning({ id: meeting.id });
      id = row!.id;
      status = "inserted";
    }
    await tx.insert(meetingVersion).values({ meetingId: id, contentHash, sizeBytes: Buffer.byteLength(text) });
    return { status, meetingId: id, roundTripOk };
  });
}

/** Read one source file into the store: pick the adapter that recognises it, then ingestText. */
export async function ingestFile(
  input: string | { name: string; text: string },
  db: Db,
  machine: string,
  opts: IngestOptions = {},
): Promise<IngestResult> {
  const name = typeof input === "string" ? input : input.name;
  const text = typeof input === "string" ? readFileSync(input, "utf8") : input.text;
  const adapters = opts.adapters ?? [yogurt];
  const adapter = adapters.find((a) => a.detect(name, text));
  if (!adapter) throw new Error(`No adapter recognises ${name}`);
  return ingestText(db, { adapter, text, name, machine, sourceUser: opts.sourceUser ?? null });
}
