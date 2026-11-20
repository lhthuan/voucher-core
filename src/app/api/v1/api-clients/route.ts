// GET/POST /api/v1/api-clients — quản lý tài khoản tích hợp hệ thống
// (ERP/POS/game) — ngoài SPEC gốc (quyết định 2026-07-16, phần "quản trị hệ
// thống" của nâng cấp admin portal). Trước endpoint này, bảng `api_clients`
// CHỈ tạo được qua `scripts/seed.ts` — chặn production thật vì end-user
// không thể tự onboard 1 tích hợp mới (vd thêm 1 chi nhánh POS) mà không
// cần dev chạy script tay.
//
// JWT admin portal, bắt buộc role='admin' (khoá bí mật hệ thống — nhạy cảm
// hơn cả duyệt campaign). GET KHÔNG bao giờ trả `apiKeyHash`/`hmacSecret`.
// POST sinh `apiKey`+`hmacSecret` ngẫu nhiên, trả về ĐÚNG 1 LẦN trong response
// tạo — sau đó không có cách nào lấy lại (giống mọi provider thương mại thật
// — Stripe/GitHub token).
import { NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, apiClients } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";
import { hashApiKey } from "@/lib/hmac-auth";

const SCOPES = ["import", "redeem", "issue", "report"] as const;

const bodySchema = z.object({
  name: z.string().min(1),
  scopes: z.array(z.enum(SCOPES)).min(1),
  rate_limit_per_min: z.number().int().positive().optional(),
});

export async function GET(req: NextRequest) {
  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const db = getDb();
  const rows = await db
    .select({
      id: apiClients.id,
      name: apiClients.name,
      scopes: apiClients.scopes,
      rateLimitPerMin: apiClients.rateLimitPerMin,
      active: apiClients.active,
    })
    .from(apiClients)
    .orderBy(desc(apiClients.id));

  return apiSuccess({ apiClients: rows });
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

  const apiKey = randomBytes(24).toString("hex");
  const hmacSecret = randomBytes(32).toString("hex");

  const db = getDb();
  const [created] = await db
    .insert(apiClients)
    .values({
      name: body.name,
      apiKeyHash: hashApiKey(apiKey),
      hmacSecret,
      scopes: body.scopes,
      rateLimitPerMin: body.rate_limit_per_min ?? 300,
      active: true,
    })
    .returning({
      id: apiClients.id,
      name: apiClients.name,
      scopes: apiClients.scopes,
      rateLimitPerMin: apiClients.rateLimitPerMin,
      active: apiClients.active,
    });

  await db.insert(adminAuditLog).values({
    userId: auth.user.userId,
    action: "create_api_client",
    target: created.id,
    detail: { name: body.name, scopes: body.scopes },
  });

  return apiSuccess({ ...created, apiKey, hmacSecret }, 201);
}
