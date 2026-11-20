// PATCH /api/v1/admin-users/:id — sửa role/bật-tắt/đặt lại mật khẩu 1 nhân
// viên đã có. Chặn tự khoá chính mình (`active:false` cho user đang gọi) —
// tránh khoá hết quyền admin cuối cùng trong hệ thống qua chính JWT của họ.
// JWT admin portal, bắt buộc role='admin'.
import { NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, adminUsers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";
import { hashPassword } from "@/lib/password-hash";

function generateTempPassword(): string {
  return randomBytes(9).toString("base64url");
}

const bodySchema = z.object({
  role: z.enum(["staff", "admin"]).optional(),
  active: z.boolean().optional(),
  reset_password: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const { id } = await params;

  let parsedBody: unknown;
  try {
    parsedBody = await req.json();
  } catch {
    return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
  }

  const parsed = bodySchema.safeParse(parsedBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.message, 422);
  }
  const body = parsed.data;

  if (id === auth.user.userId && body.active === false) {
    return apiError("CANNOT_DEACTIVATE_SELF", "Không thể tự khoá chính tài khoản đang đăng nhập", 422);
  }

  const db = getDb();
  const [existing] = await db.select().from(adminUsers).where(eq(adminUsers.id, id)).limit(1);
  if (!existing) {
    return apiError("NOT_FOUND", "Không tìm thấy tài khoản này", 404);
  }

  const tempPassword = body.reset_password ? generateTempPassword() : null;

  const [updated] = await db
    .update(adminUsers)
    .set({
      role: body.role ?? undefined,
      active: body.active ?? undefined,
      passwordHash: tempPassword ? await hashPassword(tempPassword) : undefined,
    })
    .where(eq(adminUsers.id, id))
    .returning({
      id: adminUsers.id,
      email: adminUsers.email,
      name: adminUsers.name,
      role: adminUsers.role,
      active: adminUsers.active,
      createdAt: adminUsers.createdAt,
    });

  await db.insert(adminAuditLog).values({
    userId: auth.user.userId,
    action: "update_admin_user",
    target: id,
    detail: { role: body.role, active: body.active, reset_password: !!body.reset_password },
  });

  return apiSuccess(tempPassword ? { ...updated, tempPassword } : updated);
}
