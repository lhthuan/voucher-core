// PATCH /api/v1/api-clients/:id — sửa scopes/rate limit/bật-tắt 1 tích hợp
// hệ thống đã có. KHÔNG cho xoay (rotate) `apiKey`/`hmacSecret` ở bản này —
// xoay secret là thao tác nhạy cảm hơn (cần điều phối downtime với hệ thống
// đang dùng key cũ), để lại cho vòng sau nếu cần. JWT admin portal, bắt
// buộc role='admin'.
import { NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, apiClients } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";

const SCOPES = ["import", "redeem", "issue", "report"] as const;

const bodySchema = z.object({
  scopes: z.array(z.enum(SCOPES)).min(1).optional(),
  rate_limit_per_min: z.number().int().positive().optional(),
  active: z.boolean().optional(),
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

  const db = getDb();
  const [existing] = await db.select().from(apiClients).where(eq(apiClients.id, id)).limit(1);
  if (!existing) {
    return apiError("NOT_FOUND", "Không tìm thấy tích hợp này", 404);
  }

  const [updated] = await db
    .update(apiClients)
    .set({
      scopes: body.scopes ?? undefined,
      rateLimitPerMin: body.rate_limit_per_min ?? undefined,
      active: body.active ?? undefined,
    })
    .where(eq(apiClients.id, id))
    .returning({
      id: apiClients.id,
      name: apiClients.name,
      scopes: apiClients.scopes,
      rateLimitPerMin: apiClients.rateLimitPerMin,
      active: apiClients.active,
    });

  await db.insert(adminAuditLog).values({
    userId: auth.user.userId,
    action: "update_api_client",
    target: id,
    detail: body,
  });

  return apiSuccess(updated);
}
