INSERT INTO "source" ("tool", "machine", "person")
SELECT DISTINCT 'yogurt', "source_machine", coalesce("source_user", 'unknown') FROM "meeting" WHERE "source_ref" IS NULL
ON CONFLICT ("tool","machine","person") DO NOTHING;--> statement-breakpoint
UPDATE "meeting" SET "source_ref" = s."id" FROM "source" s
WHERE "meeting"."source_ref" IS NULL AND s."tool" = 'yogurt' AND s."machine" = "meeting"."source_machine" AND s."person" = coalesce("meeting"."source_user", 'unknown');--> statement-breakpoint
DROP INDEX "meeting_machine_unique";--> statement-breakpoint
DROP INDEX "meeting_source_ref_unique";--> statement-breakpoint
ALTER TABLE "meeting" ALTER COLUMN "source_ref" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_source_ref_unique" ON "meeting" USING btree ("source_ref","source_id");