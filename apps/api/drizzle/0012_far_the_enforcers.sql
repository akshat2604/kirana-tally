CREATE TABLE "correction_events" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"at" text NOT NULL,
	"kind" text NOT NULL,
	"event" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_log_labels" (
	"id" text PRIMARY KEY NOT NULL,
	"record_id" text NOT NULL,
	"shop_id" text NOT NULL,
	"at" text NOT NULL,
	"label" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_log_records" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"created_at" text NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"record" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "correction_events_shop_at_idx" ON "correction_events" USING btree ("shop_id","at");--> statement-breakpoint
CREATE INDEX "voice_log_labels_shop_record_idx" ON "voice_log_labels" USING btree ("shop_id","record_id");--> statement-breakpoint
CREATE INDEX "voice_log_records_shop_created_idx" ON "voice_log_records" USING btree ("shop_id","created_at");