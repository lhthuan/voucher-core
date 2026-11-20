// GET /api/v1/reports/campaign/:id — mục 5.5 SPEC. Redemption rate, revenue,
// AOV, phân bố theo chi nhánh/ngành hàng/ngày/nhóm KH. Logic tổng hợp nằm
// trong buildCampaignReport (module thuần, test bằng dữ liệu giả — xem
// campaign-report.ts), route chỉ fetch dữ liệu thô rồi gọi vào đó.
import { NextRequest } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { campaigns, redemptions, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { buildCampaignReport, type BasketDetailLine } from "@/lib/campaign-report";
import type { VoucherStatus } from "@/lib/voucher-state-machine";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const { id } = await params;
  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!campaign) return apiError("CAMPAIGN_NOT_FOUND", `Không tìm thấy campaign ${id}`, 404);

  const voucherRows = await db
    .select({ id: vouchers.id, status: vouchers.status, tier: vouchers.tier })
    .from(vouchers)
    .where(eq(vouchers.campaignId, id));

  const tierByVoucherId = new Map(voucherRows.map((v) => [v.id, v.tier]));
  const voucherIds = voucherRows.map((v) => v.id);

  const redemptionRows = voucherIds.length
    ? await db
        .select({
          voucherId: redemptions.voucherId,
          storeId: redemptions.storeId,
          basketTotal: redemptions.basketTotal,
          appliedAmount: redemptions.appliedAmount,
          createdAt: redemptions.createdAt,
          basketDetail: redemptions.basketDetail,
        })
        .from(redemptions)
        .where(inArray(redemptions.voucherId, voucherIds))
    : [];

  const report = buildCampaignReport(
    voucherRows.map((v) => ({ status: v.status as VoucherStatus, tier: v.tier })),
    redemptionRows.map((r) => ({
      storeId: r.storeId,
      basketTotal: r.basketTotal,
      appliedAmount: r.appliedAmount,
      createdAt: r.createdAt ?? new Date(),
      tier: tierByVoucherId.get(r.voucherId) ?? null,
      basketDetail: (r.basketDetail as BasketDetailLine[] | null) ?? null,
    })),
  );

  return apiSuccess({ campaign, report });
}
