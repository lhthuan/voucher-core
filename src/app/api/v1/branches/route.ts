// POST /api/v1/branches — tạo 1 chi nhánh (ngoài SPEC gốc, quyết định
// 2026-07-31, phase 4). JWT admin portal — không nhạy cảm tiền bạc như
// campaign/voucher nhưng vẫn là thao tác quản trị, giữ nguyên yêu cầu đăng
// nhập admin (không mở HMAC — chi nhánh không phải dữ liệu hệ thống ngoài
// đồng bộ vào, admin tự thêm/sửa qua portal là chính; xem POST .../import
// cho đường bulk upsert từ ERP nếu cần).
//
// GET /api/v1/branches — danh sách, filter theo `am_name`/`active`. Chấp
// nhận cả HMAC lẫn JWT (authenticateReadRequest) — Phase 5 cần POS đọc
// thông tin chi nhánh khi rút mã.
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { branches } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";

export async function GET(req: NextRequest) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const amName = req.nextUrl.searchParams.get("am_name");
  const activeParam = req.nextUrl.searchParams.get("active");
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") ?? 100) || 100, 500);
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0) || 0;

  const conditions = [];
  if (amName) conditions.push(eq(branches.amName, amName));
  if (activeParam !== null) conditions.push(eq(branches.active, activeParam === "true"));

  const rows = await db
    .select()
    .from(branches)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(branches.code)
    .limit(limit)
    .offset(offset);

  return apiSuccess({ branches: rows, count: rows.length, limit, offset });
}

const bodySchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  phone: z.string().min(1).optional(),
  address: z.string().min(1).optional(),
  am_name: z.string().min(1).optional(),
  am_phone: z.string().min(1).optional(),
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

  const [existing] = await db.select().from(branches).where(eq(branches.code, body.code)).limit(1);
  if (existing) {
    return apiError("BRANCH_CODE_EXISTS", `Mã chi nhánh '${body.code}' đã tồn tại`, 409);
  }

  const [created] = await db
    .insert(branches)
    .values({
      code: body.code,
      name: body.name,
      phone: body.phone,
      address: body.address,
      amName: body.am_name,
      amPhone: body.am_phone,
    })
    .returning();

  return apiSuccess(created, 201);
}
