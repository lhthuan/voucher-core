// GET /api/v1/batches — lịch sử các lô import từ ERP, ngoài SPEC gốc
// (quyết định 2026-07-16). Trước endpoint này chỉ thấy được kết quả 1 lô
// NGAY LÚC import (`POST /batches/import` trả về), không có cách nào xem
// lại lịch sử các lô đã import trước đó hay trạng thái đối soát của chúng.
import { NextRequest } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { voucherBatches } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const reconcileStatus = req.nextUrl.searchParams.get("reconcile_status");
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") ?? 50) || 50, 200);
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0;

  const rows = await db
    .select()
    .from(voucherBatches)
    .where(reconcileStatus ? eq(voucherBatches.reconcileStatus, reconcileStatus) : undefined)
    .orderBy(desc(voucherBatches.createdAt))
    .limit(limit)
    .offset(offset);

  return apiSuccess({ batches: rows, count: rows.length, limit, offset });
}
