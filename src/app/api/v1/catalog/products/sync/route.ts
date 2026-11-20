// POST /api/v1/catalog/products/sync — ngoài SPEC gốc (quyết định
// 2026-07-14): đồng bộ SKU→category/brand từ ERP vào product_catalog, phục
// vụ rule engine loại trừ (mục 6.1 SPEC). Trước endpoint này, product_catalog
// không có cách nào được nạp dữ liệu thật ngoài seed script dev. Upsert
// theo `sku`.
import { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { productCatalog } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateWriteRequest } from "@/lib/authenticate-write-request";
import { dedupByKey } from "@/lib/catalog-sync";

export const bodySchema = z.object({
  products: z
    .array(
      z.object({
        sku: z.string().min(1),
        category: z.string().min(1),
        brand: z.string().min(1).optional(),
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

  const items = dedupByKey(parsed.data.products, (p) => p.sku);

  await db
    .insert(productCatalog)
    .values(items.map((p) => ({ sku: p.sku, category: p.category, brand: p.brand })))
    .onConflictDoUpdate({
      target: productCatalog.sku,
      set: {
        category: sql`excluded.category`,
        brand: sql`excluded.brand`,
        syncedAt: sql`now()`,
      },
    });

  return apiSuccess({ syncedCount: items.length });
}
