// Xác thực request từ admin portal (mục 2 SPEC: "JWT + RBAC cho admin
// portal") — KHÁC hẳn authenticate-request.ts (HMAC, dành cho hệ thống
// ERP/POS/game). Header `Authorization: Bearer <jwt>` lấy từ
// POST /api/v1/auth/login.
import type { AdminRole } from "./admin-jwt";
import { verifyAdminToken } from "./admin-jwt";

export interface AdminAuthContext {
  userId: string;
  email: string;
  role: AdminRole;
}

export type AdminAuthResult =
  | { ok: true; user: AdminAuthContext }
  | { ok: false; status: number; code: string; message: string };

// `requiredRole: "admin"` dùng cho hành động chỉ checker (role admin) được
// làm — vd duyệt (approved_by) trong maker-checker. Không truyền thì mọi
// admin_users active (staff lẫn admin) đều qua được.
export async function authenticateAdminRequest(
  headers: Headers,
  requiredRole?: AdminRole,
): Promise<AdminAuthResult> {
  const authHeader = headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "Thiếu header Authorization: Bearer <jwt>" };
  }

  const token = authHeader.slice("Bearer ".length);
  const payload = await verifyAdminToken(token);
  if (!payload) {
    return { ok: false, status: 401, code: "INVALID_TOKEN", message: "Token không hợp lệ hoặc đã hết hạn" };
  }

  if (requiredRole && payload.role !== requiredRole) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: `Hành động này yêu cầu quyền '${requiredRole}'`,
    };
  }

  return { ok: true, user: { userId: payload.userId, email: payload.email, role: payload.role } };
}
