CREATE TABLE "global_item_knowledge" (
	"canonical_key" text PRIMARY KEY NOT NULL,
	"item_name" text NOT NULL,
	"base_unit" text NOT NULL,
	"shop_count" integer NOT NULL,
	"sample_count" integer NOT NULL,
	"median_rate_paise" integer,
	"p10_rate_paise" integer,
	"p90_rate_paise" integer,
	"usual_gst_slab" double precision,
	"gst_consistency" double precision,
	"confidence" text NOT NULL,
	"updated_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shop_item_knowledge" (
	"shop_id" text NOT NULL,
	"item_key" text NOT NULL,
	"canonical_key" text NOT NULL,
	"item_name" text NOT NULL,
	"base_unit" text NOT NULL,
	"tally_bill_count" integer NOT NULL,
	"kiran_bill_count" integer NOT NULL,
	"last_sold_at" text,
	"median_rate_paise" integer,
	"p10_rate_paise" integer,
	"p90_rate_paise" integer,
	"usual_gst_slab" double precision,
	"gst_consistency" double precision,
	"on_pakka_share" double precision,
	"confidence" text NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "shop_item_knowledge_shop_id_item_key_pk" PRIMARY KEY("shop_id","item_key")
);
--> statement-breakpoint
CREATE TABLE "tally_voucher_lines" (
	"shop_id" text NOT NULL,
	"voucher_guid" text NOT NULL,
	"line_index" integer NOT NULL,
	"voucher_date" text NOT NULL,
	"voucher_number" text NOT NULL,
	"party_name" text NOT NULL,
	"stock_item_name" text NOT NULL,
	"qty" double precision NOT NULL,
	"unit" text NOT NULL,
	"taxable_paise" integer NOT NULL,
	"gst_slab" double precision,
	CONSTRAINT "tally_voucher_lines_shop_id_voucher_guid_line_index_pk" PRIMARY KEY("shop_id","voucher_guid","line_index")
);
--> statement-breakpoint
ALTER TABLE "shop_item_knowledge" ADD CONSTRAINT "shop_item_knowledge_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tally_voucher_lines" ADD CONSTRAINT "tally_voucher_lines_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shop_item_knowledge_canonical_idx" ON "shop_item_knowledge" USING btree ("canonical_key");--> statement-breakpoint
CREATE INDEX "tally_voucher_lines_shop_date_idx" ON "tally_voucher_lines" USING btree ("shop_id","voucher_date");