# Đặc tả kỹ thuật — Voucher Core Trung Sơn Pharma

Phiên bản: 0.1 (draft từ phiên thiết kế kiến trúc, 07/2026)
Chủ sở hữu: Khối ECOM/CRM — Trung Sơn Pharma

---

## 1. Bối cảnh & mục tiêu

Trung Sơn Pharma (230+ cửa hàng, ĐBSCL + TP.HCM) cần một hệ thống trung gian quản lý voucher, nằm giữa ERP (nguồn phát hành) và các điểm tiêu thụ (POS, app/web, game & event, kênh gửi tin). Hệ thống chịu trách nhiệm toàn bộ vòng đời voucher từ lúc import đến lúc tổng kết chiến dịch.

Mục tiêu:
- Một nguồn sự thật duy nhất về trạng thái từng mã voucher.
- Cấp phát theo chiến dịch/segment (tích hợp dữ liệu hạng thẻ Member/VIP/VVIP, RFM từ CRM).
- API redeem an toàn cho 230+ POS (idempotent, chống dùng trùng, xử lý mạng chập chờn).
- API cấp phát công khai có kiểm soát cho game/event.
- Báo cáo realtime: redemption rate, chi phí, voucher liability; đối soát với ERP.

Use case thí điểm đầu tiên: chính sách voucher sinh nhật 2 đợt (đầu tháng cho sinh nhật 1–15, giữa tháng cho 16 trở đi), HSD 7 ngày kể từ ngày gửi, hiệu lực từ 20/05/2026 áp dụng từ tháng 06/2026.

## 2. Kiến trúc

| Tầng | Công nghệ | Vai trò |
|---|---|---|
| Frontend + API | Next.js App Router (TypeScript) trên Vercel | Admin portal + REST API cho POS/App/Game |
| Database | Neon Postgres serverless | Nguồn sự thật; Neon branching cho dev/staging |
| ORM | Drizzle | Schema + migration |
| Jobs | Vercel Cron + Upstash QStash | Hết hạn, nhắc HSD, đối soát đêm, gửi tin theo lô |
| Cache/khóa | Upstash Redis | Idempotency key, khóa redeem, rate limit |
| Auth | API key + HMAC (hệ thống); JWT + RBAC (người dùng nội bộ) | Maker–checker |
| Giám sát | Sentry + sổ cái voucher_events | Truy vết mọi thay đổi |

Ràng buộc serverless: không có worker chạy nền — tác vụ dài phải chia batch qua QStash (import lô lớn, gửi hàng chục nghìn ZNS/SMS), nếu không sẽ timeout.

Sơ đồ luồng: ERP → Lớp tích hợp (import, validate, dedup, đối soát) → Voucher Core (vòng đời, rule engine, sổ cái, báo cáo) → POS / App-Web / Game-Event / Kênh gửi (ZNS, SMS, push).

## 3. State machine — vòng đời voucher

| Trạng thái | Ý nghĩa | Ai kích hoạt |
|---|---|---|
| IMPORTED | Nhập từ ERP, chưa thuộc chiến dịch | Job import |
| ALLOCATED | Đã gán vào chiến dịch/segment/khách hàng | Admin / rule engine |
| DELIVERED | Gửi thành công qua ZNS/SMS/App, ghi sent_at | Callback kênh gửi |
| ACTIVE | Trong hạn, sẵn sàng dùng | Tự động |
| RESERVED | POS giữ mã trong lúc thanh toán (khóa 2–5 phút, tự nhả nếu timeout) | API POS |
| REDEEMED | Đã dùng, gắn invoice_id + store_id | API POS |
| REINSTATED | Hoàn lại do đơn đổi trả (theo quy định công ty) | API POS / Admin |
| EXPIRED | Hết hạn theo cron | Cron |
| VOIDED | Thu hồi thủ công, phải qua phê duyệt maker–checker | Admin |

