ALTER TABLE "draft_bills" ADD COLUMN "document_kind" text;--> statement-breakpoint
ALTER TABLE "draft_bills" ADD COLUMN "deduct_stock_on_kacha" boolean;--> statement-breakpoint
ALTER TABLE "draft_bills" ADD COLUMN "stock_deducted_on_kacha" boolean;--> statement-breakpoint
ALTER TABLE "stock_items" ADD COLUMN "gst_pending" boolean DEFAULT false NOT NULL;