ALTER TABLE "campaign_prize_tiers" ADD COLUMN "requires_customer_id" boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE "campaign_prize_tiers" ADD COLUMN "odds_weight" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_prize_tiers_campaign_prefix" ON "campaign_prize_tiers" USING btree ("campaign_id","code_prefix");