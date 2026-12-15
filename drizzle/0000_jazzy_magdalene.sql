CREATE TABLE "meeting" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_machine" text NOT NULL,
	"source_id" text NOT NULL,
	"source_text" text NOT NULL,
	"format" text NOT NULL,
	"source_path" text,
	"content_hash" text NOT NULL,
	"transcript" jsonb NOT NULL,
	"parser_version" text NOT NULL,
	"round_trip_ok" boolean NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"title" text,
	"attendees" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"summary_md" text DEFAULT '' NOT NULL,
	"my_notes_md" text DEFAULT '' NOT NULL,
	"speakers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"search_text" text DEFAULT '' NOT NULL,
	"fts" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(summary_md, '')), 'B') || setweight(to_tsvector('simple', coalesce(my_notes_md, '')), 'B') || to_tsvector('simple', coalesce(search_text, ''))) STORED,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meeting_source_unique" UNIQUE("source_machine","source_id")
);
--> statement-breakpoint
CREATE TABLE "meeting_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"content_hash" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"size_bytes" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meeting_version" ADD CONSTRAINT "meeting_version_meeting_id_meeting_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meeting"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_fts_idx" ON "meeting" USING gin ("fts");