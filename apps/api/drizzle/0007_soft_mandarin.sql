CREATE TABLE "ai_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"at" text NOT NULL,
	"channel" text NOT NULL,
	"model" text NOT NULL,
	"prompt_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cost_inr" double precision NOT NULL,
	"voice_log_id" text,
	"draft_id" text
);
--> statement-breakpoint
CREATE TABLE "knowledge_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text,
	"at" text NOT NULL,
	"kind" text NOT NULL,
	"item_id" text,
	"before" jsonb,
	"after" jsonb,
	"evidence" jsonb,
	"status" text NOT NULL,
	"decided_at" text
);
--> statement-breakpoint
CREATE TABLE "parser_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"voice_log_id" text NOT NULL,
	"shop_id" text NOT NULL,
	"reviewed_at" text NOT NULL,
	"verdict" text NOT NULL,
	"expected" jsonb,
	"pulled_at" text
);
--> statement-breakpoint
CREATE INDEX "ai_usage_shop_at_idx" ON "ai_usage" USING btree ("shop_id","at");--> statement-breakpoint
CREATE INDEX "knowledge_changes_shop_status_idx" ON "knowledge_changes" USING btree ("shop_id","status");--> statement-breakpoint
CREATE INDEX "parser_reviews_shop_idx" ON "parser_reviews" USING btree ("shop_id");