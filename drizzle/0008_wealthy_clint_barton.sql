ALTER TABLE "campaigns" ADD COLUMN "distribution_mode" text DEFAULT 'direct' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "mode_config" jsonb DEFAULT '{"mode":"direct"}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_distribution_mode_check" CHECK ("campaigns"."distribution_mode" IN ('direct','branch_pool','weighted_random'));--> statement-breakpoint
-- Backfill 1 lần (quyết định 2026-07-31): campaign nào đã có dòng trong
-- campaign_prize_tiers (case Lucky Spin, phần 15 — tạo TRƯỚC KHI khái niệm
-- distribution_mode tồn tại) thì đánh dấu đúng là weighted_random, không để
-- mặc định 'direct' sai lệch với thực tế đã cấu hình.
UPDATE "campaigns" SET "distribution_mode" = 'weighted_random', "mode_config" = '{"mode":"weighted_random"}'::jsonb
WHERE "id" IN (SELECT DISTINCT "campaign_id" FROM "campaign_prize_tiers");