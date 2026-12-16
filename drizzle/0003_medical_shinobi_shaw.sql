CREATE TABLE "source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tool" text NOT NULL,
	"machine" text NOT NULL,
	"person" text NOT NULL,
	"token_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "source_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "source_identity_unique" UNIQUE("tool","machine","person")
);
--> statement-breakpoint
ALTER TABLE "meeting" ADD COLUMN "source_ref" uuid;--> statement-breakpoint
ALTER TABLE "meeting" ADD CONSTRAINT "meeting_source_ref_source_id_fk" FOREIGN KEY ("source_ref") REFERENCES "public"."source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
INSERT INTO "source" ("tool", "machine", "person")
SELECT DISTINCT 'yogurt', "source_machine", coalesce("source_user", 'unknown') FROM "meeting";--> statement-breakpoint
UPDATE "meeting" SET "source_ref" = s."id" FROM "source" s
WHERE s."tool" = 'yogurt' AND s."machine" = "meeting"."source_machine" AND s."person" = coalesce("meeting"."source_user", 'unknown');
