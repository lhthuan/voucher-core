# Báo Cáo Phân Tích Lỗ Hổng Thiết Kế & Điểm Yếu Kiến Trúc — Voucher Core

- **Hệ thống:** Voucher Core — Trung Sơn Pharma
- **Môi trường triển khai:** Next.js (App Router) trên Vercel Serverless + Neon Postgres
- **Thời gian đánh giá:** 30/09/2026
- **Tài liệu tham chiếu:** `docs/VOUCHER_CORE_SPEC.md`, `CLAUDE.md`

---

## 1. Tổng quan Đánh Giá

Hệ thống **Voucher Core** đã hoàn thiện tốt các nghiệp vụ cơ bản:
- State machine 9 trạng thái quản lý vòng đời chặt chẽ.
- Cơ chế Idempotency chống trừ trùng lặp tại quầy POS (`invoice_id:code`).
- Khóa bi quan `SELECT ... FOR UPDATE` trong transaction chống race condition.
- Xác thực 2 lớp: HMAC-SHA256 (M2M) và JWT (Admin Portal).

Tuy nhiên, do hệ thống đang trong giai đoạn chuyển tiếp từ Phase 1 (mock/in-memory) sang production trên hạ tầng **Vercel Serverless**, tồn tại **6 lỗ hổng thiết kế & rủi ro kiến trúc** cần được xử lý trước khi vận hành quy mô lớn.

---

## 2. Chi Tiết Các Lỗ Hổng & Điểm Yếu

### 🔴 Lỗi 1: In-Memory KV Store / Rate Limiting trên môi trường Serverless

