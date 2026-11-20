CREATE TABLE "customer_segments" (
	"customer_id" text PRIMARY KEY NOT NULL,
	"customer_phone_hash" text NOT NULL,
	"customer_name" text,
	"tier" text,
	"rfm_segment" text,
	"synced_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "default_denomination" bigint;