CREATE TABLE "campaign_prize_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"code_prefix" text NOT NULL,
	"denomination" bigint NOT NULL,
	"quantity_total" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "campaign_prize_tiers" ADD CONSTRAINT "campaign_prize_tiers_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_prize_tiers_campaign" ON "campaign_prize_tiers" USING btree ("campaign_id");