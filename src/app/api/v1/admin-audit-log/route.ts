// GET /api/v1/admin-audit-log — nhật ký hành động quản trị (mục 6.5 SPEC
// "audit log truy cập"), ngoài SPEC gốc việc PHƠI BÀY nó ra UI (quyết định
// 2026-07-16). Bảng `admin_audit_log` đã được ghi từ nhiều tháng nay (login,
// void voucher, tạo rule set, tạo api client/admin user...) nhưng chưa từng
// có màn hình xem lại — chỉ tra được qua SQL tay. JWT admin portal, bắt
// buộc role='admin' (nhật ký nhạy cảm hơn dữ liệu báo cáo thường).
//
// `admin_audit_log.user_id` KHÔNG có FK tới `admin_users` (có thể ghi nhận
// actor khác, xem schema.ts) — dùng leftJoin best-effort để kèm email khi
// khớp được, không bắt buộc khớp.
import { NextRequest } from "next/server";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, adminUsers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";

export async function GET(req: NextRequest) {
  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const action = req.nextUrl.searchParams.get("action");
  const userId = req.nextUrl.searchParams.get("user_id");
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") ?? 50) || 50, 200);
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0;

  const conditions = [];
  if (action) conditions.push(eq(adminAuditLog.action, action));
  if (userId) conditions.push(eq(adminAuditLog.userId, userId));
  if (from) conditions.push(gte(adminAuditLog.createdAt, new Date(from)));
  if (to) conditions.push(lte(adminAuditLog.createdAt, new Date(to)));

  const db = getDb();
  const rows = await db
    .select({
      id: adminAuditLog.id,
      userId: adminAuditLog.userId,
      userEmail: adminUsers.email,
      action: adminAuditLog.action,
      target: adminAuditLog.target,
      detail: adminAuditLog.detail,
      createdAt: adminAuditLog.createdAt,
    })
    .from(adminAuditLog)
    // admin_audit_log.user_id là text, admin_users.id là uuid — Postgres không
    // tự ép kiểu giữa 2 loại này (lỗi "operator does not exist: text = uuid").
    // Cast vế uuid → text (luôn an toàn) thay vì text → uuid (có thể lỗi nếu
    // user_id là actor không phải admin_users, xem comment đầu file).
    .leftJoin(adminUsers, eq(adminAuditLog.userId, sql`${adminUsers.id}::text`))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(adminAuditLog.createdAt))
    .limit(limit)
    .offset(offset);

  return apiSuccess({ auditLog: rows, count: rows.length, limit, offset });
}
