// GET /api/v1/game-rules/:id — chi tiết 1 Game Rule (ngoài SPEC gốc, quyết
// định 2026-08-01). Chấp nhận cả HMAC lẫn JWT.
//
// PATCH /api/v1/game-rules/:id — sửa tên/thời gian hiệu lực/bật-tắt/giới
// hạn/message. JWT admin, bắt buộc role='admin' — cùng lý do với POST (xem
// route.ts).
import { NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { gameRules } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";

const messagesSchema = z
  .object({
    game_rule_inactive: z.string().min(1).optional(),
    invalid_phone_format: z.string().min(1).optional(),
    daily_limit_exceeded: z.string().min(1).optional(),
    total_limit_exceeded: z.string().min(1).optional(),
    daily_remaining_message: z.string().min(1).optional(),
  })
  .optional();

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  starts_at: z.string().datetime().optional(),
  ends_at: z.string().datetime().optional(),
  active: z.boolean().optional(),
  // Truyền number = đặt giới hạn, truyền null = gỡ giới hạn (không giới hạn).
  max_plays_per_customer_per_day: z.number().int().positive().nullable().optional(),
  max_plays_per_customer_total: z.number().int().positive().nullable().optional(),
  messages: messagesSchema,
});

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const { id } = await params;
  const [row] = await db.select().from(gameRules).where(eq(gameRules.id, id)).limit(1);
  if (!row) return apiError("GAME_RULE_NOT_FOUND", `Không tìm thấy Game Rule ${id}`, 404);

  return apiSuccess(row);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();

  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  let parsedBody: unknown;
  try {
    parsedBody = await req.json();
  } catch {
    return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
  }

  const parsed = patchSchema.safeParse(parsedBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.message, 422);
  }
  const body = parsed.data;
  if (Object.keys(body).length === 0) {
    return apiError("VALIDATION_ERROR", "Không có trường nào để cập nhật", 422);
  }

  const { id } = await params;
  const [existing] = await db.select().from(gameRules).where(eq(gameRules.id, id)).limit(1);
  if (!existing) return apiError("GAME_RULE_NOT_FOUND", `Không tìm thấy Game Rule ${id}`, 404);

  if (
    body.starts_at !== undefined &&
    body.ends_at === undefined &&
    new Date(body.starts_at).getTime() >= existing.endsAt.getTime()
  ) {
    return apiError("VALIDATION_ERROR", "starts_at phải trước ends_at hiện tại", 422);
  }
  if (
    body.ends_at !== undefined &&
    body.starts_at === undefined &&
    new Date(body.ends_at).getTime() <= existing.startsAt.getTime()
  ) {
    return apiError("VALIDATION_ERROR", "ends_at phải sau starts_at hiện tại", 422);
  }

  const [updated] = await db
    .update(gameRules)
    .set({
      name: body.name,
      startsAt: body.starts_at ? new Date(body.starts_at) : undefined,
      endsAt: body.ends_at ? new Date(body.ends_at) : undefined,
      active: body.active,
      maxPlaysPerCustomerPerDay: body.max_plays_per_customer_per_day,
      maxPlaysPerCustomerTotal: body.max_plays_per_customer_total,
      messages: body.messages ? { ...(existing.messages as Record<string, string>), ...body.messages } : undefined,
    })
    .where(eq(gameRules.id, id))
    .returning();

  return apiSuccess(updated);
}
