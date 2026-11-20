// GET /api/v1/blacklist/check?phone= — kiểm tra 1 SĐT cụ thể có đang bị
// chặn không, ngoài SPEC gốc (quyết định 2026-07-16). Từ 2026-08-01, danh
// sách blacklist đầy đủ cũng liệt kê được qua GET /api/v1/blacklist (bỏ hash
// toàn hệ thống, xem CLAUDE.md) — endpoint này vẫn giữ vì tiện tra nhanh 1
// SĐT mà không cần tải cả danh sách.
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { phoneBlacklist } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { normalizePhone } from "@/lib/phone-format";

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const phone = req.nextUrl.searchParams.get("phone");
  if (!phone) {
    return apiError("VALIDATION_ERROR", "Thiếu query param 'phone'", 422);
  }

  const [row] = await db.select().from(phoneBlacklist).where(eq(phoneBlacklist.phone, normalizePhone(phone))).limit(1);

  if (!row) {
    return apiSuccess({ blacklisted: false });
  }
  return apiSuccess({ blacklisted: true, reason: row.reason, createdBy: row.createdBy, createdAt: row.createdAt });
}
