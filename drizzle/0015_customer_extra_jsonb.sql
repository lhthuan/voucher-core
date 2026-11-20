-- Gộp thuộc tính khách hàng KHÔNG bắt buộc (địa chỉ, ngày sinh, giới
-- tính...) vào 1 field jsonb tự do thay vì cột riêng cho từng thuộc tính
-- (quyết định 2026-08-01 phần 2, theo yêu cầu user). customer_name trở
-- thành BẮT BUỘC ở customer_segments (đã kiểm tra: bảng đang có 1 dòng, đủ
-- name, an toàn để NOT NULL ngay không cần giá trị mặc định tạm).

ALTER TABLE "customer_segments" DROP COLUMN "customer_address";--> statement-breakpoint
ALTER TABLE "customer_segments" ALTER COLUMN "customer_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_segments" ADD COLUMN "customer_extra" jsonb;--> statement-breakpoint

ALTER TABLE "vouchers" DROP COLUMN "customer_address";--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "customer_extra" jsonb;--> statement-breakpoint

ALTER TABLE "campaigns" ADD COLUMN "customer_extra_fields" text[];
