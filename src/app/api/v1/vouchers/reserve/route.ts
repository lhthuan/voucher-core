// POST /api/v1/vouchers/reserve — mục 5.3 SPEC: khóa mã 2-5 phút trong lúc
// thanh toán. Route handler chỉ là lớp glue Drizzle + KVStore; nghiệp vụ
// nằm trong reserveVoucher (đã unit test bằng fake repo, xem reserve-voucher.ts).
import { NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateRequest } from "@/lib/authenticate-request";
import { kvStore } from "@/lib/kv-store";
import { reserveVoucher, type ReserveRepo } from "@/lib/reserve-voucher";
import type { VoucherStatus } from "@/lib/voucher-state-machine";

export const bodySchema = z.object({
  code: z.string().min(1),
  store_id: z.string().min(1),
  ttl_seconds: z.number().int().positive().optional(),
});

const ERROR_STATUS: Record<string, number> = {
  VOUCHER_NOT_FOUND: 404,
  VOUCHER_LOCKED: 409,
  VOUCHER_EXPIRED: 409,
  INVALID_TRANSITION: 409,
  ACTOR_NOT_ALLOWED: 403,
};

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const db = getDb();

  const auth = await authenticateRequest(db, req.headers, rawBody, "redeem");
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
  const body = parsed.data;

  const result = await db.transaction(async (tx) => {
    const repo: ReserveRepo = {
      async findVoucherByCodeForUpdate(code) {
        const [row] = await tx.select().from(vouchers).where(eq(vouchers.code, code)).for("update");
        if (!row) return null;
        return {
          id: row.id,
          code: row.code,
          status: row.status as VoucherStatus,
          expiresAt: row.expiresAt,
          reservedUntil: row.reservedUntil,
        };
      },
      async updateVoucherReserved(voucherId, reservedUntil) {
        await tx
          .update(vouchers)
          .set({ status: "RESERVED", reservedUntil })
          .where(eq(vouchers.id, voucherId));
      },
      async insertVoucherEvent(input) {
        await tx.insert(voucherEvents).values({
          voucherId: input.voucherId,
          fromStatus: input.fromStatus,
          toStatus: input.toStatus,
          actorType: input.actorType,
          actorId: input.actorId,
          payload: input.payload,
        });
      },
      async insertAutoReleaseEvent(input) {
        await tx
          .update(vouchers)
          .set({ status: "ACTIVE", reservedUntil: null })
          .where(eq(vouchers.id, input.voucherId));
        await tx.insert(voucherEvents).values({
          voucherId: input.voucherId,
          fromStatus: "RESERVED",
          toStatus: "ACTIVE",
          actorType: "system",
          actorId: "reserve-lazy-expire",
          payload: input.payload,
        });
      },
    };

    return reserveVoucher(
      repo,
      kvStore,
      { code: body.code, storeId: body.store_id, ttlSeconds: body.ttl_seconds },
      new Date(),
    );
  });

  if (!result.ok) {
    return apiError(result.error.code, result.error.message, ERROR_STATUS[result.error.code] ?? 400);
  }
  return apiSuccess(result.data);
}
