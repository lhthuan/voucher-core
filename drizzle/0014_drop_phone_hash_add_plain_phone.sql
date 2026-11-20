-- Bỏ nguyên tắc hash SĐT toàn hệ thống (quyết định 2026-08-01, xem
-- CLAUDE.md) — trước đây mọi bảng chỉ lưu customer_phone_hash (HMAC-SHA256
-- 1 chiều, không phục hồi được SĐT gốc). Từ nay lưu SĐT/địa chỉ THẬT để
-- phục vụ chăm sóc khách hàng (hiển thị/tra cứu/xuất CSV tên+SĐT+địa chỉ).
--
-- Dữ liệu customer_phone_hash CŨ không migrate được sang customer_phone
-- (hash 1 chiều, không đảo ngược) — các cột hash bị DROP thẳng, dữ liệu SĐT
-- của các dòng cũ (nếu có) coi như mất, cần nạp lại từ nguồn (ERP/CRM/game)
-- ở lần import/issue kế tiếp. Đã kiểm tra thật trên Neon trước khi viết
-- migration này: customer_segments/phone_blacklist/consent_log đang RỖNG,
-- chỉ có 9 dòng vouchers có customer_phone_hash (từ /issue) sẽ mất field
-- này — chấp nhận được vì hash vốn dĩ không dùng lại được cho mục đích mới
-- (hiển thị/export) dù không xoá migration này.

ALTER TABLE "customer_segments" DROP COLUMN "customer_phone_hash";--> statement-breakpoint
ALTER TABLE "customer_segments" ADD COLUMN "customer_phone" text NOT NULL DEFAULT '';--> statement-breakpoint
ALTER TABLE "customer_segments" ALTER COLUMN "customer_phone" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "customer_segments" ADD COLUMN "customer_address" text;--> statement-breakpoint

ALTER TABLE "phone_blacklist" DROP CONSTRAINT "phone_blacklist_pkey";--> statement-breakpoint
ALTER TABLE "phone_blacklist" DROP COLUMN "phone_hash";--> statement-breakpoint
ALTER TABLE "phone_blacklist" ADD COLUMN "phone" text PRIMARY KEY NOT NULL;--> statement-breakpoint

ALTER TABLE "vouchers" DROP COLUMN "customer_phone_hash";--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "customer_phone" text;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "customer_address" text;--> statement-breakpoint
CREATE INDEX "idx_vouchers_customer" ON "vouchers" USING btree ("customer_phone");--> statement-breakpoint

ALTER TABLE "consent_log" DROP COLUMN "customer_phone_hash";--> statement-breakpoint
ALTER TABLE "consent_log" ADD COLUMN "customer_phone" text NOT NULL DEFAULT '';--> statement-breakpoint
ALTER TABLE "consent_log" ALTER COLUMN "customer_phone" DROP DEFAULT;
