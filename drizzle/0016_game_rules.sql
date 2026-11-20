CREATE TABLE "game_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT true,
	"max_plays_per_customer_per_day" integer,
	"max_plays_per_customer_total" integer,
	"messages" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now()
);--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "game_rule_id" uuid;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_game_rule_id_game_rules_id_fk" FOREIGN KEY ("game_rule_id") REFERENCES "public"."game_rules"("id") ON DELETE no action ON UPDATE no action;
