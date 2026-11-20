// POST /api/v1/campaigns/:id/allocate — mục 5.2 SPEC: "gán voucher cho
// danh sách khách (segment từ CRM: hạng thẻ, RFM). Kiểm tra quota +
// max_per_customer." Route handler chỉ là lớp glue Drizzle; nghiệp vụ nằm
// trong allocateCampaign (xem allocate-campaign.ts).
// JWT admin portal, YÊU CẦU role='admin' — tạo voucher hàng loạt có giá
// trị tiền thật, cùng mức nhạy cảm với void/eligibility-rule-sets.
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { campaigns, customerSegments, voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";
import { allocateCampaign, type AllocateRepo } from "@/lib/allocate-campaign";

const bodySchema = z
  .object({
    tier: z.array(z.string().min(1)).optional(),
    rfm_segment: z.array(z.string().min(1)).optional(),
  })
  .refine((b) => (b.tier && b.tier.length > 0) || (b.rfm_segment && b.rfm_segment.length > 0), {
    message: "Phải truyền ít nhất 1 trong 2: tier hoặc rfm_segment",
  });

const ERROR_STATUS: Record<string, number> = {
  CAMPAIGN_NOT_FOUND: 404,
  CAMPAIGN_NOT_APPROVED: 409,
  DEFAULT_DENOMINATION_NOT_CONFIGURED: 422,
  SEGMENT_FILTER_REQUIRED: 422,
};

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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
  const body = parsed.data;

  const { id } = await params;

  const result = await db.transaction(async (tx) => {
    // Khoá dòng campaign — chống 2 lần gọi /allocate đồng thời cho CÙNG
    // campaign làm vượt quota_total (race trên bộ đếm allocatedSoFar).
    const [campaignRow] = await tx.select().from(campaigns).where(eq(campaigns.id, id)).for("update");

    const repo: AllocateRepo = {
      async getCampaign() {
        if (!campaignRow) return null;
        return {
          id: campaignRow.id,
          code: campaignRow.code,
          status: campaignRow.status,
          quotaTotal: campaignRow.quotaTotal,
          maxPerCustomer: campaignRow.maxPerCustomer ?? 1,
          defaultDenomination: campaignRow.defaultDenomination,
        };
      },
      async findMatchingCustomers(filter) {
        const conditions = [];
        if (filter.tier && filter.tier.length > 0) conditions.push(inArray(customerSegments.tier, filter.tier));
        if (filter.rfmSegment && filter.rfmSegment.length > 0) {
          conditions.push(inArray(customerSegments.rfmSegment, filter.rfmSegment));
        }
        const rows = await tx
          .select()
          .from(customerSegments)
          .where(conditions.length ? and(...conditions) : undefined);
        return rows.map((r) => ({
          customerId: r.customerId,
          customerPhone: r.customerPhone,
          customerName: r.customerName,
          tier: r.tier,
        }));
      },
      async countAllocatedForCampaign(campaignId) {
        const rows = await tx.select({ id: vouchers.id }).from(vouchers).where(eq(vouchers.campaignId, campaignId));
        return rows.length;
      },
      async countAllocatedForCustomer(campaignId, customerId) {
        const rows = await tx
          .select({ id: vouchers.id })
          .from(vouchers)
          .where(and(eq(vouchers.campaignId, campaignId), eq(vouchers.customerId, customerId)));
        return rows.length;
      },
      async insertVoucher(input) {
        const [row] = await tx
          .insert(vouchers)
          .values({
            code: input.code,
            campaignId: input.campaignId,
            denomination: input.denomination,
            customerId: input.customerId,
            customerName: input.customerName,
            customerPhone: input.customerPhone,
            tier: input.tier,
            status: "IMPORTED",
          })
          .returning({ id: vouchers.id, code: vouchers.code });
        return row;
      },
      async updateVoucherStatus(voucherId, status) {
        await tx.update(vouchers).set({ status }).where(eq(vouchers.id, voucherId));
      },
      async insertVoucherEvent(input) {
        await tx.insert(voucherEvents).values({
          voucherId: input.voucherId,
          fromStatus: input.fromStatus,
          toStatus: input.toStatus,
          actorType: input.actorType,
          actorId: input.actorId,
          payload: input.payload,
        });
      },
    };

    return allocateCampaign(repo, {
      campaignId: id,
      segmentFilter: { tier: body.tier, rfmSegment: body.rfm_segment },
      actorId: auth.user.email,
    });
  });

  if (!result.ok) {
    return apiError(result.error.code, result.error.message, ERROR_STATUS[result.error.code] ?? 400);
  }
  return apiSuccess(result.data);
}
