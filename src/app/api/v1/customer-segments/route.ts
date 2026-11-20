// GET /api/v1/customer-segments — duyệt danh sách khách hàng CRM đã upload
// qua POST .../import, ngoài SPEC gốc (quyết định 2026-07-16). Trước đây
// form import chỉ 1 chiều — upload xong không có cách nào xem lại đã nạp
// đúng dữ liệu chưa ngoài query DB tay.
//
// Mở rộng 2026-08-01 phần 1 (bỏ hash SĐT toàn hệ thống, xem CLAUDE.md): trả
// kèm `customerPhone` THẬT — bảng này giờ là hồ sơ khách hàng chính cho mục
// đích chăm sóc khách hàng (CSKH), thêm filter `phone` (ilike substring,
// chuẩn hoá) và `customer_name` (ilike) để tra cứu.
// Mở rộng 2026-08-01 phần 2: `customerAddress` → `customerExtra` (jsonb tự
// do, chứa mọi thuộc tính KHÔNG bắt buộc — địa chỉ, ngày sinh, giới tính...).
import { NextRequest } from "next/server";
import { and, desc, eq, ilike } from "drizzle-orm";
import { getDb } from "@/db";
import { customerSegments } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { normalizePhone } from "@/lib/phone-format";

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const tier = req.nextUrl.searchParams.get("tier");
  const rfmSegment = req.nextUrl.searchParams.get("rfm_segment");
  const phone = req.nextUrl.searchParams.get("phone");
  const customerName = req.nextUrl.searchParams.get("customer_name");
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") ?? 50) || 50, 200);
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0;

  const conditions = [];
  if (tier) conditions.push(eq(customerSegments.tier, tier));
  if (rfmSegment) conditions.push(eq(customerSegments.rfmSegment, rfmSegment));
  if (phone) conditions.push(ilike(customerSegments.customerPhone, `%${normalizePhone(phone)}%`));
  if (customerName) conditions.push(ilike(customerSegments.customerName, `%${customerName}%`));

  const rows = await db
    .select({
      customerId: customerSegments.customerId,
      customerName: customerSegments.customerName,
      customerPhone: customerSegments.customerPhone,
      customerExtra: customerSegments.customerExtra,
      tier: customerSegments.tier,
      rfmSegment: customerSegments.rfmSegment,
      syncedAt: customerSegments.syncedAt,
    })
    .from(customerSegments)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(customerSegments.syncedAt))
    .limit(limit)
    .offset(offset);

  return apiSuccess({ customerSegments: rows, count: rows.length, limit, offset });
}
