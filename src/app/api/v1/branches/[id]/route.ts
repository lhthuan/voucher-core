// PATCH /api/v1/branches/:id — sửa tên/SĐT/địa chỉ/AM/bật-tắt 1 chi nhánh
// (ngoài SPEC gốc, quyết định 2026-07-31, phase 4). KHÔNG cho sửa `code`
// (định danh — đã có thể được dùng làm khoá tham chiếu ở nơi khác, vd
// branch_voucher_lots.branch_codes ở phase 5). JWT admin portal.
import { NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { branches } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().min(1).optional(),
  address: z.string().min(1).optional(),
  am_name: z.string().min(1).optional(),
  am_phone: z.string().min(1).optional(),
  active: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();

  const auth = await authenticateAdminRequest(req.headers);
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
  const [existing] = await db.select().from(branches).where(eq(branches.id, id)).limit(1);
  if (!existing) return apiError("BRANCH_NOT_FOUND", `Không tìm thấy chi nhánh ${id}`, 404);

  const [updated] = await db
    .update(branches)
    .set({
      name: body.name,
      phone: body.phone,
      address: body.address,
      amName: body.am_name,
      amPhone: body.am_phone,
      active: body.active,
    })
    .where(eq(branches.id, id))
    .returning();

  return apiSuccess(updated);
}
