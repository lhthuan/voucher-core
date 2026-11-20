// Ký/verify JWT cho admin portal (mục 2 SPEC: "JWT + RBAC cho admin
// portal", ngoài SPEC gốc — chưa định nghĩa chi tiết, quyết định
// 2026-07-14). Dùng thư viện `jose` (không tự cài đặt JWT tay — dễ mắc lỗi
// bảo mật tinh vi như algorithm confusion, khác với HMAC ký request hệ
// thống vốn cố tình đơn giản/tự tài liệu hoá).
import { SignJWT, jwtVerify } from "jose";

export type AdminRole = "staff" | "admin";

export interface AdminTokenPayload {
  userId: string;
  email: string;
  role: AdminRole;
}

const ALG = "HS256";
const EXPIRY = "8h"; // phiên đăng nhập 1 ca làm việc

function getSecretKey(): Uint8Array {
  const secret = process.env.ADMIN_JWT_SECRET;
  if (!secret) {
    throw new Error("ADMIN_JWT_SECRET chưa được cấu hình (xem .env.example)");
  }
  return new TextEncoder().encode(secret);
}

export async function signAdminToken(payload: AdminTokenPayload): Promise<string> {
  return new SignJWT({ email: payload.email, role: payload.role })
    .setProtectedHeader({ alg: ALG })
    .setSubject(payload.userId)
    .setIssuedAt()
    .setExpirationTime(EXPIRY)
    .sign(getSecretKey());
}

function isAdminRole(value: unknown): value is AdminRole {
  return value === "staff" || value === "admin";
}

// Trả null (không ném lỗi) nếu token không hợp lệ/hết hạn/sai định dạng —
// caller (authenticate-admin-request.ts) tự map sang lỗi 401.
export async function verifyAdminToken(token: string): Promise<AdminTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey(), { algorithms: [ALG] });
    if (typeof payload.sub !== "string" || typeof payload.email !== "string" || !isAdminRole(payload.role)) {
      return null;
    }
    return { userId: payload.sub, email: payload.email, role: payload.role };
  } catch {
    return null;
  }
}