Chuyển trạng thái hợp lệ:
- IMPORTED → ALLOCATED → DELIVERED → ACTIVE → RESERVED → REDEEMED
- RESERVED → ACTIVE (timeout/hủy thanh toán)
- REDEEMED → REINSTATED (đổi trả) → ACTIVE hoặc EXPIRED tùy HSD
- ACTIVE/DELIVERED → EXPIRED (cron); bất kỳ → VOIDED (có phê duyệt)

Điểm mấu chốt: expires_at của voucher sinh nhật = sent_at + 7 ngày → HSD là ĐỘNG theo thời điểm gửi, không cố định theo lô. Đây là logic ERP không quản được và là lý do tồn tại của Core.

Mọi chuyển trạng thái ghi 1 dòng vào voucher_events (append-only): {voucher_id, from_status, to_status, actor_type, actor_id, payload JSONB, created_at}.

## 4. Data model

```sql
-- Chiến dịch: sinh nhật / game / event / CTKM
CREATE TABLE campaigns (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text UNIQUE NOT NULL,
  name          text NOT NULL,
  type          text NOT NULL CHECK (type IN ('birthday','game','event','ctkm')),
  quota_total   integer,                -- tồn kho voucher, hết là hết
  starts_at     timestamptz NOT NULL,
  ends_at       timestamptz NOT NULL,
  rule_set_id   uuid REFERENCES eligibility_rule_sets(id),
  max_per_customer integer DEFAULT 1,
  status        text NOT NULL DEFAULT 'draft',  -- draft/approved/running/closed
  created_by    text, approved_by text,          -- maker-checker
  created_at    timestamptz DEFAULT now()
);

-- Lô voucher import từ ERP
CREATE TABLE voucher_batches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  erp_batch_ref text UNIQUE NOT NULL,
  checksum      text NOT NULL,          -- kiểm tra toàn vẹn file/API import
  total_count   integer NOT NULL,
  imported_count integer DEFAULT 0,
  reconcile_status text DEFAULT 'pending', -- pending/matched/mismatch
  created_at    timestamptz DEFAULT now()
);

-- Voucher: 1 dòng / 1 mã
CREATE TABLE vouchers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code          text UNIQUE NOT NULL,
  batch_id      uuid REFERENCES voucher_batches(id),
  campaign_id   uuid REFERENCES campaigns(id),
  denomination  bigint NOT NULL,        -- VND, số nguyên
  status        text NOT NULL DEFAULT 'IMPORTED',
  customer_phone_hash text,             -- NĐ13: hash, không lưu SĐT thô ở bảng vận hành
  tier          text,                   -- member/vip/vvip tại thời điểm cấp phát
  sent_at       timestamptz,
  expires_at    timestamptz,            -- sinh nhật: sent_at + 7 ngày
  reserved_until timestamptz,
  created_at    timestamptz DEFAULT now()
);
CREATE INDEX idx_vouchers_status ON vouchers(status);
CREATE INDEX idx_vouchers_customer ON vouchers(customer_phone_hash);
CREATE INDEX idx_vouchers_campaign ON vouchers(campaign_id);

-- Sổ cái sự kiện: append-only, KHÔNG update/delete
CREATE TABLE voucher_events (
  id            bigserial PRIMARY KEY,
  voucher_id    uuid NOT NULL REFERENCES vouchers(id),
  from_status   text, to_status text NOT NULL,
  actor_type    text NOT NULL,          -- system/pos/admin/game/cron
  actor_id      text,                   -- store_id, user_id, api_client_id
  idempotency_key text,
  payload       jsonb,
  created_at    timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX idx_events_idem ON voucher_events(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Giao dịch redeem
CREATE TABLE redemptions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  voucher_id    uuid NOT NULL REFERENCES vouchers(id),
  invoice_id    text NOT NULL,
  store_id      text NOT NULL,
  channel       text NOT NULL,          -- pos/app/web
  basket_total  bigint NOT NULL,
  eligible_total bigint NOT NULL,       -- phần giỏ hàng đủ điều kiện (sau loại trừ)
  applied_amount bigint NOT NULL,
  basket_detail jsonb,                  -- [{sku, category, qty, price}]
  reversed_at   timestamptz,            -- đổi trả
  created_at    timestamptz DEFAULT now(),
  UNIQUE (voucher_id, invoice_id)
);

-- Rule loại trừ (có version, một nguồn duy nhất)
CREATE TABLE eligibility_rule_sets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version       integer NOT NULL,
  excluded_categories text[] NOT NULL,  -- vd: {'THUOC'}
  excluded_brands     text[] NOT NULL,  -- {'ECOGREEN','THAI_MINH_MN','A_AU','NHAT_NHAT'}
  notes         text,
  active        boolean DEFAULT true,
  created_at    timestamptz DEFAULT now()
);

-- Master data SKU đồng bộ từ ERP (phục vụ rule engine)
CREATE TABLE product_catalog (
  sku           text PRIMARY KEY,
  category      text NOT NULL,
  brand         text,
  synced_at     timestamptz DEFAULT now()
);

-- Client hệ thống
CREATE TABLE api_clients (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,          -- ERP / POS / GAME_TET_2026
  api_key_hash  text NOT NULL,
  hmac_secret   text NOT NULL,
  scopes        text[] NOT NULL,        -- import/redeem/issue/report
  rate_limit_per_min integer DEFAULT 300,
  active        boolean DEFAULT true
);

-- Consent & audit (NĐ13/2023)
CREATE TABLE consent_log (
  id bigserial PRIMARY KEY,
  customer_phone_hash text NOT NULL,
  channel text NOT NULL, consent boolean NOT NULL,
  source text, created_at timestamptz DEFAULT now()
);
CREATE TABLE admin_audit_log (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL, action text NOT NULL,
  target text, detail jsonb, created_at timestamptz DEFAULT now()
);
```

