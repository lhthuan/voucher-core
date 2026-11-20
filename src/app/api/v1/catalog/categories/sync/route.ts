// POST /api/v1/catalog/categories/sync — ngoài SPEC gốc (quyết định
// 2026-07-14): đồng bộ danh mục ngành hàng từ ERP vào product_categories,
// dùng làm tên hiển thị cho product_catalog.category và
// vouchers.applicable_industries. Upsert theo `code`.
import { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { productCategories } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateWriteRequest } from "@/lib/authenticate-write-request";
import { dedupByKey } from "@/lib/catalog-sync";

export const bodySchema = z.object({
  categories: z
    .array(
      z.object({
        code: z.string().min(1),
        name: z.string().min(1),
        active: z.boolean().optional(),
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

  const items = dedupByKey(parsed.data.categories, (c) => c.code);

  await db
    .insert(productCategories)
    .values(items.map((c) => ({ code: c.code, name: c.name, active: c.active ?? true })))
    .onConflictDoUpdate({
      target: productCategories.code,
      set: {
        name: sql`excluded.name`,
        active: sql`excluded.active`,
        syncedAt: sql`now()`,
      },
    });

  return apiSuccess({ syncedCount: items.length });
}
