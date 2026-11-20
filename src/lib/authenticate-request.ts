// Xác thực request hệ thống (mục 2, mục 5 SPEC): API key + HMAC.
// Đọc api_clients trực tiếp từ DB — không cache trong Phase 1.
import { eq } from "drizzle-orm";
import type { Database } from "@/db";
import { apiClients } from "@/db/schema";
import { hashApiKey, isTimestampFresh, verifySignature } from "./hmac-auth";

export interface AuthClient {
  id: string;
  name: string;
  scopes: string[];
  rateLimitPerMin: number;
}

export type AuthResult =
  | { ok: true; client: AuthClient }
  | { ok: false; status: number; code: string; message: string };

export async function authenticateRequest(
  db: Database,
  headers: Headers,
  rawBody: string,
  requiredScope: string,
): Promise<AuthResult> {
  const apiKey = headers.get("x-api-key");
  const timestamp = headers.get("x-timestamp");
  const signature = headers.get("x-signature");

  if (!apiKey || !timestamp || !signature) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Thiếu header xác thực (x-api-key/x-timestamp/x-signature)",
    };
  }

  if (!isTimestampFresh(timestamp, Date.now())) {
    return {
      ok: false,
      status: 401,
      code: "TIMESTAMP_EXPIRED",
      message: "x-timestamp không hợp lệ hoặc đã quá hạn",
    };
  }

  const apiKeyHash = hashApiKey(apiKey);
  const [client] = await db
    .select()
    .from(apiClients)
    .where(eq(apiClients.apiKeyHash, apiKeyHash))
    .limit(1);

  if (!client || !client.active) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", message: "API key không hợp lệ" };
  }

  if (!verifySignature(client.hmacSecret, timestamp, rawBody, signature)) {
    return { ok: false, status: 401, code: "INVALID_SIGNATURE", message: "Chữ ký HMAC không hợp lệ" };
  }

  if (!client.scopes.includes(requiredScope)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: `API client '${client.name}' thiếu quyền scope '${requiredScope}'`,
    };
  }

  return {
    ok: true,
    client: { id: client.id, name: client.name, scopes: client.scopes, rateLimitPerMin: client.rateLimitPerMin ?? 300 },
  };
}
