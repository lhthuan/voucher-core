// POST /api/v1/branches/claim — POS/app của chi nhánh gọi vào "rút" 1 mã
// còn trống từ lô đã cấp cho chi nhánh đó (Mode 2, ngoài SPEC gốc, quyết
// định 2026-07-31, phase 5). Dual JWT/HMAC — HMAC dùng scope RIÊNG
// `branch_claim` (không dùng chung `issue`/`redeem`) vì đây là hành động
// khác 2 cái đó về bản chất, theo nguyên tắc least-privilege: 1 tích hợp
// POS chỉ cần đúng quyền rút mã theo chi nhánh, không tự động có quyền
// issue game/event hay redeem tại quầy.
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { branches, branchVoucherLots, campaigns, voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateWriteRequest } from "@/lib/authenticate-write-request";
import { claimBranchVoucher, type ClaimBranchVoucherRepo } from "@/lib/claim-branch-voucher";
import { modeConfigSchema } from "@/lib/campaign-mode-config";
import { normalizePhone } from "@/lib/phone-format";

export const bodySchema = z.object({
  campaign_code: z.string().min(1),
  branch_code: z.string().min(1),
  external_ref: z.string().min(1),
  customer_id: z.string().min(1).optional(),
  customer_phone: z.string().min(1).optional(),
});

const ERROR_STATUS: Record<string, number> = {
  CAMPAIGN_NOT_FOUND: 404,
  CAMPAIGN_MODE_MISMATCH: 422,
  CONFIG_MISSING: 422,
  BRANCH_NOT_FOUND: 404,
  CUSTOMER_ID_REQUIRED: 422,
  NO_LOT_ALLOCATED: 409,
  LOT_SOLD_OUT: 409,
};

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const db = getDb();

  const auth = await authenticateWriteRequest(db, req.headers, rawBody, "branch_claim");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawBody || "{}");
  } catch {
    return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
  }

  const parsed = bodySchema.safeParse(parsedBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.message, 422);
  }
  const body = parsed.data;
  const customerPhone = body.customer_phone ? normalizePhone(body.customer_phone) : undefined;

  const result = await db.transaction(async (tx) => {
    const repo: ClaimBranchVoucherRepo = {
      async getCampaignByCode(code) {
        const [row] = await tx.select().from(campaigns).where(eq(campaigns.code, code)).limit(1);
        if (!row) return null;
        const configParsed = modeConfigSchema.safeParse(row.modeConfig);
        const requireCustomerIdAtClaim =
          configParsed.success && configParsed.data.mode === "branch_pool" ? configParsed.data.requireCustomerIdAtClaim : false;
        return {
          id: row.id,
          code: row.code,
          distributionMode: row.distributionMode,
          requireCustomerIdAtClaim,
          defaultValidityDays: row.defaultValidityDays,
        };
      },
      async branchExists(branchCode) {
        const [row] = await tx
          .select({ code: branches.code })
          .from(branches)
          .where(and(eq(branches.code, branchCode), eq(branches.active, true)))
          .limit(1);
        return !!row;
      },
      async findExistingClaim(idempotencyKey) {
        const [row] = await tx
          .select({ code: vouchers.code, denomination: vouchers.denomination, expiresAt: vouchers.expiresAt })
          .from(voucherEvents)
          .innerJoin(vouchers, eq(voucherEvents.voucherId, vouchers.id))
          .where(eq(voucherEvents.idempotencyKey, idempotencyKey))
          .limit(1);
        return row ?? null;
      },
      async hasAnyLotForBranch(campaignId, branchCode) {
        const [row] = await tx
          .select({ id: branchVoucherLots.id })
          .from(branchVoucherLots)
          .where(and(eq(branchVoucherLots.campaignId, campaignId), sql`${branchVoucherLots.branchCodes} @> ARRAY[${branchCode}]::text[]`))
          .limit(1);
        return !!row;
      },
      async claimPoolVoucher(campaignId, branchCode) {
        // FOR UPDATE SKIP LOCKED trên toàn bộ lô khớp branchCode (1 chi
        // nhánh có thể nằm trong nhiều lô khác nhau) — 2 request cùng lúc tự
        // rơi vào 2 dòng khác nhau, chống rút trùng mã.
        const [row] = await tx
          .select({ id: vouchers.id, code: vouchers.code, denomination: vouchers.denomination })
          .from(vouchers)
          .innerJoin(branchVoucherLots, eq(vouchers.branchLotId, branchVoucherLots.id))
          .where(
            and(
              eq(branchVoucherLots.campaignId, campaignId),
              sql`${branchVoucherLots.branchCodes} @> ARRAY[${branchCode}]::text[]`,
              eq(vouchers.status, "IMPORTED"),
              sql`${vouchers.customerId} IS NULL`,
              sql`${vouchers.customerPhone} IS NULL`,
            ),
          )
          .limit(1)
          .for("update", { skipLocked: true });
        return row ?? null;
      },
      async assignClaimedVoucher(voucherId, input) {
        await tx
          .update(vouchers)
          .set({
            customerId: input.customerId ?? undefined,
            customerPhone: input.customerPhone ?? undefined,
            sentAt: input.sentAt,
            expiresAt: input.expiresAt,
          })
          .where(eq(vouchers.id, voucherId));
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
          idempotencyKey: input.idempotencyKey,
          payload: input.payload,
        });
      },
    };

    return claimBranchVoucher(
      repo,
      {
        campaignCode: body.campaign_code,
        branchCode: body.branch_code,
        externalRef: body.external_ref,
        customerId: body.customer_id,
        customerPhone,
      },
      new Date(),
    );
  });

  if (!result.ok) {
    return apiError(result.error.code, result.error.message, ERROR_STATUS[result.error.code] ?? 400);
  }
  return apiSuccess(result.data, result.data.alreadyClaimed ? 200 : 201);
}
