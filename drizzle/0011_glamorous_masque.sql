CREATE TABLE "branch_voucher_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL,
	"code_prefix" text NOT NULL,
	"branch_codes" text[] NOT NULL,
	"quantity" integer NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "branch_lot_id" uuid;--> statement-breakpoint
ALTER TABLE "branch_voucher_lots" ADD CONSTRAINT "branch_voucher_lots_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_branch_lots_campaign" ON "branch_voucher_lots" USING btree ("campaign_id");--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_branch_lot_id_branch_voucher_lots_id_fk" FOREIGN KEY ("branch_lot_id") REFERENCES "public"."branch_voucher_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_vouchers_branch_lot" ON "vouchers" USING btree ("branch_lot_id");