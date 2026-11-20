// POST/DELETE /api/v1/blacklist — mục 6.4 SPEC ("blacklist SĐT chống gom
// hàng/mua đi bán lại"), ngoài SPEC gốc (chưa có endpoint quản trị). Chặn
// 1 SĐT khỏi POST /api/v1/issue vĩnh viễn cho tới khi admin gỡ — hành động
// nhạy cảm (ảnh hưởng trực tiếp quyền lợi khách hàng), YÊU CẦU role='admin'.
//
// GET (mới, 2026-08-01): liệt kê danh sách SĐT đang bị chặn — TRƯỚC ĐÂY
// KHÔNG THỂ làm được vì bảng chỉ lưu phone_hash (hash 1 chiều, không liệt
// kê ngược lại được). Từ khi bỏ hash toàn hệ thống (xem CLAUDE.md), bảng
// lưu SĐT thật nên liệt kê được — thay cho việc portal chỉ hiện lịch sử
// thao tác trong phiên (giải pháp tạm trước đây).
import { NextRequest } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, phoneBlacklist } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { normalizePhone } from "@/lib/phone-format";

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") ?? 50) || 50, 200);
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0;

  const rows = await db
    .select()
    .from(phoneBlacklist)
    .orderBy(desc(phoneBlacklist.createdAt))
    .limit(limit)
    .offset(offset);

  return apiSuccess({ entries: rows, count: rows.length, limit, offset });
}

const postSchema = z.object({
  phone: z.string().min(1),
  reason: z.string().min(1),
});

const deleteSchema = z.object({
  phone: z.string().min(1),
});

export async function POST(req: NextRequest) {
  const db = getDb();

  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  let parsedBody: unknown;
  try {
    parsedBody = await req.json();
  } catch {
    return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
  }

  const parsed = postSchema.safeParse(parsedBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.message, 422);
  }
  const body = parsed.data;
  const phone = normalizePhone(body.phone);

  await db
    .insert(phoneBlacklist)
    .values({ phone, reason: body.reason, createdBy: auth.user.email })
    .onConflictDoUpdate({
      target: phoneBlacklist.phone,
      set: { reason: body.reason, createdBy: auth.user.email },
    });

  await db.insert(adminAuditLog).values({
    userId: auth.user.userId,
    action: "blacklist_add",
    target: phone,
    detail: { reason: body.reason },
  });

  return apiSuccess({ blacklisted: true }, 201);
}

export async function DELETE(req: NextRequest) {
  const db = getDb();

  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  let parsedBody: unknown;
  try {
    parsedBody = await req.json();
  } catch {
    return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
  }

  const parsed = deleteSchema.safeParse(parsedBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.message, 422);
  }
  const phone = normalizePhone(parsed.data.phone);

  await db.delete(phoneBlacklist).where(eq(phoneBlacklist.phone, phone));

  await db.insert(adminAuditLog).values({
    userId: auth.user.userId,
    action: "blacklist_remove",
    target: phone,
    detail: null,
  });

  return apiSuccess({ blacklisted: false });
}
