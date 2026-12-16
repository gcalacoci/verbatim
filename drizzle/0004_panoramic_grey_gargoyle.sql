ALTER TABLE "meeting" DROP CONSTRAINT "meeting_source_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_source_ref_unique" ON "meeting" USING btree ("source_ref","source_id") WHERE "meeting"."source_ref" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "meeting_machine_unique" ON "meeting" USING btree ("source_machine","source_id") WHERE "meeting"."source_ref" is null;