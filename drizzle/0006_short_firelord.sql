CREATE TABLE "phone_blacklist" (
	"phone_hash" text PRIMARY KEY NOT NULL,
	"reason" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "default_validity_days" integer;