## 5. API endpoints

Tất cả API hệ thống xác thực bằng API key + chữ ký HMAC (body + timestamp), envelope trả về `{ success, data, error }`.

### 5.1 Import từ ERP
- `POST /api/v1/batches/import` — nhận metadata lô + danh sách mã (hoặc URL file). Validate, dedup theo code, ghi checksum. Lô lớn: chia batch qua QStash.
- `GET /api/v1/batches/:id/reconcile` — trạng thái đối soát lô.

### 5.2 Cấp phát & gửi
- `POST /api/v1/campaigns/:id/allocate` — gán voucher cho danh sách khách (segment từ CRM: hạng thẻ, RFM). Kiểm tra quota + max_per_customer.
- `POST /api/v1/delivery/dispatch` — đẩy lô gửi ZNS → fallback SMS; nhận callback trạng thái gửi, set sent_at và expires_at.
- `POST /api/v1/delivery/callback/:provider` — webhook kênh gửi.

### 5.3 Redeem tại POS / app / web (quan trọng nhất)
- `POST /api/v1/vouchers/validate` — input: code, phone, store_id, basket[]. Trả về: hợp lệ?, eligible_total (sau khi loại trừ Thuốc + danh mục hạn chế), applied_amount dự kiến. KHÔNG đổi trạng thái.
- `POST /api/v1/vouchers/reserve` — khóa mã 2–5 phút trong lúc thanh toán (RESERVED, reserved_until).
- `POST /api/v1/vouchers/redeem` — idempotency key = `{invoice_id}:{code}`. Transaction: `SELECT ... FOR UPDATE` → kiểm tra trạng thái + HSD + rule → ghi redemptions + voucher_events → REDEEMED. Gọi lại cùng key trả về kết quả cũ (an toàn khi POS retry do mạng chập chờn).
- `POST /api/v1/vouchers/reverse` — đổi trả: đảo redemption theo quy định (REINSTATED), ghi reversed_at.

Chính sách degraded mode khi Core không phản hồi (quyết định kinh doanh, hệ thống hỗ trợ cả 2): (a) từ chối áp voucher, hoặc (b) POS cho áp offline và đối soát sau qua queue bù.

