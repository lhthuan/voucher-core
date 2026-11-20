// Xác thực cho các endpoint CHỈ ĐỌC (GET) được dùng chung bởi cả hệ thống
// báo cáo (HMAC scope `report`) LẪN admin portal (JWT — trình duyệt không
// thể tạo chữ ký HMAC vì không có hmac_secret). Ngoài SPEC gốc, quyết định
// 2026-07-15 khi thấy UI thật sự cần gọi các endpoint này.
// Ưu tiên JWT nếu có header Authorization: Bearer, ngược lại thử HMAC.
import type { Database } from "@/db";
import { authenticateAdminRequest } from "./authenticate-admin-request";
import { authenticateRequest } from "./authenticate-request";

export type ReadAuthResult = { ok: true } | { ok: false; status: number; code: string; message: string };

export async function authenticateReadRequest(db: Database, headers: Headers): Promise<ReadAuthResult> {
  if (headers.get("authorization")?.startsWith("Bearer ")) {
    const result = await authenticateAdminRequest(headers);
    return result.ok ? { ok: true } : result;
  }

  const result = await authenticateRequest(db, headers, "", "report");
  return result.ok ? { ok: true } : result;
}
