// POST /api/v1/reconciliation/redemptions/import — ngoài SPEC gốc (case
// "giới thiệu khách mới" 2026-07-13, liên quan mục 5.5 "Job đối soát đêm 3
// chiều"). Nhận báo cáo voucher đã dùng xuất từ ERP, ghi nhận REDEEMED
// (ACTIVE→REDEEMED, actor system) và tự cấp voucher thưởng cho người giới
// thiệu nếu có. Nghiệp vụ nằm trong reconcileRedemptions (xem
// reconcile-redemptions.ts).
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { redemptions, voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateWriteRequest } from "@/lib/authenticate-write-request";
import { reconcileRedemptions, type ReconcileRepo } from "@/lib/reconcile-redemptions";
import type { VoucherStatus } from "@/lib/voucher-state-machine";

export const bodySchema = z.object({
  entries: z
    .array(
      z.object({
        code: z.string().min(1),
        invoice_id: z.string().min(1),
        store_id: z.string().min(1),
        channel: z.string().min(1),
        basket_total: z.number().int().nonnegative(),
        applied_amount: z.number().int().nonnegative(),
        eligible_total: z.number().int().nonnegative().optional(),
      }),
    )
    .min(1),
});

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const db = getDb();

  const auth = await authenticateWriteRequest(db, req.headers, rawBody, "import");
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

  const results = await db.transaction(async (tx) => {
    const repo: ReconcileRepo = {
      async findVoucherByCodeForUpdate(code) {
        const [row] = await tx.select().from(vouchers).where(eq(vouchers.code, code)).for("update");
        if (!row) return null;
        return {
          id: row.id,
          code: row.code,
          status: row.status as VoucherStatus,
          campaignId: row.campaignId,
          denomination: row.denomination,
          tier: row.tier,
          referrerCustomerId: row.referrerCustomerId,
          rewardVoucherId: row.rewardVoucherId,
        };
      },
      async findRedemptionByInvoice(voucherId, invoiceId) {
        const [row] = await tx
          .select({ id: redemptions.id, voucherId: redemptions.voucherId, invoiceId: redemptions.invoiceId })
          .from(redemptions)
          .where(and(eq(redemptions.voucherId, voucherId), eq(redemptions.invoiceId, invoiceId)));
        return row ?? null;
      },
      async insertRedemption(input) {
        const [row] = await tx
          .insert(redemptions)
          .values({
            voucherId: input.voucherId,
            invoiceId: input.invoiceId,
            storeId: input.storeId,
            channel: input.channel,
            basketTotal: input.basketTotal,
            eligibleTotal: input.eligibleTotal,
            appliedAmount: input.appliedAmount,
          })
          .returning({ id: redemptions.id, voucherId: redemptions.voucherId, invoiceId: redemptions.invoiceId });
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
      async insertRewardVoucher(input) {
        const [row] = await tx
          .insert(vouchers)
          .values({
            code: input.code,
            campaignId: input.campaignId,
            denomination: input.denomination,
            tier: input.tier,
            customerId: input.customerId,
            status: "IMPORTED",
            sentAt: input.sentAt,
            expiresAt: input.expiresAt,
          })
          .returning({ id: vouchers.id, code: vouchers.code });
        return row;
      },
      async markRewardGranted(referredVoucherId, rewardVoucherId) {
        await tx.update(vouchers).set({ rewardVoucherId }).where(eq(vouchers.id, referredVoucherId));
      },
    };

    return reconcileRedemptions(
      repo,
      body.entries.map((e) => ({
        code: e.code,
        invoiceId: e.invoice_id,
        storeId: e.store_id,
        channel: e.channel,
        basketTotal: e.basket_total,
        appliedAmount: e.applied_amount,
        eligibleTotal: e.eligible_total,
      })),
      new Date(),
    );
  });

  return apiSuccess({ results });
}