- **Vị trí code:**
  - [`src/lib/kv-store.ts:L75`](file:///d:/Code/voucher-core/src/lib/kv-store.ts#L75)
  - [`src/lib/rate-limiter.ts:L16-L23`](file:///d:/Code/voucher-core/src/lib/rate-limiter.ts#L16-L23)
  - [`src/app/api/v1/issue/route.ts:L70`](file:///d:/Code/voucher-core/src/app/api/v1/issue/route.ts#L70)
  - [`src/lib/reserve-voucher.ts:L84`](file:///d:/Code/voucher-core/src/lib/reserve-voucher.ts#L84)
- **Mức độ rủi ro:** 🔴 **Nghiêm trọng (High)**
- **Hiện trạng:**
  - `KVStore` hiện đang khởi tạo singleton `InMemoryKVStore` lưu dữ liệu trong RAM của tiến trình Node.js (`new Map<string, Entry>()`).
  - Khi chạy trên Vercel, các request được phân phối ngẫu nhiên tới các Lambda container (Serverless Functions) độc lập, không chia sẻ bộ nhớ RAM với nhau.
- **Tác động:**
  1. **Bypass Rate Limit & Velocity Limit:** Kẻ gian gửi hàng trăm request đồng thời, mỗi request rơi vào một container khác nhau, bộ đếm in-memory bị chia nhỏ khiến việc kiểm soát tần suất (`rate_limit_per_min`, giới hạn lượt chơi/ngày) hoàn toàn bị vô hiệu hóa.
  2. **Vô hiệu hóa khóa nhanh (Fail-fast Lock):** Lệnh `kv.set(lockKey, ..., { nx: true })` không khóa được giữa các instance.
- **Giải pháp khắc phục:**
  - Tích hợp **Upstash Redis** (`@upstash/redis` hoặc `@upstash/ratelimit`) qua REST API (tối ưu cho Serverless) thay thế cho `InMemoryKVStore`.

---

### 🔴 Lỗi 2: Nguy cơ Timeout trên Vercel Serverless khi xử lý Batch & Cron

- **Vị trí code:**
  - [`src/app/api/v1/delivery/dispatch/route.ts:L86-L150`](file:///d:/Code/voucher-core/src/app/api/v1/delivery/dispatch/route.ts#L86-L150)
  - [`src/app/api/v1/cron/daily/route.ts:L30-L83`](file:///d:/Code/voucher-core/src/app/api/v1/cron/daily/route.ts#L30-L83)
  - [`src/lib/dispatch-voucher.ts:L88-L150`](file:///d:/Code/voucher-core/src/lib/dispatch-voucher.ts#L88-L150)
- **Mức độ rủi ro:** 🔴 **Nghiêm trọng (High)**
- **Hiện trạng:**
  - **Gửi tin ZNS/SMS hàng loạt:** Vòng lặp `for (const r of recipients)` thực hiện gọi API Zalo ZNS qua mạng tuần tự từng số điện thoại trong cùng một HTTP request đồng bộ.
  - **Cron quét hết hạn hằng ngày:** Gom toàn bộ voucher quá hạn vào một transaction Postgres duy nhất và cập nhật tuần tự.
- **Tác động:**
  - Serverless Function trên Vercel bị giới hạn thời gian thực thi (10s đối với gói Hobby, 60s–300s đối với gói Pro).
  - Khi gửi một đợt sinh nhật (hàng nghìn khách hàng) hoặc quét hết hạn cuối ngày, API sẽ bị **504 Gateway Timeout**. Request bị ngắt giữa chừng khiến dữ liệu rơi vào trạng thái dở dang (nửa đã gửi tin, nửa chưa chuyển trạng thái).
- **Giải pháp khắc phục:**
  - Sử dụng **Upstash QStash** hoặc **Message Queue** để chia nhỏ lô (chunking 50–100 recipients/message) và xử lý bất đồng bộ (Asynchronous Worker).

---

### 🟡 Lỗi 3: Lỗ hổng Replay Attack trong cửa sổ 5 phút của xác thực HMAC

- **Vị trí code:**
  - [`src/lib/hmac-auth.ts:L34-L42`](file:///d:/Code/voucher-core/src/lib/hmac-auth.ts#L34-L42)
  - [`src/lib/authenticate-request.ts`](file:///d:/Code/voucher-core/src/lib/authenticate-request.ts)
- **Mức độ rủi ro:** 🟡 **Trung bình (Medium)**
- **Hiện trạng:**
  - Xác thực HMAC hiện chỉ kiểm tra tính hợp lệ của timestamp trong khoảng dung sai 5 phút: `|now - ts| <= 5 * 60 * 1000`.
  - Hệ thống **chưa lưu trữ Nonce / Chữ ký đã dùng** để chống phát lại request.
- **Tác động:**
  - Mặc dù luồng `/redeem` đã có `(invoice_id, code)` bảo vệ, các endpoint phát hành mã như `/api/v1/issue` (trong trường hợp chiến dịch cho phép `max_per_customer > 1` và bên gọi không truyền `external_ref`) có thể bị kẻ xấu bắt gói tin và gửi lại nhiều lần trong vòng 5 phút để chiếm đoạt thêm voucher.
- **Giải pháp khắc phục:**
  - Thêm cơ chế kiểm tra Nonce / Signature: Lưu `signature` vào Redis với TTL = 300s. Nếu chữ ký đã tồn tại trong Redis, từ chối ngay với mã lỗi `409 REPLAY_DETECTED`.

---

### 🟡 Lỗi 4: Thiếu cơ chế Thu hồi Token JWT Quản trị (Token Revocation)

- **Vị trí code:**
  - [`src/lib/admin-jwt.ts:L17`](file:///d:/Code/voucher-core/src/lib/admin-jwt.ts#L17)
  - [`src/lib/authenticate-admin-request.ts:L24-L38`](file:///d:/Code/voucher-core/src/lib/authenticate-admin-request.ts#L24-L38)
- **Mức độ rủi ro:** 🟡 **Trung bình (Medium)**
- **Hiện trạng:**
  - Token JWT của Admin Portal có thời hạn 8 tiếng (`EXPIRY = "8h"`).
  - Quá trình xác thực JWT hoàn toàn là stateless (chỉ verify chữ ký mật mã, không truy vấn lại trạng thái user trong DB).
- **Tác động:**
  - Khi một nhân viên nghỉ việc hoặc bị Admin khóa tài khoản (`active = false`), hoặc khi nhân viên đổi mật khẩu, token JWT đã cấp trước đó **vẫn có toàn quyền truy cập hệ thống** cho tới khi hết hạn 8 tiếng.
- **Giải pháp khắc phục:**
  - Kiểm tra trạng thái `active` của `admin_users` trong database đối với các hành động nhạy cảm (phê duyệt chiến dịch, thu hồi voucher, quản lý API client) hoặc thêm cơ chế `token_version`.

---

### 🟡 Lỗi 5: Rủi ro Tuân thủ Dữ liệu cá nhân (Nghị định 13/2023/NĐ-CP)

- **Vị trí code:**
  - [`src/db/schema.ts:L297`](file:///d:/Code/voucher-core/src/db/schema.ts#L297) (`customerPhone`)
  - [`src/db/schema.ts:L398-L407`](file:///d:/Code/voucher-core/src/db/schema.ts#L398-L407) (`consent_log`)
- **Mức độ rủi ro:** 🟡 **Trung bình (Medium)**
- **Hiện trạng:**
  - Theo cập nhật ngày 01/08/2026, hệ thống đã chuyển từ lưu hash sang lưu **SĐT THẬT dạng Plaintext** trong bảng `vouchers` và `customer_segments`.
  - Bảng `consent_log` (ghi nhận sự đồng ý nhận tin/xử lý dữ liệu) đã khai báo trong schema nhưng chưa được kích hoạt ở bất kỳ API endpoint nào.
- **Tác động:**
  - Nguy cơ lộ lọt thông tin khách hàng nếu cơ sở dữ liệu bị rò rỉ.
  - Chưa đáp ứng đầy đủ yêu cầu truy vết sự đồng thuận của khách hàng theo quy định bảo vệ dữ liệu cá nhân (NĐ 13/2023).
- **Giải pháp khắc phục:**
  - Mã hóa dữ liệu SĐT ở tầng ứng dụng (Application-Level Encryption) trước khi lưu vào DB.
  - Kích hoạt ghi log vào `consent_log` khi thu thập thông tin qua Minigame/Event hoặc import từ CRM.

---

### 🟢 Lỗi 6: Điểm nghẽn Hiệu năng Truy vấn Master Data khi Redeem dồn dập

- **Vị trí code:**
  - [`src/app/api/v1/vouchers/redeem/route.ts:L70-L126`](file:///d:/Code/voucher-core/src/app/api/v1/vouchers/redeem/route.ts#L70-L126)
  - [`src/app/api/v1/vouchers/validate/route.ts`](file:///d:/Code/voucher-core/src/app/api/v1/vouchers/validate/route.ts)
- **Mức độ rủi ro:** 🟢 **Thấp (Low / Performance Optimization)**
- **Hiện trạng:**
  - Mỗi lần quẹt mã tại POS (validate/redeem), hệ thống mở transaction và query bảng `product_catalog` (theo danh sách SKU trong giỏ hàng) và `eligibility_rule_sets` trực tiếp từ Postgres.
- **Tác động:**
  - Khi 230+ nhà thuốc cùng lúc thanh toán vào giờ cao điểm, hàng trăm request đồng thời sẽ tạo áp lực truy vấn lặp lại cùng một tập SKU và Rule Set lên Postgres, làm tăng connection count và độ trễ phản hồi tại quầy thu ngân.
- **Giải pháp khắc phục:**
  - Cache bảng `eligibility_rule_sets` đang active và danh mục SKU vào Redis hoặc in-memory LRU cache ngắn hạn (1–5 phút), tự động xóa cache khi có sự kiện đồng bộ master data mới.

---

## 3. Ma Trận Đánh Giá Mức Độ Rủi Ro & Kế Hoạch Xử Lý

| STT | Vấn đề | Mức độ | Khả năng xảy ra | Mức độ ảnh hưởng | Giải pháp đề xuất |
| :---: | :--- | :---: | :---: | :---: | :--- |
| **1** | In-Memory KV/Rate Limit trên Serverless | 🔴 Cao | Rất cao | Nghiêm trọng | Thay bằng Upstash Redis |
| **2** | Timeout khi gửi ZNS & Cron hàng loạt | 🔴 Cao | Rất cao | Nghiêm trọng | Tích hợp Upstash QStash / Queue |
| **3** | Replay Attack trong 5 phút HMAC | 🟡 TB | Trung bình | Đáng kể | Thêm Nonce / Signature Cache |
| **4** | JWT Admin không thu hồi được | 🟡 TB | Thấp | Đáng kể | Kiểm tra `active` trong DB / Token Version |
| **5** | Bảo vệ SĐT & Ghi nhận Consent (NĐ13) | 🟡 TB | Trung bình | Pháp lý / Bảo mật | Mã hóa SĐT & kích hoạt `consent_log` |
| **6** | Lặp truy vấn Rule Set & Master Data | 🟢 Thấp | Cao | Hiệu năng / Tải DB | Thêm tầng Cache cho Rule Set & Catalog |

---

## 4. Lộ Trình Khắc Phục Khuyến Nghị (Action Plan)

### Giai đoạn 1: Khắc phục hạ tầng Serverless (Ưu tiên cao nhất)
1. Cài đặt package `@upstash/redis` và triển khai `UpstashKVStore` thay thế `InMemoryKVStore`.
2. Chuyển logic gửi tin `/delivery/dispatch` và xử lý cron sang cơ chế queue/chunking với Upstash QStash.

### Giai đoạn 2: Củng cố Bảo mật & Tuân thủ (Ưu tiên trung bình)
1. Thêm cache chữ ký HMAC vào Redis với TTL 5 phút để chặn Replay Attack.
2. Bổ sung kiểm tra trạng thái tài khoản `admin_users.active` khi xác thực JWT.
3. Kích hoạt ghi log vào `consent_log` trong luồng cấp phát voucher.

### Giai đoạn 3: Tối ưu Hiệu năng & Scale (Ưu tiên hoàn thiện)
1. Caching cho Rule Engine và Catalog.
2. Kiểm thử tải (Load test) mô phỏng 230+ POS đồng thời gọi `/api/v1/vouchers/redeem`.
