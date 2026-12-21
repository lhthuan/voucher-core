// POST /api/v1/campaigns — mục 4 SPEC (bảng campaigns). Idempotent theo
// `code` (UNIQUE) — gọi lại cùng code trả lại campaign đã có, không tạo
// trùng. Luôn tạo ở status=draft — duyệt (→ approved) là hành động riêng
// qua PATCH bởi 1 tài khoản role=admin khác người tạo (mục 6.6 SPEC maker-
// checker đúng chuẩn, quyết định 2026-07-14, xem CLAUDE.md phần 5).
//
// GET /api/v1/campaigns — danh sách campaign, ngoài SPEC gốc (2026-07-14).
// Chấp nhận CẢ HMAC scope `report` (hệ thống báo cáo) LẪN JWT (admin portal
// — trình duyệt không thể tự ký HMAC), xem authenticate-read-request.ts.
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { campaigns, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";
import { modeConfigSchema } from "@/lib/campaign-mode-config";

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const status = req.nextUrl.searchParams.get("status");
  const type = req.nextUrl.searchParams.get("type");
  const query = req.nextUrl.searchParams.get("q")?.trim();
  const includeVoucherCounts = req.nextUrl.searchParams.get("include_voucher_counts") === "true";
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") ?? 50) || 50, 200);
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0;

  const conditions = [];
  if (status) conditions.push(eq(campaigns.status, status));
  if (type) conditions.push(eq(campaigns.type, type));
  if (query) conditions.push(or(ilike(campaigns.code, `%${query}%`), ilike(campaigns.name, `%${query}%`)));

  const rows = await db
    .select()
    .from(campaigns)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(campaigns.createdAt))
    .limit(limit)
    .offset(offset);

  if (includeVoucherCounts && rows.length > 0) {
    const counts = await db
      .select({ campaignId: vouchers.campaignId, voucherCount: sql<number>`count(*)::int` })
      .from(vouchers)
      .where(inArray(vouchers.campaignId, rows.map((row) => row.id)))
      .groupBy(vouchers.campaignId);
    const countByCampaign = new Map(counts.map((row) => [row.campaignId, row.voucherCount]));
    return apiSuccess({ campaigns: rows.map((row) => ({ ...row, voucherCount: countByCampaign.get(row.id) ?? 0 })), count: rows.length, limit, offset });
  }

  return apiSuccess({ campaigns: rows, count: rows.length, limit, offset });
}

const bodySchema = z
  .object({
    code: z.string().min(1),
    name: z.string().min(1),
    type: z.enum(["birthday", "game", "event", "ctkm"]),
    quota_total: z.number().int().positive().optional(),
    starts_at: z.string().datetime(),
    ends_at: z.string().datetime(),
    rule_set_id: z.string().uuid().optional(),
    max_per_customer: z.number().int().positive().optional(),
    // Kiểu phát hành (quyết định 2026-07-31) — mặc định 'direct' nếu không
    // truyền, khớp hành vi campaign trước giờ. mode_config chỉ chứa field
    // riêng của mode (KHÔNG cần lặp lại "mode" bên trong) — server tự ghép
    // "mode": distribution_mode rồi validate qua modeConfigSchema.
    distribution_mode: z.enum(["direct", "branch_pool", "weighted_random"]).optional(),
    mode_config: z.record(z.string(), z.unknown()).optional(),
    // Danh sách TÊN thuộc tính khách hàng KHÔNG bắt buộc campaign này muốn
    // thu thập thêm (vd ["date_of_birth","gender"]) — quyết định 2026-08-01
    // phần 2. CHỈ là gợi ý/tài liệu cho bên gọi API (POST /issue) biết nên
    // gửi field gì vào customer_extra, KHÔNG validate cứng caller phải tuân
    // theo danh sách này.
    customer_extra_fields: z.array(z.string().min(1)).optional(),
  })
  .refine((b) => new Date(b.ends_at).getTime() > new Date(b.starts_at).getTime(), {
    message: "ends_at phải sau starts_at",
    path: ["ends_at"],
  });

export async function POST(req: NextRequest) {
  const db = getDb();

  const auth = await authenticateAdminRequest(req.headers);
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

  const [existing] = await db.select().from(campaigns).where(eq(campaigns.code, body.code)).limit(1);
  if (existing) {
    return apiSuccess(existing, 200);
  }

  const distributionMode = body.distribution_mode ?? "direct";
  const configParsed = modeConfigSchema.safeParse({ ...body.mode_config, mode: distributionMode });
  if (!configParsed.success) {
    return apiError("INVALID_MODE_CONFIG", configParsed.error.message, 422);
  }

  const [created] = await db
    .insert(campaigns)
    .values({
      code: body.code,
      name: body.name,
      type: body.type,
      quotaTotal: body.quota_total,
      startsAt: new Date(body.starts_at),
      endsAt: new Date(body.ends_at),
      ruleSetId: body.rule_set_id,
      maxPerCustomer: body.max_per_customer,
      status: "draft",
      createdBy: auth.user.email,
      distributionMode,
      modeConfig: configParsed.data,
      customerExtraFields: body.customer_extra_fields,
    })
    .returning();

  return apiSuccess(created, 201);
}
