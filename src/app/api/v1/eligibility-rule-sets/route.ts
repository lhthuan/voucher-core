// POST/GET /api/v1/eligibility-rule-sets — mục 4/6.1 SPEC: "Rule có version
// — một nguồn duy nhất, tránh mâu thuẫn tài liệu".
// POST tạo version MỚI và tự động deactivate mọi version đang active khác
// (đảm bảo tại một thời điểm chỉ có đúng 1 rule set active — đúng nghĩa
// "một nguồn duy nhất"), KHÔNG cho sửa version cũ (rule set là bất biến
// theo version, giữ lịch sử để đối chiếu về sau).
//
// Dùng JWT admin portal, YÊU CẦU role='admin' (không cho staff) — đổi rule
// loại trừ ảnh hưởng doanh thu toàn hệ thống, mục 6.6 SPEC liệt kê "sửa
// rule" là hành động maker-checker nhạy cảm (quyết định 2026-07-14).
import { NextRequest } from "next/server";
import { z } from "zod";
import { desc, eq, max } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, eligibilityRuleSets } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";

const bodySchema = z.object({
  excluded_categories: z.array(z.string().min(1)),
  excluded_brands: z.array(z.string().min(1)),
  notes: z.string().min(1).optional(),
});

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const rows = await db.select().from(eligibilityRuleSets).orderBy(desc(eligibilityRuleSets.version));
  return apiSuccess({ ruleSets: rows });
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

  const created = await db.transaction(async (tx) => {
    const [{ maxVersion }] = await tx
      .select({ maxVersion: max(eligibilityRuleSets.version) })
      .from(eligibilityRuleSets);
    const nextVersion = (maxVersion ?? 0) + 1;

    await tx.update(eligibilityRuleSets).set({ active: false }).where(eq(eligibilityRuleSets.active, true));

    const [row] = await tx
      .insert(eligibilityRuleSets)
      .values({
        version: nextVersion,
        excludedCategories: body.excluded_categories,
        excludedBrands: body.excluded_brands,
        notes: body.notes,
        active: true,
      })
      .returning();

    await tx.insert(adminAuditLog).values({
      userId: auth.user.userId,
      action: "create_rule_set",
      target: `v${nextVersion}`,
      detail: { excluded_categories: body.excluded_categories, excluded_brands: body.excluded_brands },
    });

    return row;
  });

  return apiSuccess(created, 201);
}
