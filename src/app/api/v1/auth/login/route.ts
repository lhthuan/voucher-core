// POST /api/v1/auth/login — đăng nhập admin portal (ngoài SPEC gốc, mục 2:
// "JWT + RBAC cho admin portal", quyết định 2026-07-14). KHÔNG dùng HMAC
// (đây là điểm vào cho người dùng thật qua trình duyệt, không phải hệ
// thống ký request) — nhận email/password, trả JWT nếu đúng.
// Không có API tự đăng ký công khai — tài khoản chỉ tạo qua seed script/DB
// trực tiếp, tránh leo thang đặc quyền không kiểm soát.
import { NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, adminUsers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { verifyPassword } from "@/lib/password-hash";
import { signAdminToken, type AdminRole } from "@/lib/admin-jwt";

const bodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: NextRequest) {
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
  const { email, password } = parsed.data;
  const db = getDb();

  const [user] = await db.select().from(adminUsers).where(eq(adminUsers.email, email)).limit(1);

  // Cùng 1 thông báo lỗi cho "không tồn tại" và "sai mật khẩu" — tránh lộ
  // thông tin tài khoản nào tồn tại (user enumeration).
  const invalidCredentials = () => apiError("INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng", 401);

  if (!user || !user.active) return invalidCredentials();

  const passwordOk = await verifyPassword(password, user.passwordHash);
  if (!passwordOk) return invalidCredentials();

  const role = user.role as AdminRole;
  const token = await signAdminToken({ userId: user.id, email: user.email, role });

  await db.insert(adminAuditLog).values({
    userId: user.id,
    action: "login",
    target: null,
    detail: { email: user.email },
  });

  return apiSuccess({
    token,
    user: { id: user.id, email: user.email, name: user.name, role: user.role },
  });
}
