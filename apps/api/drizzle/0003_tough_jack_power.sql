CREATE TABLE "price_observations" (
	"id" text PRIMARY KEY NOT NULL,
	"shop_id" text NOT NULL,
	"item_id" text NOT NULL,
	"canonical_key" text NOT NULL,
	"unit" text NOT NULL,
	"rate_paise" integer NOT NULL,
	"qty_base" double precision NOT NULL,
	"source" text NOT NULL,
	"invoice_id" text NOT NULL,
	"observed_at" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "price_observations" ADD CONSTRAINT "price_observations_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "price_observations_key_idx" ON "price_observations" USING btree ("canonical_key","observed_at");--> statement-breakpoint
CREATE INDEX "price_observations_shop_item_idx" ON "price_observations" USING btree ("shop_id","item_id");