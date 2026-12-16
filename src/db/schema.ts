import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { TranscriptLine } from "../adapters/types.js";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/** A tool on a machine for a person. The token authenticates pushes; only its sha256 is stored (null until issued). */
export const source = pgTable(
  "source",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tool: text("tool").notNull(),
    machine: text("machine").notNull(),
    person: text("person").notNull(),
    tokenHash: text("token_hash").unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [unique("source_identity_unique").on(t.tool, t.machine, t.person)],
);

export const meeting = pgTable(
  "meeting",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceMachine: text("source_machine").notNull(),
    sourceId: text("source_id").notNull(),
    /** Second folder level under the machine folder; null when the file sits above it. */
    sourceUser: text("source_user"),
    /** The source that delivered this meeting. New code paths set it; source_machine and source_user stay for history. */
    sourceRef: uuid("source_ref").references(() => source.id),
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
    // One meeting per (source, tool id) for rows an API source delivered. Two sources on one machine cannot collide.
    uniqueIndex("meeting_source_ref_unique").on(t.sourceRef, t.sourceId).where(sql`${t.sourceRef} is not null`),
    // File-scan rows have no source: one per (machine, id), as before.
    uniqueIndex("meeting_machine_unique").on(t.sourceMachine, t.sourceId).where(sql`${t.sourceRef} is null`),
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

/** An account. Nothing tool-specific lives here; email is empty for now and reserved for a later outside sign-in. */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Always lower-case (enforced by a check). */
    username: text("username").notNull().unique(),
    email: text("email"),
    passwordHash: text("password_hash").notNull(),
    isAdmin: boolean("is_admin").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
  },
  (t) => [check("users_username_lower", sql`${t.username} = lower(${t.username})`)],
);

/** id is the sha256 of the random token held in the cookie; the token itself is never stored. */
export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/** One-time registration links. tokenHash is the sha256 of the token shown once to the admin. */
export const invites = pgTable("invites", {
  tokenHash: text("token_hash").primaryKey(),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedBy: uuid("used_by").references(() => users.id, { onDelete: "set null" }),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

/** A single row (id 1): registration is open for everyone until this time, or closed when null. */
export const settings = pgTable(
  "settings",
  {
    id: integer("id").primaryKey().default(1),
    registrationOpenUntil: timestamp("registration_open_until", { withTimezone: true }),
  },
  (t) => [check("settings_single_row", sql`${t.id} = 1`)],
);
