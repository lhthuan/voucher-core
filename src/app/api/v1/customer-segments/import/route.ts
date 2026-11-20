// POST /api/v1/customer-segments/import — mục 5.2 SPEC ("segment từ CRM:
// hạng thẻ, RFM"), ngoài SPEC gốc (quyết định 2026-07-15). Mục 8 SPEC hỏi
// "Nguồn segment: Core gọi CRM realtime hay nhận file danh sách đã chốt?"
// — CHỐT: nhận file/API upload (bạn tự đẩy dữ liệu lên), Core KHÔNG gọi
// ngược lại CRM. Cùng vai trò với catalog/products/sync — upsert theo
// customer_id, scope `import`.
//
// Mở rộng 2026-08-01 phần 1: bỏ hash SĐT toàn hệ thống (xem CLAUDE.md), bảng
// customer_segments giờ là hồ sơ khách hàng chính phục vụ CSKH.
// Mở rộng 2026-08-01 phần 2 (theo yêu cầu user "cấp voucher yêu cầu SĐT và
// tên là bắt buộc"): `customer_name` giờ BẮT BUỘC (trước đây tuỳ chọn).
// `customer_address` (cột riêng) → `customer_extra` (jsonb tự do) — mọi
// thuộc tính KHÔNG bắt buộc (địa chỉ, ngày sinh, giới tính...) gộp chung 1
// field, không cần thêm cột mỗi khi có nhu cầu thu thập thêm.
import { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { customerSegments } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateWriteRequest } from "@/lib/authenticate-write-request";
import { dedupByKey } from "@/lib/catalog-sync";
import { normalizePhone } from "@/lib/phone-format";

export const bodySchema = z.object({
  customers: z
    .array(
      z.object({
        customer_id: z.string().min(1),
        customer_phone: z.string().min(1),
        customer_name: z.string().min(1),
        customer_extra: z.record(z.string(), z.unknown()).optional(),
        tier: z.string().min(1).optional(),
        rfm_segment: z.string().min(1).optional(),
      }),
    )
    .min(1),
});

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const db = getDb();

  const auth = await authenticateWriteRequest(db, req.headers, rawBody, "import");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawBody || "{}");
  } catch {
    return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
  }

  const parsed = bodySchema.safeParse(parsedBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.message, 422);
  }

  const items = dedupByKey(parsed.data.customers, (c) => c.customer_id);

  await db
    .insert(customerSegments)
    .values(
      items.map((c) => ({
        customerId: c.customer_id,
        customerPhone: normalizePhone(c.customer_phone),
        customerName: c.customer_name,
        customerExtra: c.customer_extra,
        tier: c.tier,
        rfmSegment: c.rfm_segment,
      })),
    )
    .onConflictDoUpdate({
      target: customerSegments.customerId,
      set: {
        customerPhone: sql`excluded.customer_phone`,
        customerName: sql`excluded.customer_name`,
        customerExtra: sql`excluded.customer_extra`,
        tier: sql`excluded.tier`,
        rfmSegment: sql`excluded.rfm_segment`,
        syncedAt: sql`now()`,
      },
    });

  return apiSuccess({ syncedCount: items.length });
}
