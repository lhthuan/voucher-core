CREATE TABLE "admin_audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "api_clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"api_key_hash" text NOT NULL,
	"hmac_secret" text NOT NULL,
	"scopes" text[] NOT NULL,
	"rate_limit_per_min" integer DEFAULT 300,
	"active" boolean DEFAULT true
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"quota_total" integer,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"rule_set_id" uuid,
	"max_per_customer" integer DEFAULT 1,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" text,
	"approved_by" text,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "campaigns_code_unique" UNIQUE("code"),
	CONSTRAINT "campaigns_type_check" CHECK ("campaigns"."type" IN ('birthday','game','event','ctkm'))
);
--> statement-breakpoint
CREATE TABLE "consent_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"customer_phone_hash" text NOT NULL,
	"channel" text NOT NULL,
	"consent" boolean NOT NULL,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "eligibility_rule_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version" integer NOT NULL,
	"excluded_categories" text[] NOT NULL,
	"excluded_brands" text[] NOT NULL,
	"notes" text,
	"active" boolean DEFAULT true,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "product_catalog" (
	"sku" text PRIMARY KEY NOT NULL,
	"category" text NOT NULL,
	"brand" text,
	"synced_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"voucher_id" uuid NOT NULL,
	"invoice_id" text NOT NULL,
	"store_id" text NOT NULL,
	"channel" text NOT NULL,
	"basket_total" bigint NOT NULL,
	"eligible_total" bigint NOT NULL,
	"applied_amount" bigint NOT NULL,
	"basket_detail" jsonb,
	"reversed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "voucher_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"erp_batch_ref" text NOT NULL,
	"checksum" text NOT NULL,
	"total_count" integer NOT NULL,
	"imported_count" integer DEFAULT 0,
	"reconcile_status" text DEFAULT 'pending',
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "voucher_batches_erp_batch_ref_unique" UNIQUE("erp_batch_ref")
);
--> statement-breakpoint
CREATE TABLE "voucher_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"voucher_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"idempotency_key" text,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "vouchers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"batch_id" uuid,
	"campaign_id" uuid,
	"denomination" bigint NOT NULL,
	"status" text DEFAULT 'IMPORTED' NOT NULL,
	"customer_phone_hash" text,
	"tier" text,
	"sent_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"reserved_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "vouchers_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_rule_set_id_eligibility_rule_sets_id_fk" FOREIGN KEY ("rule_set_id") REFERENCES "public"."eligibility_rule_sets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "redemptions" ADD CONSTRAINT "redemptions_voucher_id_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."vouchers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_events" ADD CONSTRAINT "voucher_events_voucher_id_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."vouchers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_batch_id_voucher_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."voucher_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "redemptions_voucher_invoice_key" ON "redemptions" USING btree ("voucher_id","invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_events_idem" ON "voucher_events" USING btree ("idempotency_key") WHERE "voucher_events"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_vouchers_status" ON "vouchers" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_vouchers_customer" ON "vouchers" USING btree ("customer_phone_hash");--> statement-breakpoint
CREATE INDEX "idx_vouchers_campaign" ON "vouchers" USING btree ("campaign_id");