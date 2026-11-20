// POST /api/v1/vouchers/redeem — mục 5.3 SPEC.
// Idempotency key = invoice_id:code. Transaction: SELECT ... FOR UPDATE →
// kiểm tra trạng thái + HSD + rule → ghi redemptions + voucher_events →
// REDEEMED. Route handler chỉ là lớp glue Drizzle; toàn bộ nghiệp vụ nằm
// trong redeemVoucher (đã unit test bằng fake repo, xem redeem-voucher.ts).
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
  eligibilityRuleSets,
  productCatalog,
  redemptions,
  voucherEvents,
  vouchers,
} from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateRequest } from "@/lib/authenticate-request";
import type { BasketItem } from "@/lib/eligibility-rule-engine";
import { redeemVoucher, type RedeemRepo } from "@/lib/redeem-voucher";
import type { VoucherStatus } from "@/lib/voucher-state-machine";

export const bodySchema = z.object({
  code: z.string().min(1),
  invoice_id: z.string().min(1),
  store_id: z.string().min(1),
  channel: z.enum(["pos", "app", "web"]),
  basket: z
    .array(
      z.object({
        sku: z.string().min(1),
        qty: z.number().int().positive(),
        price: z.number().int().nonnegative(),
      }),
    )
    .min(1),
});

const ERROR_STATUS: Record<string, number> = {
  VOUCHER_NOT_FOUND: 404,
  VOUCHER_NOT_RESERVED: 409,
  RESERVATION_EXPIRED: 409,
  VOUCHER_EXPIRED: 409,
  INVALID_TRANSITION: 409,
  ACTOR_NOT_ALLOWED: 403,
};

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const db = getDb();

  const auth = await authenticateRequest(db, req.headers, rawBody, "redeem");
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

  const result = await db.transaction(async (tx) => {
    const skus = [...new Set(body.basket.map((b) => b.sku))];
    const products = skus.length
      ? await tx.select().from(productCatalog).where(inArray(productCatalog.sku, skus))
      : [];
    const productBySku = new Map(products.map((p) => [p.sku, p]));

    const basket: BasketItem[] = body.basket.map((b) => {
      const product = productBySku.get(b.sku);
      return {
        sku: b.sku,
        category: product?.category ?? "UNKNOWN",
        brand: product?.brand ?? null,
        qty: b.qty,
        price: b.price,
      };
    });

    const repo: RedeemRepo = {
      async findVoucherByCodeForUpdate(code) {
        const [row] = await tx.select().from(vouchers).where(eq(vouchers.code, code)).for("update");
        if (!row) return null;
        return {
          id: row.id,
          code: row.code,
          denomination: row.denomination,
          status: row.status as VoucherStatus,
          expiresAt: row.expiresAt,
          reservedUntil: row.reservedUntil,
        };
      },
      async findRedemptionByInvoice(voucherId, invoiceId) {
        const [row] = await tx
          .select()
          .from(redemptions)
          .where(and(eq(redemptions.voucherId, voucherId), eq(redemptions.invoiceId, invoiceId)));
        if (!row) return null;
        return {
          id: row.id,
          voucherId: row.voucherId,
          invoiceId: row.invoiceId,
          storeId: row.storeId,
          channel: row.channel,
          basketTotal: row.basketTotal,
          eligibleTotal: row.eligibleTotal,
          appliedAmount: row.appliedAmount,
        };
      },
      async getActiveRuleSet() {
        const [row] = await tx
          .select()
          .from(eligibilityRuleSets)
          .where(eq(eligibilityRuleSets.active, true))
          .orderBy(desc(eligibilityRuleSets.version))
          .limit(1);
        return {
          excludedCategories: row?.excludedCategories ?? [],
          excludedBrands: row?.excludedBrands ?? [],
        };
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
            basketDetail: input.basketDetail,
          })
          .returning();
        return {
          id: row.id,
          voucherId: row.voucherId,
          invoiceId: row.invoiceId,
          storeId: row.storeId,
          channel: row.channel,
          basketTotal: row.basketTotal,
          eligibleTotal: row.eligibleTotal,
          appliedAmount: row.appliedAmount,
        };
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
      async updateVoucherStatus(voucherId, status) {
        await tx.update(vouchers).set({ status }).where(eq(vouchers.id, voucherId));
      },
    };

    return redeemVoucher(
      repo,
      {
        code: body.code,
        invoiceId: body.invoice_id,
        storeId: body.store_id,
        channel: body.channel,
        basket,
      },
      new Date(),
    );
  });

  if (!result.ok) {
    return apiError(result.error.code, result.error.message, ERROR_STATUS[result.error.code] ?? 400);
  }
  return apiSuccess(result.data);
}
