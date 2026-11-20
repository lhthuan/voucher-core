// PATCH /api/v1/campaigns/:id/prize-tiers/:tierId — sửa tỷ trọng quay số
// (odds_weight) của 1 mệnh giá đã khai báo, sau khi phát hiện cấu hình ban
// đầu sai (ngoài SPEC gốc, quyết định 2026-08-02 — case thật: khai 73% cho
// mệnh giá chỉ có 10 mã trong pool, cần sửa lại cho khớp thực tế). Không cho
// sửa code_prefix/denomination/quantity — đã có mã sinh ra mang giá trị này,
// đổi sẽ làm lệch giữa tier và voucher thật. `odds_weight` KHÔNG ảnh hưởng gì
// tới mã đã sinh/đã trúng — chỉ đổi xác suất cho các lượt quay TỪ THỜI ĐIỂM
// PATCH trở đi (xem pickWeightedTier() ở weighted-tier-selection.ts).
// JWT admin, bắt buộc role='admin' — cùng mức nhạy cảm với POST tạo tier.
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, campaignPrizeTiers, campaigns } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";

const bodySchema = z.object({
  odds_weight: z.number().int().positive(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; tierId: string }> }) {
  const db = getDb();

  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  let parsedBody: unknown;
  try {
    parsedBody = await req.json();
  } catch {
    return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
  }

  const parsed = bodySchema.safeParse(parsedBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.message, 422);
  }

  const { id, tierId } = await params;

  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!campaign) return apiError("CAMPAIGN_NOT_FOUND", `Không tìm thấy campaign ${id}`, 404);

  if (campaign.distributionMode !== "weighted_random") {
    return apiError(
      "ODDS_WEIGHT_NOT_ALLOWED",
      `Campaign đang distribution_mode='${campaign.distributionMode}' — odds_weight chỉ dùng được khi ='weighted_random'`,
      422,
    );
  }

  const [tier] = await db
    .select()
    .from(campaignPrizeTiers)
    .where(and(eq(campaignPrizeTiers.id, tierId), eq(campaignPrizeTiers.campaignId, id)))
    .limit(1);
  if (!tier) return apiError("TIER_NOT_FOUND", `Không tìm thấy mệnh giá ${tierId} trong campaign này`, 404);

  const oldWeight = tier.oddsWeight;

  const [updated] = await db
    .update(campaignPrizeTiers)
    .set({ oddsWeight: parsed.data.odds_weight })
    .where(eq(campaignPrizeTiers.id, tierId))
    .returning();

  await db.insert(adminAuditLog).values({
    userId: auth.user.userId,
    action: "update_prize_tier_odds_weight",
    target: `prize_tier:${tier.codePrefix}`,
    detail: { campaignId: id, tierId, codePrefix: tier.codePrefix, from: oldWeight, to: parsed.data.odds_weight },
  });

  return apiSuccess(updated);
}
