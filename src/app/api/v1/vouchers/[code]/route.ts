// GET /api/v1/vouchers/:code — tra cứu 1 mã: thuộc tính đầy đủ + lịch sử
// chuyển trạng thái (voucher_events). Ngoài SPEC gốc — backend cho "trang
// tra cứu theo mã" (case 2026-07-14). Từ 2026-08-01 trả kèm
// customerPhone THẬT (bỏ hash toàn hệ thống, xem CLAUDE.md) để phục vụ chăm
// sóc khách hàng. `customerExtra` (jsonb tự do) thay cho customerAddress cũ
// — mọi thuộc tính KHÔNG bắt buộc (địa chỉ, ngày sinh, giới tính...).
import { NextRequest } from "next/server";
import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const { code } = await params;
  const [voucher] = await db.select().from(vouchers).where(eq(vouchers.code, code)).limit(1);
  if (!voucher) return apiError("VOUCHER_NOT_FOUND", `Không tìm thấy voucher ${code}`, 404);

  const events = await db
    .select({
      fromStatus: voucherEvents.fromStatus,
      toStatus: voucherEvents.toStatus,
      actorType: voucherEvents.actorType,
      actorId: voucherEvents.actorId,
      createdAt: voucherEvents.createdAt,
    })
    .from(voucherEvents)
    .where(eq(voucherEvents.voucherId, voucher.id))
    .orderBy(asc(voucherEvents.createdAt));

  return apiSuccess({
    id: voucher.id,
    code: voucher.code,
    batchId: voucher.batchId,
    campaignId: voucher.campaignId,
    denomination: voucher.denomination,
    status: voucher.status,
    customerId: voucher.customerId,
    customerName: voucher.customerName,
    customerPhone: voucher.customerPhone,
    customerExtra: voucher.customerExtra,
    tier: voucher.tier,
    sentAt: voucher.sentAt,
    expiresAt: voucher.expiresAt,
    reservedUntil: voucher.reservedUntil,
    minBasketValue: voucher.minBasketValue,
    allowedStoreIds: voucher.allowedStoreIds,
    applicableIndustries: voucher.applicableIndustries,
    createdAt: voucher.createdAt,
    events,
  });
}
