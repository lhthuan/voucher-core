CREATE TABLE "product_categories" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true,
	"synced_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "customer_id" text;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "customer_name" text;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "min_basket_value" bigint;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "allowed_store_ids" text[];--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "applicable_industries" text[];--> statement-breakpoint
CREATE INDEX "idx_vouchers_customer_id" ON "vouchers" USING btree ("customer_id");