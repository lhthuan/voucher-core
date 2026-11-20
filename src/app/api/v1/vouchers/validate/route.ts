// POST /api/v1/vouchers/validate — mục 5.3 SPEC: input code, phone, store_id,
// basket[]; trả về hợp lệ?, eligible_total, applied_amount dự kiến. KHÔNG
// đổi trạng thái → chỉ đọc, không cần transaction/FOR UPDATE.
import { NextRequest } from "next/server";
import { z } from "zod";
import { desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { eligibilityRuleSets, productCatalog, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateRequest } from "@/lib/authenticate-request";
import type { BasketItem } from "@/lib/eligibility-rule-engine";
import { normalizePhone } from "@/lib/phone-format";
import { validateVoucher, type ValidateRepo } from "@/lib/validate-voucher";
import type { VoucherStatus } from "@/lib/voucher-state-machine";

export const bodySchema = z.object({
  code: z.string().min(1),
  phone: z.string().min(1).optional(),
  store_id: z.string().min(1),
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

  const skus = [...new Set(body.basket.map((b) => b.sku))];
  const products = skus.length
    ? await db.select().from(productCatalog).where(inArray(productCatalog.sku, skus))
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

  const repo: ValidateRepo = {
    async findVoucherByCode(code) {
      const [row] = await db.select().from(vouchers).where(eq(vouchers.code, code)).limit(1);
      if (!row) return null;
      return {
        id: row.id,
        code: row.code,
        denomination: row.denomination,
        status: row.status as VoucherStatus,
        customerPhone: row.customerPhone,
        expiresAt: row.expiresAt,
      };
    },
    async getActiveRuleSet() {
      const [row] = await db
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
  };

  const phone = body.phone ? normalizePhone(body.phone) : null;

  const result = await validateVoucher(
    repo,
    { code: body.code, phone, storeId: body.store_id, basket },
    new Date(),
  );

  if (!result.ok) {
    return apiError(result.error.code, result.error.message, 404);
  }
  return apiSuccess(result.data);
}
