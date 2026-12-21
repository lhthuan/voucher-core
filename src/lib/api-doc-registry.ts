// Registry cho trang tài liệu API tích hợp bên thứ 3 (ngoài SPEC gốc, quyết
// định 2026-07-31, phase 8 — case "mở rộng phát hành voucher"). Nửa tự
// động: bảng field/kiểu/bắt buộc render trực tiếp từ chính zod schema của
// route (qua z.toJSONSchema(), có sẵn từ zod v4) — phần TỰ SINH này không
// bao giờ lệch với schema thật vì đọc thẳng từ nguồn. Phần mô tả nghiệp vụ
// và danh sách mã lỗi vẫn viết tay (zod không suy ra được ý nghĩa nghiệp vụ
// hay khi nào 1 mã lỗi xảy ra).
//
// CHỈ liệt kê endpoint HMAC/dual-auth mà hệ thống NGOÀI (ERP/POS/game) thực
// sự gọi vào — không liệt kê endpoint JWT-only chỉ dành cho admin portal
// (campaigns, prize-tiers, branch-lots, admin-users, api-clients...).
import type { z } from "zod";
import { bodySchema as validateBodySchema } from "@/app/api/v1/vouchers/validate/route";
import { bodySchema as reserveBodySchema } from "@/app/api/v1/vouchers/reserve/route";
import { bodySchema as redeemBodySchema } from "@/app/api/v1/vouchers/redeem/route";
import { bodySchema as reverseBodySchema } from "@/app/api/v1/vouchers/reverse/route";
import { bodySchema as batchesImportBodySchema } from "@/app/api/v1/batches/import/route";
import { bodySchema as issueBodySchema } from "@/app/api/v1/issue/route";
import { bodySchema as branchClaimBodySchema } from "@/app/api/v1/branches/claim/route";
import { bodySchema as branchImportBodySchema } from "@/app/api/v1/branches/import/route";
import { bodySchema as catalogCategoriesSyncBodySchema } from "@/app/api/v1/catalog/categories/sync/route";
import { bodySchema as catalogProductsSyncBodySchema } from "@/app/api/v1/catalog/products/sync/route";
import { bodySchema as customerSegmentsImportBodySchema } from "@/app/api/v1/customer-segments/import/route";
import { bodySchema as deliveryDispatchBodySchema } from "@/app/api/v1/delivery/dispatch/route";
import { bodySchema as reconciliationImportBodySchema } from "@/app/api/v1/reconciliation/redemptions/import/route";

export interface ApiDocErrorCode {
  code: string;
  status: number;
  meaning: string;
}

export interface ApiDocEntry {
  method: "POST";
  path: string;
  group: string;
  authType: "hmac" | "hmac_or_jwt";
  scope: string;
  description: string;
  notes?: string[];
  bodySchema: z.ZodTypeAny;
  errorCodes: ApiDocErrorCode[];
}

const COMMON_AUTH_NOTE =
  "Ký HMAC-SHA256(secret, \"{timestamp}.{rawBody}\"), header x-api-key/x-timestamp/x-signature, cửa sổ chống replay 5 phút.";

