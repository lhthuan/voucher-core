// GET /api/v1/catalog/categories — duyệt danh mục ngành hàng đã đồng bộ từ
// ERP (qua POST .../sync), ngoài SPEC gốc (quyết định 2026-07-16). Trước đây
// chỉ đồng bộ 1 chiều, không xem lại được đã có gì trong bảng.
import { NextRequest } from "next/server";
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { productCategories } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") ?? 100) || 100, 500);
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0;

  const rows = await db
    .select()
    .from(productCategories)
    .orderBy(desc(productCategories.syncedAt))
    .limit(limit)
    .offset(offset);

  return apiSuccess({ categories: rows, count: rows.length, limit, offset });
}