### 5.4 Game / Event (API công khai có kiểm soát)
- `POST /api/v1/issue` — game/event xin cấp voucher cho SĐT. Bắt buộc: signed request, rate limit theo client + theo SĐT, kiểm tra quota chiến dịch (hết là hết), velocity limit, blacklist.

### 5.5 Báo cáo
- `GET /api/v1/reports/campaign/:id` — issued/delivered/redeemed/expired, redemption rate, chi phí, phân bố theo cửa hàng/hạng thẻ, theo thời gian thực.
- `GET /api/v1/reports/liability` — tổng giá trị voucher đang lưu hành chưa dùng (kế toán + CEO + đối tác Dongwha quan tâm).
- Job đối soát đêm 3 chiều: Core ↔ ERP ↔ dữ liệu bán POS; báo cáo lệch.

## 6. Quy tắc nghiệp vụ chi tiết

1. **Loại trừ danh mục**: voucher không giảm trừ cho Thuốc và sản phẩm Ecogreen, Thái Minh Miền Nam, Á Âu, Nhất Nhất. Redeem phải nhận basket detail và tính applied_amount chỉ trên eligible_total. Rule có version — một nguồn duy nhất, tránh mâu thuẫn tài liệu như chương trình membership 2026 hiện tại.
2. **Sinh nhật 2 đợt**: đợt 1 gửi đầu tháng (SN 1–15), đợt 2 gửi giữa tháng (SN 16+); HSD 7 ngày từ sent_at.
3. **Đổi trả**: đơn dùng voucher phát sinh đổi trả → reverse-redemption; voucher REINSTATED nếu còn trong HSD gốc, tham chiếu quy định hiện hành (tương tự logic Care Point: đơn đổi trả không tính là lần sử dụng).
4. **Chống gian lận**: 1 mã/khách/chiến dịch (mặc định); velocity limit theo SĐT/ngày; blacklist SĐT; cảnh báo redeem đột biến theo cửa hàng (nghi lạm dụng nội bộ); captcha/signed request cho API game.
5. **NĐ13/2023**: consent log khi gửi tin; hash SĐT trong bảng vận hành và che trong log; RBAC + admin_audit_log cho mọi truy cập/xuất dữ liệu khách.
6. **Maker–checker**: phát hành lô lớn, VOID hàng loạt, sửa rule — người tạo khác người duyệt.
7. **Cron**: expire hằng ngày; nhắc voucher sắp hết hạn (T-2 ngày) qua ZNS — tăng redemption rate, đồng bộ tinh thần win-back.
8. **Tiền tệ & thời gian**: VND số nguyên; DB lưu UTC, hiển thị Asia/Ho_Chi_Minh.

## 7. Lộ trình

| Phase | Phạm vi | Kết quả |
|---|---|---|
| 1 (2–3 tuần) | Schema Neon + import ERP + state machine + validate/reserve/redeem/reverse idempotent + test | Chạy thí điểm voucher sinh nhật 2 đợt |
| 2 | Admin portal, rule engine loại trừ + sync product_catalog, tích hợp ZNS/SMS + callback | Vận hành chiến dịch end-to-end |
| 3 | API game/event + quota + anti-abuse | Mở cho sự kiện |
| 4 | Dashboard realtime, đối soát tự động, báo cáo liability, tổng kết chiến dịch | Đóng vòng quản trị |

## 8. Câu hỏi kinh doanh cần chốt (trước/trong Phase 1)
- Degraded mode ở POS khi mất kết nối: từ chối hay áp offline + đối soát sau?
- Quy tắc REINSTATED khi đổi trả một phần đơn hàng?
- Voucher có được dùng chung với Care Point / CTKM khác trên cùng hóa đơn không?
- Nguồn segment: Core gọi CRM realtime hay nhận file danh sách đã chốt?
- Định dạng chuẩn import từ ERP: API hay file (csv/xlsx), tần suất?