export const API_DOC_REGISTRY: ApiDocEntry[] = [
  {
    method: "POST",
    path: "/api/v1/vouchers/validate",
    group: "Voucher — luồng redeem",
    authType: "hmac",
    scope: "redeem",
    description: "Kiểm tra 1 mã có hợp lệ để dùng không (không đổi trạng thái) — trả eligible_total/applied_amount dự kiến để cashier tham khảo trước khi thu tiền.",
    notes: [
      "phoneMatches trong response chỉ mang tính tham khảo — Core KHÔNG tự chặn giao dịch dựa trên đó.",
      "Chỉ tính giảm trừ trên phần giỏ hàng đủ điều kiện (loại trừ Thuốc + nhãn hạn chế theo eligibility_rule_sets đang active).",
    ],
    bodySchema: validateBodySchema,
    errorCodes: [{ code: "VOUCHER_NOT_FOUND", status: 404, meaning: "Mã không tồn tại." }],
  },
  {
    method: "POST",
    path: "/api/v1/vouchers/reserve",
    group: "Voucher — luồng redeem",
    authType: "hmac",
    scope: "redeem",
    description: "Khoá mã 2–5 phút trong lúc thanh toán (ACTIVE→RESERVED) — bắt buộc gọi trước /redeem.",
    bodySchema: reserveBodySchema,
    errorCodes: [
      { code: "VOUCHER_NOT_FOUND", status: 404, meaning: "Mã không tồn tại." },
      { code: "VOUCHER_LOCKED", status: 409, meaning: "Mã đang bị khoá bởi 1 giao dịch khác." },
      { code: "VOUCHER_EXPIRED", status: 409, meaning: "Mã đã hết hạn sử dụng." },
      { code: "INVALID_TRANSITION", status: 409, meaning: "Trạng thái hiện tại không cho phép chuyển sang RESERVED." },
      { code: "ACTOR_NOT_ALLOWED", status: 403, meaning: "Actor gọi vào không được phép thực hiện chuyển trạng thái này." },
    ],
  },
  {
    method: "POST",
    path: "/api/v1/vouchers/redeem",
    group: "Voucher — luồng redeem",
    authType: "hmac",
    scope: "redeem",
    description: "Dùng voucher tại giao dịch (RESERVED→REDEEMED) — idempotent theo (invoice_id, code), bắt buộc voucher đã /reserve trước.",
    notes: ["Gọi lại đúng invoice_id + code nhiều lần luôn an toàn (trả lại đúng kết quả cũ, không trừ tiền/đổi trạng thái lần 2)."],
    bodySchema: redeemBodySchema,
    errorCodes: [
      { code: "VOUCHER_NOT_FOUND", status: 404, meaning: "Mã không tồn tại." },
      { code: "VOUCHER_NOT_RESERVED", status: 409, meaning: "Mã chưa được /reserve — không redeem trực tiếp từ trạng thái khác." },
      { code: "RESERVATION_EXPIRED", status: 409, meaning: "Khoá reserve đã hết hạn (quá 2–5 phút), cần /reserve lại." },
      { code: "VOUCHER_EXPIRED", status: 409, meaning: "Mã đã hết hạn sử dụng." },
      { code: "INVALID_TRANSITION", status: 409, meaning: "Trạng thái hiện tại không cho phép chuyển sang REDEEMED." },
      { code: "ACTOR_NOT_ALLOWED", status: 403, meaning: "Actor gọi vào không được phép thực hiện chuyển trạng thái này." },
    ],
  },
  {
    method: "POST",
    path: "/api/v1/vouchers/reverse",
    group: "Voucher — luồng redeem",
    authType: "hmac",
    scope: "redeem",
    description: "Đảo redemption khi khách đổi trả hàng (REDEEMED→REINSTATED).",
    notes: ["Bước REINSTATED→ACTIVE/EXPIRED tuỳ HSD do job cron hằng đêm tự xử lý, không phải việc của caller."],
    bodySchema: reverseBodySchema,
    errorCodes: [
      { code: "VOUCHER_NOT_FOUND", status: 404, meaning: "Mã không tồn tại." },
      { code: "REDEMPTION_NOT_FOUND", status: 404, meaning: "Không tìm thấy giao dịch redeem khớp invoice_id cho mã này." },
      { code: "INVALID_TRANSITION", status: 409, meaning: "Trạng thái hiện tại không cho phép đảo (không phải REDEEMED)." },
      { code: "ACTOR_NOT_ALLOWED", status: 403, meaning: "Actor gọi vào không được phép thực hiện chuyển trạng thái này." },
    ],
  },
  {
    method: "POST",
    path: "/api/v1/batches/import",
    group: "Nhập liệu",
    authType: "hmac_or_jwt",
    scope: "import",
    description: "Nhập một lô mã voucher từ ERP vào Core; có thể chọn kiểm tra nghiêm ngặt toàn bộ lô.",
    notes: [
      "Nếu voucher import kèm sent_at (ZNS đã gửi trước khi import): Core tự set status=ACTIVE ngay, ghi đủ event trung gian.",
      "Khi strict=true, nếu có mã trùng, sai đầu mã, sai mệnh giá hoặc thiếu customer_id bắt buộc, toàn bộ lô bị từ chối; mã lô đã tồn tại cũng bị từ chối. allow_unclassified=true cho phép mã thuộc campaign chưa khai nhóm hoặc kho chung.",
      "Khi không bật strict, hệ thống giữ hành vi cũ: mã sai hoặc trùng có thể bị bỏ qua; gọi lại mã lô đã tồn tại trả kết quả cũ mà không nhập thêm mã.",
    ],
    bodySchema: batchesImportBodySchema,
    errorCodes: [
      { code: "EMPTY_VOUCHER_LIST", status: 422, meaning: "Mảng vouchers rỗng." },
      { code: "CAMPAIGN_NOT_FOUND", status: 422, meaning: "campaign_code không khớp campaign nào đã tồn tại." },
      { code: "IMPORT_VALIDATION_FAILED", status: 422, meaning: "Lô kiểm tra nghiêm ngặt có dòng sai; không nhập mã nào." },
      { code: "BATCH_ALREADY_EXISTS", status: 409, meaning: "Chế độ nghiêm ngặt không chấp nhận mã lô đã dùng." },
    ],
  },
  {
    method: "POST",
    path: "/api/v1/issue",
    group: "Game / Event",
    authType: "hmac_or_jwt",
    scope: "issue",
    description: "Game/event xin cấp 1 voucher cho 1 SĐT — đồng bộ, kích hoạt ACTIVE ngay, không qua bước gửi ZNS/SMS riêng.",
    notes: [
      "Truyền denomination = rút mã từ pool đã khai qua prize-tiers theo ĐÚNG mệnh giá đó (campaign nhiều mệnh giá).",
      "Campaign distribution_mode='weighted_random': KHÔNG được truyền denomination — Core tự chọn theo tỷ trọng đã cấu hình (bị từ chối nếu vẫn truyền).",
      "max_per_customer=1 (mặc định): 1 SĐT chỉ nhận đúng 1 mã/campaign, gọi lại luôn idempotent bất kể có truyền external_ref hay không.",
      "max_per_customer>1: PHẢI truyền external_ref riêng cho MỖI lượt — thiếu external_ref thì mỗi lần gọi tính là 1 lượt mới (rủi ro trừ trùng lượt nếu mạng lỗi và bên gọi tự retry).",
    ],
    bodySchema: issueBodySchema,
    errorCodes: [
      { code: "CAMPAIGN_NOT_FOUND", status: 404, meaning: "campaign_code không tồn tại." },
      { code: "CAMPAIGN_TYPE_MISMATCH", status: 422, meaning: "Campaign không phải loại game/event." },
      { code: "CAMPAIGN_NOT_APPROVED", status: 409, meaning: "Campaign chưa ở trạng thái approved/running." },
      { code: "CONFIG_MISSING", status: 422, meaning: "Campaign chưa cấu hình default_denomination/default_validity_days cần thiết." },
      { code: "DENOMINATION_NOT_ALLOWED", status: 422, meaning: "Campaign weighted_random nhưng request tự truyền denomination." },
      { code: "BLACKLISTED", status: 403, meaning: "SĐT nằm trong danh sách chặn." },
      { code: "VELOCITY_LIMIT_EXCEEDED", status: 429, meaning: "SĐT vượt giới hạn số lần xin mã/ngày (toàn hệ thống, không riêng 1 campaign)." },
      { code: "MAX_PER_CUSTOMER_REACHED", status: 409, meaning: "SĐT đã đạt giới hạn max_per_customer của campaign này." },
      { code: "QUOTA_EXCEEDED", status: 409, meaning: "Campaign hết quota_total (chỉ áp dụng nhánh tự sinh mã, không áp dụng nhánh pool)." },
      { code: "TIER_SOLD_OUT", status: 409, meaning: "Hết mã đúng mệnh giá được yêu cầu." },
      { code: "ALL_TIERS_SOLD_OUT", status: 409, meaning: "Campaign weighted_random đã hết mã ở MỌI mệnh giá." },
    ],
  },
  {
    method: "POST",
    path: "/api/v1/branches/claim",
    group: "Chi nhánh (Mode 2)",
    authType: "hmac_or_jwt",
    scope: "branch_claim",
    description: "POS/app chi nhánh rút 1 mã còn trống từ lô đã cấp cho chi nhánh đó (branch_pool) — idempotent theo external_ref.",
    notes: [
      "external_ref BẮT BUỘC (khác /issue) — dùng mã hoá đơn/giao dịch của chính lượt bán đó, gọi lại đúng external_ref trả về đúng mã cũ.",
      "customer_id/customer_phone tuỳ chọn trừ khi campaign bật requireCustomerIdAtClaim (mặc định tắt — cho phép rút vô danh cho khách vãng lai).",
    ],
    bodySchema: branchClaimBodySchema,
    errorCodes: [
      { code: "CAMPAIGN_NOT_FOUND", status: 404, meaning: "campaign_code không tồn tại." },
      { code: "CAMPAIGN_MODE_MISMATCH", status: 422, meaning: "Campaign không dùng distribution_mode='branch_pool'." },
      { code: "CONFIG_MISSING", status: 422, meaning: "Campaign chưa cấu hình default_validity_days." },
      { code: "BRANCH_NOT_FOUND", status: 404, meaning: "Mã chi nhánh không tồn tại hoặc đã bị tắt hoạt động." },
      { code: "CUSTOMER_ID_REQUIRED", status: 422, meaning: "Campaign bắt buộc gắn khách mà request thiếu cả customer_id lẫn customer_phone." },
      { code: "NO_LOT_ALLOCATED", status: 409, meaning: "Chi nhánh này chưa từng được cấp lô nào cho campaign." },
      { code: "LOT_SOLD_OUT", status: 409, meaning: "Lô đã cấp cho chi nhánh này đã hết mã." },
    ],
  },
  {
    method: "POST",
    path: "/api/v1/branches/import",
    group: "Dữ liệu nền",
    authType: "hmac_or_jwt",
    scope: "import",
    description: "Đồng bộ (upsert theo code) danh sách chi nhánh — mã, tên, SĐT, địa chỉ, AM quản lý.",
    bodySchema: branchImportBodySchema,
    errorCodes: [],
  },
  {
    method: "POST",
    path: "/api/v1/catalog/categories/sync",
    group: "Dữ liệu nền",
    authType: "hmac_or_jwt",
    scope: "import",
    description: "Đồng bộ (upsert theo code) danh mục ngành hàng từ ERP.",
    bodySchema: catalogCategoriesSyncBodySchema,
    errorCodes: [],
  },
  {
    method: "POST",
    path: "/api/v1/catalog/products/sync",
    group: "Dữ liệu nền",
    authType: "hmac_or_jwt",
    scope: "import",
    description: "Đồng bộ (upsert theo sku) SKU→ngành hàng/nhãn hàng từ ERP, phục vụ rule engine loại trừ.",
    bodySchema: catalogProductsSyncBodySchema,
    errorCodes: [],
  },
  {
    method: "POST",
    path: "/api/v1/customer-segments/import",
    group: "Dữ liệu nền",
    authType: "hmac_or_jwt",
    scope: "import",
    description: "Đồng bộ (upsert theo customer_id) segment khách hàng từ CRM (tier/RFM) — dùng làm điều kiện lọc khi allocate voucher hàng loạt.",
    bodySchema: customerSegmentsImportBodySchema,
    errorCodes: [],
  },
  {
    method: "POST",
    path: "/api/v1/delivery/dispatch",
    group: "Gửi voucher",
    authType: "hmac_or_jwt",
    scope: "redeem",
    description: "Gửi ZNS/SMS cho danh sách voucher (set sent_at + expires_at, tiến trạng thái lên ACTIVE) — campaign phải cấu hình template tương ứng kênh gửi trước.",
    notes: ["Core chỉ lưu SĐT dạng hash — caller PHẢI tự truyền lại SĐT gốc mỗi lần gọi, Core không lưu lại."],
    bodySchema: deliveryDispatchBodySchema,
    errorCodes: [],
  },
  {
    method: "POST",
    path: "/api/v1/reconciliation/redemptions/import",
    group: "Đối soát",
    authType: "hmac_or_jwt",
    scope: "import",
    description: "Nhận báo cáo voucher đã dùng từ ERP (đối soát), ghi nhận REDEEMED và tự cấp voucher thưởng cho người giới thiệu nếu có — idempotent theo (voucher, invoice_id).",
    bodySchema: reconciliationImportBodySchema,
    errorCodes: [],
  },
];

export const AUTH_TYPE_LABEL: Record<ApiDocEntry["authType"], string> = {
  hmac: "Chỉ HMAC (hệ thống ngoài)",
  hmac_or_jwt: "HMAC (hệ thống ngoài) hoặc JWT (admin portal test tay)",
};

export { COMMON_AUTH_NOTE };
