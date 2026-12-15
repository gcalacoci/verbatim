import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { TranscriptLine } from "../adapters/types.js";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const meeting = pgTable(
  "meeting",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceMachine: text("source_machine").notNull(),
    sourceId: text("source_id").notNull(),
    /** The file as it arrived. The truth; never changed except by a new version of the file. */
    sourceText: text("source_text").notNull(),
    format: text("format").notNull(),
    sourcePath: text("source_path"),
    contentHash: text("content_hash").notNull(),

    // Derived: written only by ingest, only from sourceText.
    transcript: jsonb("transcript").$type<TranscriptLine[]>().notNull(),
    parserVersion: text("parser_version").notNull(),
    roundTripOk: boolean("round_trip_ok").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    title: text("title"),
    attendees: jsonb("attendees").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    summaryMd: text("summary_md").notNull().default(""),
    myNotesMd: text("my_notes_md").notNull().default(""),
    /** Speaker label to name. Filled by hand or by config; unknown labels stay as they are. */
    speakers: jsonb("speakers").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    /** Transcript text and speaker names flattened by ingest, so fts can be a plain generated column. */
    searchText: text("search_text").notNull().default(""),
    fts: tsvector("fts").generatedAlwaysAs(
      sql`setweight(to_tsvector('simple', coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(summary_md, '')), 'B') || setweight(to_tsvector('simple', coalesce(my_notes_md, '')), 'B') || to_tsvector('simple', coalesce(search_text, ''))`,
    ),

    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("meeting_source_unique").on(t.sourceMachine, t.sourceId),
    index("meeting_fts_idx").using("gin", t.fts),
  ],
);

/** A row only when the content hash changes. Hashes only, no text copies. */
export const meetingVersion = pgTable("meeting_version", {
  id: uuid("id").primaryKey().defaultRandom(),
  meetingId: uuid("meeting_id")
    .notNull()
    .references(() => meeting.id),
  contentHash: text("content_hash").notNull(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
});
