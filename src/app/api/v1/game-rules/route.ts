// POST /api/v1/game-rules — tạo Game Rule (ngoài SPEC gốc, quyết định
// 2026-08-01): lớp kiểm tra luật chơi đứng TRƯỚC campaign trong
// POST /api/v1/issue — số lượt/ngày, số lượt toàn chương trình, message lỗi
// tuỳ biến. 1 Game Rule dùng chung được cho NHIỀU campaign (campaigns.game_rule_id
// tham chiếu tới đây) — gắn rule cho campaign làm ở PATCH /api/v1/campaigns/:id.
// JWT admin, bắt buộc role='admin' — cùng mức nhạy cảm với
// eligibility-rule-sets/blacklist (ảnh hưởng trực tiếp khả năng khách nhận
// voucher). Xem game-rule-check.ts cho logic thuần.
//
// GET /api/v1/game-rules — danh sách, chấp nhận cả HMAC lẫn JWT
// (authenticateReadRequest) — trình duyệt admin portal cần JWT.
import { NextRequest } from "next/server";
import { z } from "zod";
import { desc } from "drizzle-orm";
import { getDb } from "@/db";
import { gameRules } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";

// Key cố định caller có thể cấu hình — xem DEFAULT_MESSAGES ở game-rule-check.ts
// cho message mặc định khi thiếu key. KHÔNG validate caller phải điền đủ.
const messagesSchema = z
  .object({
    game_rule_inactive: z.string().min(1).optional(),
    invalid_phone_format: z.string().min(1).optional(),
    daily_limit_exceeded: z.string().min(1).optional(),
    total_limit_exceeded: z.string().min(1).optional(),
    daily_remaining_message: z.string().min(1).optional(),
  })
  .optional();

export const bodySchema = z
  .object({
    name: z.string().min(1),
    starts_at: z.string().datetime(),
    ends_at: z.string().datetime(),
    active: z.boolean().optional(),
    max_plays_per_customer_per_day: z.number().int().positive().optional(),
    max_plays_per_customer_total: z.number().int().positive().optional(),
    messages: messagesSchema,
  })
  .refine((b) => new Date(b.ends_at).getTime() > new Date(b.starts_at).getTime(), {
    message: "ends_at phải sau starts_at",
    path: ["ends_at"],
  });

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") ?? 100) || 100, 500);
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0;

  const rows = await db.select().from(gameRules).orderBy(desc(gameRules.createdAt)).limit(limit).offset(offset);

  return apiSuccess({ gameRules: rows, count: rows.length, limit, offset });
}

export async function POST(req: NextRequest) {
  const db = getDb();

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

  const [created] = await db
    .insert(gameRules)
    .values({
      name: body.name,
      startsAt: new Date(body.starts_at),
      endsAt: new Date(body.ends_at),
      active: body.active ?? true,
      maxPlaysPerCustomerPerDay: body.max_plays_per_customer_per_day,
      maxPlaysPerCustomerTotal: body.max_plays_per_customer_total,
      messages: body.messages ?? {},
      createdBy: auth.user.email,
    })
    .returning();

  return apiSuccess(created, 201);
}
