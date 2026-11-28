CREATE TABLE "devices" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"user_id" text NOT NULL,
	"device_id" text NOT NULL,
	"device_name" text,
	"role" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_seen_at" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "draft_bills" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"channel" text NOT NULL,
	"voucher_type" text NOT NULL,
	"invoice_date" text NOT NULL,
	"party_id" text,
	"party_name" text,
	"party_gstin" text,
	"party_state_code" text,
	"payment_mode" text DEFAULT 'CASH' NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"raw_input_text" text,
	"narration" text,
	"status" text DEFAULT 'DRAFT' NOT NULL,
	"kacha_bill_result" jsonb,
	"clarification_meta" jsonb,
	"source_phone" text,
	"finalized_invoice_id" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "global_price_benchmarks" (
	"id" text PRIMARY KEY NOT NULL,
	"barcode" text,
	"canonical_key" text NOT NULL,
	"hsn_code" text,
	"unit" text NOT NULL,
	"avg_selling_price" double precision NOT NULL,
	"min_price" double precision NOT NULL,
	"max_price" double precision NOT NULL,
	"shop_count" integer DEFAULT 1 NOT NULL,
	"sample_count" integer DEFAULT 1 NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoice_counters" (
	"shop_id" text NOT NULL,
	"financial_year" text NOT NULL,
	"series" text NOT NULL,
	"last_sequence" integer DEFAULT 0 NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "invoice_counters_shop_id_financial_year_series_pk" PRIMARY KEY("shop_id","financial_year","series")
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"channel" text NOT NULL,
	"invoice_series" text NOT NULL,
	"invoice_number" text NOT NULL,
	"financial_year" text NOT NULL,
	"voucher_type" text NOT NULL,
	"invoice_date" text NOT NULL,
	"party_id" text,
	"party_name" text NOT NULL,
	"tally_party_name" text NOT NULL,
	"party_gstin" text,
	"party_state_code" text,
	"payment_mode" text NOT NULL,
	"lines" jsonb NOT NULL,
	"gst_summary" jsonb NOT NULL,
	"hsn_summary" jsonb NOT NULL,
	"total_taxable_value" double precision NOT NULL,
	"total_cgst" double precision NOT NULL,
	"total_sgst" double precision NOT NULL,
	"total_igst" double precision NOT NULL,
	"round_off" double precision NOT NULL,
	"grand_total" double precision NOT NULL,
	"narration" text,
	"client_event_id" text NOT NULL,
	"tally_guid" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merge_records" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"primary_id" text NOT NULL,
	"duplicate_id" text NOT NULL,
	"merged_aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"duplicate_tally_name" text,
	"duplicate_tally_guid" text,
	"reason" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "otp_codes" (
	"id" text PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"code" text NOT NULL,
	"expires_at" text NOT NULL,
	"consumed_at" text,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "parties" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"name" text NOT NULL,
	"tally_name" text NOT NULL,
	"tally_guid" text,
	"role" text NOT NULL,
	"phone" text,
	"gstin" text,
	"state_code" text,
	"state_name" text,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"opening_balance" double precision DEFAULT 0 NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "party_ledger_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"party_id" text NOT NULL,
	"channel" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"amount_delta" double precision NOT NULL,
	"client_event_id" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"voucher_number" text NOT NULL,
	"voucher_date" text NOT NULL,
	"voucher_type" text NOT NULL,
	"party_id" text NOT NULL,
	"party_name" text NOT NULL,
	"tally_party_name" text NOT NULL,
	"amount" double precision NOT NULL,
	"payment_mode" text NOT NULL,
	"bank_ledger_name" text,
	"narration" text,
	"client_event_id" text NOT NULL,
	"tally_guid" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shops" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"tally_company_name" text NOT NULL,
	"tally_company_guid" text,
	"gstin" text,
	"state_code" text NOT NULL,
	"state_name" text NOT NULL,
	"gst_mode" text NOT NULL,
	"tally_cash_mode" text NOT NULL,
	"phone" text NOT NULL,
	"address" text,
	"authorized_whatsapp_phones" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_items" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"name" text NOT NULL,
	"tally_name" text NOT NULL,
	"tally_guid" text,
	"sku" text,
	"barcode" text,
	"hsn_code" text,
	"gst_slab" integer DEFAULT 0 NOT NULL,
	"base_unit" text NOT NULL,
	"mrp" double precision,
	"selling_price" double precision DEFAULT 0 NOT NULL,
	"is_tax_inclusive" boolean DEFAULT true NOT NULL,
	"is_quick_item" boolean DEFAULT false NOT NULL,
	"is_loose_item" boolean,
	"alternate_units" jsonb,
	"price_stats" jsonb,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"opening_stock" double precision DEFAULT 0 NOT NULL,
	"opening_rate" double precision,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_ledger_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"item_id" text NOT NULL,
	"channel" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"qty_delta" double precision NOT NULL,
	"unit" text NOT NULL,
	"rate" double precision,
	"client_event_id" text NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tally_sync_outbox" (
	"event_id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"tally_guid" text NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"payload" jsonb NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_shops" (
	"user_id" text NOT NULL,
	"shop_id" text NOT NULL,
	"role" text NOT NULL,
	"created_at" text NOT NULL,
	CONSTRAINT "user_shops_user_id_shop_id_pk" PRIMARY KEY("user_id","shop_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"name" text,
	"created_at" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft_bills" ADD CONSTRAINT "draft_bills_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_counters" ADD CONSTRAINT "invoice_counters_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_records" ADD CONSTRAINT "merge_records_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parties" ADD CONSTRAINT "parties_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_ledger_entries" ADD CONSTRAINT "party_ledger_entries_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_ledger_entries" ADD CONSTRAINT "stock_ledger_entries_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tally_sync_outbox" ADD CONSTRAINT "tally_sync_outbox_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_shops" ADD CONSTRAINT "user_shops_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_shops" ADD CONSTRAINT "user_shops_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "devices_shop_device_uidx" ON "devices" USING btree ("shop_id","device_id");--> statement-breakpoint
CREATE INDEX "devices_shop_role_active_idx" ON "devices" USING btree ("shop_id","role","is_active");--> statement-breakpoint
CREATE INDEX "draft_bills_shop_status_idx" ON "draft_bills" USING btree ("shop_id","status");--> statement-breakpoint
CREATE INDEX "global_price_benchmarks_barcode_idx" ON "global_price_benchmarks" USING btree ("barcode");--> statement-breakpoint
CREATE INDEX "global_price_benchmarks_key_unit_idx" ON "global_price_benchmarks" USING btree ("canonical_key","unit");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_shop_client_event_uidx" ON "invoices" USING btree ("shop_id","client_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_shop_invoice_no_uidx" ON "invoices" USING btree ("shop_id","invoice_number");--> statement-breakpoint
CREATE INDEX "invoices_shop_date_idx" ON "invoices" USING btree ("shop_id","invoice_date");--> statement-breakpoint
CREATE INDEX "merge_records_shop_idx" ON "merge_records" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "otp_codes_phone_created_idx" ON "otp_codes" USING btree ("phone","created_at");--> statement-breakpoint
CREATE INDEX "parties_shop_idx" ON "parties" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "parties_shop_tally_name_idx" ON "parties" USING btree ("shop_id","tally_name");--> statement-breakpoint
CREATE INDEX "party_ledger_shop_party_idx" ON "party_ledger_entries" USING btree ("shop_id","party_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipts_shop_client_event_uidx" ON "receipts" USING btree ("shop_id","client_event_id");--> statement-breakpoint
CREATE INDEX "receipts_shop_date_idx" ON "receipts" USING btree ("shop_id","voucher_date");--> statement-breakpoint
CREATE INDEX "stock_items_shop_idx" ON "stock_items" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "stock_items_shop_tally_name_idx" ON "stock_items" USING btree ("shop_id","tally_name");--> statement-breakpoint
CREATE INDEX "stock_ledger_shop_item_idx" ON "stock_ledger_entries" USING btree ("shop_id","item_id");--> statement-breakpoint
CREATE INDEX "tally_sync_outbox_shop_status_idx" ON "tally_sync_outbox" USING btree ("shop_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "users_phone_uidx" ON "users" USING btree ("phone");