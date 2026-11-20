// POST /api/v1/branches/import — bulk upsert chi nhánh theo `code` (ngoài
// SPEC gốc, quyết định 2026-07-31, phase 4). Dual JWT/HMAC (`import`) — vừa
// dùng cho ERP đồng bộ 230+ chi nhánh, vừa dùng cho admin portal upload
// CSV/Excel (file-upload-import.tsx, giống catalog/customer-segments).
// Cùng khuôn với catalog/categories/sync (dedupByKey + onConflictDoUpdate).
import { NextRequest } from "next/server";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { branches } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateWriteRequest } from "@/lib/authenticate-write-request";
import { dedupByKey } from "@/lib/catalog-sync";

export const bodySchema = z.object({
  branches: z
    .array(
      z.object({
        code: z.string().min(1),
        name: z.string().min(1),
        phone: z.string().min(1).optional(),
        address: z.string().min(1).optional(),
        am_name: z.string().min(1).optional(),
        am_phone: z.string().min(1).optional(),
        active: z.boolean().optional(),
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

  const items = dedupByKey(parsed.data.branches, (b) => b.code);

  await db
    .insert(branches)
    .values(
      items.map((b) => ({
        code: b.code,
        name: b.name,
        phone: b.phone,
        address: b.address,
        amName: b.am_name,
        amPhone: b.am_phone,
        active: b.active ?? true,
      })),
    )
    .onConflictDoUpdate({
      target: branches.code,
      set: {
        name: sql`excluded.name`,
        phone: sql`excluded.phone`,
        address: sql`excluded.address`,
        amName: sql`excluded.am_name`,
        amPhone: sql`excluded.am_phone`,
        active: sql`excluded.active`,
      },
    });

  return apiSuccess({ importedCount: items.length });
}
