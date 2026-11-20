// POST /api/v1/cron/daily — job cron hằng ngày (mục 3, mục 6.7 SPEC), gọi
// bởi Vercel Cron (xem vercel.json). KHÔNG dùng xác thực HMAC như các
// endpoint hệ thống khác — Vercel Cron tự gửi header
// `Authorization: Bearer $CRON_SECRET` (env var bạn tự đặt tên
// `CRON_SECRET`) khi invoke. Fail-closed: thiếu/sai CRON_SECRET → 401,
// kể cả khi env chưa cấu hình (khác với NotificationSender — endpoint này
// đổi trạng thái hàng loạt nên không nên mở mặc định).
import { NextRequest } from "next/server";
import { and, eq, isNotNull, lte, or } from "drizzle-orm";
import { getDb } from "@/db";
import { voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { runDailyCron, type CronRepo } from "@/lib/run-daily-cron";
import type { VoucherStatus } from "@/lib/voucher-state-machine";

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return apiError("UNAUTHORIZED", "Thiếu hoặc sai CRON_SECRET", 401);
  }

  const db = getDb();
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const repo: CronRepo = {
      async findReservedPastDeadline(cutoff) {
        return tx
          .select({ id: vouchers.id, code: vouchers.code })
          .from(vouchers)
          .where(
            and(
              eq(vouchers.status, "RESERVED"),
              isNotNull(vouchers.reservedUntil),
              lte(vouchers.reservedUntil, cutoff),
            ),
          );
      },
      async findExpirableVouchers(cutoff) {
        return tx
          .select({ id: vouchers.id, code: vouchers.code })
          .from(vouchers)
          .where(
            and(
              or(eq(vouchers.status, "ACTIVE"), eq(vouchers.status, "DELIVERED")),
              isNotNull(vouchers.expiresAt),
              lte(vouchers.expiresAt, cutoff),
            ),
          );
      },
      async findReinstatedVouchers() {
        const rows = await tx
          .select({ id: vouchers.id, code: vouchers.code, status: vouchers.status, expiresAt: vouchers.expiresAt })
          .from(vouchers)
          .where(eq(vouchers.status, "REINSTATED"));
        return rows.map((r) => ({ id: r.id, code: r.code, expiresAt: r.expiresAt }));
      },
      async lockVoucher(voucherId) {
        const [row] = await tx.select().from(vouchers).where(eq(vouchers.id, voucherId)).for("update");
        return row ? { status: row.status as VoucherStatus } : null;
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

    return runDailyCron(repo, now);
  });

  return apiSuccess(result);
}
