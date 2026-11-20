ALTER TABLE "vouchers" ADD COLUMN "referrer_customer_id" text;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "reward_voucher_id" uuid;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_reward_voucher_id_vouchers_id_fk" FOREIGN KEY ("reward_voucher_id") REFERENCES "public"."vouchers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_vouchers_referrer" ON "vouchers" USING btree ("referrer_customer_id");