// GET /api/v1/redemptions — danh sách giao dịch đã dùng voucher, ngoài SPEC
// gốc (quyết định 2026-07-16). Trước đây chỉ thấy được gián tiếp qua lịch
// sử `voucher_events` của TỪNG mã hoặc qua báo cáo tổng hợp 1 campaign —
// không có màn hình duyệt/tìm giao dịch redemption trực tiếp theo chi
// nhánh/kênh/khoảng ngày. Join sang `vouchers` để trả kèm mã voucher (người
// dùng portal cần mã, không cần UUID nội bộ).
import { NextRequest } from "next/server";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { redemptions, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const storeId = req.nextUrl.searchParams.get("store_id");
  const channel = req.nextUrl.searchParams.get("channel");
  const campaignId = req.nextUrl.searchParams.get("campaign_id");
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") ?? 50) || 50, 200);
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0;

  const conditions = [];
  if (campaignId && !z.string().uuid().safeParse(campaignId).success) {
    return apiError("VALIDATION_ERROR", "Mã định danh campaign không hợp lệ", 422);
  }
  if (campaignId) conditions.push(eq(vouchers.campaignId, campaignId));
  if (storeId) conditions.push(eq(redemptions.storeId, storeId));
  if (channel) conditions.push(eq(redemptions.channel, channel));
  if (from) conditions.push(gte(redemptions.createdAt, new Date(from)));
  if (to) conditions.push(lte(redemptions.createdAt, new Date(to)));

  const rows = await db
    .select({
      id: redemptions.id,
      voucherCode: vouchers.code,
      invoiceId: redemptions.invoiceId,
      storeId: redemptions.storeId,
      channel: redemptions.channel,
      basketTotal: redemptions.basketTotal,
      eligibleTotal: redemptions.eligibleTotal,
      appliedAmount: redemptions.appliedAmount,
      reversedAt: redemptions.reversedAt,
      createdAt: redemptions.createdAt,
    })
    .from(redemptions)
    .leftJoin(vouchers, eq(redemptions.voucherId, vouchers.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(redemptions.createdAt))
    .limit(limit)
    .offset(offset);

  return apiSuccess({ redemptions: rows, count: rows.length, limit, offset });
}
