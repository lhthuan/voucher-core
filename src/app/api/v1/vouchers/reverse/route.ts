// POST /api/v1/vouchers/reverse — mục 5.3, mục 6.3 SPEC: đổi trả → đảo
// redemption (REINSTATED), ghi reversed_at. Route handler chỉ là lớp glue
// Drizzle; nghiệp vụ nằm trong reverseRedemption (xem reverse-redemption.ts).
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { redemptions, voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateRequest } from "@/lib/authenticate-request";
import { reverseRedemption, type ReverseRepo } from "@/lib/reverse-redemption";
import type { VoucherStatus } from "@/lib/voucher-state-machine";

export const bodySchema = z.object({
  code: z.string().min(1),
  invoice_id: z.string().min(1),
  actor_type: z.enum(["pos", "admin"]),
  actor_id: z.string().min(1),
});

const ERROR_STATUS: Record<string, number> = {
  VOUCHER_NOT_FOUND: 404,
  REDEMPTION_NOT_FOUND: 404,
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
    const repo: ReverseRepo = {
      async findVoucherByCodeForUpdate(code) {
        const [row] = await tx.select().from(vouchers).where(eq(vouchers.code, code)).for("update");
        if (!row) return null;
        return { id: row.id, code: row.code, status: row.status as VoucherStatus, expiresAt: row.expiresAt };
      },
      async findRedemptionByInvoice(voucherId, invoiceId) {
        const [row] = await tx
          .select()
          .from(redemptions)
          .where(and(eq(redemptions.voucherId, voucherId), eq(redemptions.invoiceId, invoiceId)));
        if (!row) return null;
        return {
          id: row.id,
          voucherId: row.voucherId,
          invoiceId: row.invoiceId,
          reversedAt: row.reversedAt,
        };
      },
      async markRedemptionReversed(redemptionId, reversedAt) {
        await tx.update(redemptions).set({ reversedAt }).where(eq(redemptions.id, redemptionId));
      },
      async updateVoucherStatus(voucherId, status) {
        await tx.update(vouchers).set({ status }).where(eq(vouchers.id, voucherId));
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
    };

    return reverseRedemption(
      repo,
      {
        code: body.code,
        invoiceId: body.invoice_id,
        actorType: body.actor_type,
        actorId: body.actor_id,
      },
      new Date(),
    );
  });

  if (!result.ok) {
    return apiError(result.error.code, result.error.message, ERROR_STATUS[result.error.code] ?? 400);
  }
  return apiSuccess(result.data);
}
