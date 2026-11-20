# Bắt đầu với Claude Code trong VS Code

## Bước 1 — Tạo thư mục dự án và đặt file
```
mkdir voucher-core
```
Chép 2 file này vào đúng vị trí:
- `CLAUDE.md`  → đặt ở gốc thư mục `voucher-core/`
- `docs/VOUCHER_CORE_SPEC.md` → đặt trong `voucher-core/docs/`

Claude Code TỰ ĐỘNG đọc `CLAUDE.md` mỗi phiên làm việc — đây chính là "bộ nhớ dự án" thay cho đoạn chat trên web.

## Bước 2 — Mở trong VS Code và khởi động Claude
- Mở thư mục `voucher-core` trong VS Code (File → Open Folder).
- Mở panel Claude Code (icon Claude ở sidebar, hoặc mở terminal tích hợp và gõ `claude`).
- Đăng nhập nếu được yêu cầu.

Tài liệu chính thức nếu cần cài đặt/cấu hình thêm: https://docs.claude.com/en/docs/claude-code/overview

## Bước 3 — Dán prompt khởi động (Phase 1)

Dán nguyên đoạn dưới đây vào Claude Code:

---

Đọc CLAUDE.md và docs/VOUCHER_CORE_SPEC.md trước khi làm bất cứ điều gì.

Khởi tạo Phase 1 của dự án Voucher Core:

1. Scaffold dự án Next.js (App Router, TypeScript) với Drizzle ORM kết nối Neon Postgres. Đọc connection string từ biến môi trường DATABASE_URL (tạo file .env.example, không hardcode).
2. Viết schema Drizzle đầy đủ theo mục 4 của SPEC (campaigns, voucher_batches, vouchers, voucher_events, redemptions, eligibility_rule_sets, product_catalog, api_clients, consent_log, admin_audit_log) + migration đầu tiên.
3. Cài đặt state machine vòng đời voucher theo mục 3 của SPEC dưới dạng module thuần (pure function) có kiểm tra chuyển trạng thái hợp lệ, kèm unit test đầy đủ.
4. Cài đặt 4 endpoint: POST /api/v1/vouchers/validate, /reserve, /redeem, /reverse theo mục 5.3 — redeem phải idempotent (key = invoice_id:code) và dùng SELECT ... FOR UPDATE trong transaction. Tạm thời mock phần Redis bằng interface để cắm Upstash sau.
5. Cài đặt rule engine loại trừ danh mục (mục 6.1): hàm nhận basket[] trả về eligible_total, có test với giỏ hàng chứa Thuốc và nhãn hạn chế.
6. Viết endpoint POST /api/v1/batches/import ở mức cơ bản (nhận JSON danh sách mã, validate, dedup, ghi batch + checksum).

Làm tuần tự từng bước, chạy test sau mỗi bước, và hỏi tôi trước khi đưa ra quyết định thiết kế không có trong SPEC.

---

## Bước 4 — Chuẩn bị hạ tầng (song song)
- Tạo project trên https://neon.tech → lấy DATABASE_URL, tạo branch `dev`.
- Tạo project trên Vercel, liên kết repo Git, thêm biến môi trường.
- (Phase sau) Tạo Upstash Redis + QStash.

## Mẹo làm việc với Claude Code
- Mỗi khi chốt thêm quyết định nghiệp vụ (ví dụ quy tắc đổi trả), yêu cầu Claude cập nhật luôn vào CLAUDE.md — bộ nhớ dự án luôn mới.
- Mục 8 của SPEC là danh sách câu hỏi kinh doanh cần chốt — trả lời dần và ghi vào SPEC.
- Làm việc theo nhánh Git nhỏ, yêu cầu Claude viết test trước phần redeem vì đó là logic rủi ro nhất.
