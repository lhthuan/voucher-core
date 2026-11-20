// GET /api/v1/vouchers — danh sách/duyệt voucher toàn hệ thống, ngoài SPEC
// gốc (quyết định 2026-07-16, phần "duyệt/tìm kiếm dữ liệu lớn" của nâng
// cấp admin portal). Trước endpoint này chỉ tra được ĐÚNG 1 mã
// (`GET /vouchers/:code`) hoặc theo 1 khách hàng cụ thể
// (`GET /customers/:id/vouchers`) — không có cách nào duyệt/tìm theo trạng
// thái, campaign, hay khoảng ngày hết hạn trên toàn hệ thống.
//
// Mở rộng 2026-07-31 (phase 1, case "mở rộng phát hành voucher"): thêm
// filter `phone`/`customer_name` — trước đây chỉ tra được ĐÚNG customerId
// qua GET /customers/:id/vouchers, không tra được theo SĐT hay theo tên.
// Mở rộng 2026-08-01: bỏ hash SĐT toàn hệ thống (xem CLAUDE.md) — filter
// `phone` giờ so khớp TRỰC TIẾP (chuẩn hoá 2 vế, ilike substring) trên
// `customer_phone`, còn cho tìm theo 1 phần số (vd 4 số cuối) — trước đây
// so bằng hash chỉ khớp được CHÍNH XÁC toàn bộ số.
//
// Mở rộng 2026-07-31 (phần vouchers list UX): thêm filter `campaign_name`
// (khớp tên HOẶC code campaign, ilike) và trả kèm `campaignName`/
// `campaignCode` per voucher (join campaigns) — trước đây trang
// /portal/vouchers chỉ có campaignId thô, không hiển thị được tên campaign
// mà voucher thuộc về.
//
// Không đọc/thực thi nghiệp vụ gì mới — chỉ SELECT có filter, cùng dual-auth
// JWT/HMAC như mọi endpoint GET khác (`authenticateReadRequest`).
import { NextRequest } from "next/server";
import { and, desc, eq, ilike, lte, or } from "drizzle-orm";
import { getDb } from "@/db";
import { campaigns, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { normalizePhone } from "@/lib/phone-format";

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const status = req.nextUrl.searchParams.get("status");
  const campaignId = req.nextUrl.searchParams.get("campaign_id");
  const campaignName = req.nextUrl.searchParams.get("campaign_name");
  const code = req.nextUrl.searchParams.get("code"); // prefix search
  const expiresBefore = req.nextUrl.searchParams.get("expires_before");
  const phone = req.nextUrl.searchParams.get("phone");
  const customerName = req.nextUrl.searchParams.get("customer_name");
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") ?? 50) || 50, 200);
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0;

  const conditions = [];
  if (status) conditions.push(eq(vouchers.status, status));
  if (campaignId) conditions.push(eq(vouchers.campaignId, campaignId));
  if (code) conditions.push(ilike(vouchers.code, `${code}%`));
  if (expiresBefore) conditions.push(lte(vouchers.expiresAt, new Date(expiresBefore)));
  if (phone) conditions.push(ilike(vouchers.customerPhone, `%${normalizePhone(phone)}%`));
  if (customerName) conditions.push(ilike(vouchers.customerName, `%${customerName}%`));
  if (campaignName) {
    conditions.push(or(ilike(campaigns.name, `%${campaignName}%`), ilike(campaigns.code, `%${campaignName}%`)));
  }

  const rows = await db
    .select({
      id: vouchers.id,
      code: vouchers.code,
      campaignId: vouchers.campaignId,
      campaignName: campaigns.name,
      campaignCode: campaigns.code,
      denomination: vouchers.denomination,
      status: vouchers.status,
      customerId: vouchers.customerId,
      customerName: vouchers.customerName,
      customerPhone: vouchers.customerPhone,
      customerExtra: vouchers.customerExtra,
      tier: vouchers.tier,
      sentAt: vouchers.sentAt,
      expiresAt: vouchers.expiresAt,
      createdAt: vouchers.createdAt,
    })
    .from(vouchers)
    .leftJoin(campaigns, eq(vouchers.campaignId, campaigns.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(vouchers.createdAt))
    .limit(limit)
    .offset(offset);

  return apiSuccess({ vouchers: rows, count: rows.length, limit, offset });
}
