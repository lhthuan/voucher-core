// GET /api/v1/customers/:customerId/vouchers?from=&to= — tra cứu tất cả mã
// đã cấp cho 1 khách hàng, lọc theo khoảng thời gian cấp (created_at, tuỳ
// chọn). Ngoài SPEC gốc — backend cho "trang tra cứu theo khách hàng"
// (case 2026-07-14).
import { NextRequest } from "next/server";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { getDb } from "@/db";
import { campaigns, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ customerId: string }> },
) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const { customerId } = await params;
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  const campaignCode = req.nextUrl.searchParams.get("campaign_code");

  const conditions = [eq(vouchers.customerId, customerId)];
  if (from) conditions.push(gte(vouchers.createdAt, new Date(from)));
  if (to) conditions.push(lte(vouchers.createdAt, new Date(to)));
  if (campaignCode) conditions.push(eq(campaigns.code, campaignCode));

  const rows = await db
    .select({
      code: vouchers.code,
      status: vouchers.status,
      campaignId: vouchers.campaignId,
      campaignCode: campaigns.code,
      denomination: vouchers.denomination,
      tier: vouchers.tier,
      sentAt: vouchers.sentAt,
      expiresAt: vouchers.expiresAt,
      applicableIndustries: vouchers.applicableIndustries,
      createdAt: vouchers.createdAt,
    })
    .from(vouchers)
    .leftJoin(campaigns, eq(vouchers.campaignId, campaigns.id))
    .where(and(...conditions))
    .orderBy(desc(vouchers.createdAt));

  return apiSuccess({ customerId, count: rows.length, vouchers: rows });
}
