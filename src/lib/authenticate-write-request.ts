// Xác thực cho các endpoint GHI vốn chỉ dành cho hệ thống (HMAC) nhưng
// admin portal (JWT) cũng cần gọi thủ công để vận hành/test (dispatch,
// issue, các sync/import ERP-CRM). Ngoài SPEC gốc, quyết định 2026-07-15
// khi xây "giao diện điều khiển toàn hệ thống" — cùng lý do với
// authenticate-read-request.ts (trình duyệt không có hmac_secret để ký).
// Ưu tiên JWT nếu có header Authorization: Bearer, ngược lại thử HMAC như cũ.
import type { Database } from "@/db";
import { authenticateAdminRequest } from "./authenticate-admin-request";
import { authenticateRequest, type AuthClient } from "./authenticate-request";

export type WriteAuthResult = { ok: true; client: AuthClient } | { ok: false; status: number; code: string; message: string };

// Khi xác thực bằng JWT, trả về 1 AuthClient "ảo" (rateLimitPerMin cao) để
// các route giữ nguyên logic hiện có (vd rate limit theo client ở /issue)
// mà không cần viết nhánh riêng cho từng nơi gọi authenticateRequest cũ.
export async function authenticateWriteRequest(
  db: Database,
  headers: Headers,
  rawBody: string,
  requiredScope: string,
): Promise<WriteAuthResult> {
  if (headers.get("authorization")?.startsWith("Bearer ")) {
    const result = await authenticateAdminRequest(headers);
    if (!result.ok) return result;
    return {
      ok: true,
      client: {
        id: `admin:${result.user.userId}`,
        name: `admin-portal:${result.user.email}`,
        scopes: [requiredScope],
        rateLimitPerMin: 6000,
      },
    };
  }

  return authenticateRequest(db, headers, rawBody, requiredScope);
}
