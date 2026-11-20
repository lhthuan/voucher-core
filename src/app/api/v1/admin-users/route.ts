// GET/POST /api/v1/admin-users — quản lý tài khoản nhân viên admin portal —
// ngoài SPEC gốc (quyết định 2026-07-16, cùng đợt với api-clients). Trước
// endpoint này, `admin_users` CHỈ tạo được qua `scripts/seed.ts` — chặn
// production thật vì end-user không thể tự thêm nhân viên mới mà không cần
// dev can thiệp. KHÔNG có API tự đăng ký công khai (giữ nguyên quyết định ở
// phần 5) — endpoint này VẪN đòi JWT role='admin', không mở public.
//
// GET KHÔNG bao giờ trả `passwordHash`. POST sinh mật khẩu tạm ngẫu nhiên
// nếu không truyền, trả về ĐÚNG 1 LẦN trong response tạo (chưa có provider
// email để gửi — end-user tự thông báo cho nhân viên mới qua kênh nội bộ).
import { NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, adminUsers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";
import { hashPassword } from "@/lib/password-hash";

function generateTempPassword(): string {
  return randomBytes(9).toString("base64url");
}

const bodySchema = z.object({
  email: z.string().email(),
  name: z.string().min(1),
  role: z.enum(["staff", "admin"]),
  password: z.string().min(8).optional(),
});

export async function GET(req: NextRequest) {
  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const db = getDb();
  const rows = await db
    .select({
      id: adminUsers.id,
      email: adminUsers.email,
      name: adminUsers.name,
      role: adminUsers.role,
      active: adminUsers.active,
      createdAt: adminUsers.createdAt,
    })
    .from(adminUsers)
    .orderBy(desc(adminUsers.createdAt));

  return apiSuccess({ adminUsers: rows });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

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

  const db = getDb();
  const [existing] = await db.select({ id: adminUsers.id }).from(adminUsers).where(eq(adminUsers.email, body.email)).limit(1);
  if (existing) {
    return apiError("EMAIL_ALREADY_EXISTS", `Email ${body.email} đã có tài khoản`, 409);
  }

  const tempPassword = body.password ?? generateTempPassword();
  const [created] = await db
    .insert(adminUsers)
    .values({
      email: body.email,
      name: body.name,
      role: body.role,
      passwordHash: await hashPassword(tempPassword),
      active: true,
    })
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
    action: "create_admin_user",
    target: created.id,
    detail: { email: body.email, role: body.role },
  });

  return apiSuccess({ ...created, tempPassword }, 201);
}
