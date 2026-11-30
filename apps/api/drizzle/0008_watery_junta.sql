ALTER TABLE "draft_bills" ADD COLUMN "input_source" text;--> statement-breakpoint
ALTER TABLE "draft_bills" ADD COLUMN "batch_id" text;--> statement-breakpoint
ALTER TABLE "draft_bills" ADD COLUMN "captured_at" text;--> statement-breakpoint
ALTER TABLE "draft_bills" ADD COLUMN "media_ref" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "tally_voucher_number" text;--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "tally_group" text;--> statement-breakpoint
ALTER TABLE "price_observations" ADD COLUMN "party_id" text;--> statement-breakpoint
ALTER TABLE "shops" ADD COLUMN "tally_profile" jsonb;--> statement-breakpoint
ALTER TABLE "shops" ADD COLUMN "tally_send_enabled" boolean;