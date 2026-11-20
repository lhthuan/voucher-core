// Orchestrator thuần cho POST /api/v1/vouchers/reverse (mục 5.3, mục 6.3
// SPEC): đơn hàng dùng voucher phát sinh đổi trả → đảo redemption, voucher
// về REINSTATED, ghi reversed_at.
//
// Endpoint này CHỈ thực hiện REDEEMED → REINSTATED (actor pos/admin theo
// mục 3 SPEC). Bước tiếp theo REINSTATED → ACTIVE/EXPIRED tùy HSD có actor
// là "Tự động"/"Cron" — thuộc về job nền (chưa nằm trong phạm vi Phase 1,
// xem roadmap mục 7), dùng sẵn hàm `nextStatusAfterReinstate` khi cài job đó.
import { validateTransition, type VoucherStatus } from "./voucher-state-machine";

export interface VoucherRecord {
  id: string;
  code: string;
  status: VoucherStatus;
  expiresAt: Date | null;
}

export interface RedemptionRecord {
  id: string;
  voucherId: string;
  invoiceId: string;
  reversedAt: Date | null;
}

export interface ReverseRepo {
  // Phải khoá dòng voucher (SELECT ... FOR UPDATE) trong transaction đang mở.
  findVoucherByCodeForUpdate(code: string): Promise<VoucherRecord | null>;
  findRedemptionByInvoice(voucherId: string, invoiceId: string): Promise<RedemptionRecord | null>;
  markRedemptionReversed(redemptionId: string, reversedAt: Date): Promise<void>;
  updateVoucherStatus(voucherId: string, status: VoucherStatus): Promise<void>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorType: "pos" | "admin";
    actorId: string;
    payload: unknown;
  }): Promise<void>;
}

export interface ReverseInput {
  code: string;
  invoiceId: string;
  actorType: "pos" | "admin";
  actorId: string;
}

export interface ReverseOutput {
  voucherId: string;
  code: string;
  status: "REINSTATED";
  invoiceId: string;
  reversedAt: Date;
  alreadyReversed: boolean;
}

export type ReverseError =
  | { code: "VOUCHER_NOT_FOUND"; message: string }
  | { code: "REDEMPTION_NOT_FOUND"; message: string }
  | { code: "INVALID_TRANSITION"; message: string }
  | { code: "ACTOR_NOT_ALLOWED"; message: string };

export type ReverseResult =
  | { ok: true; data: ReverseOutput }
  | { ok: false; error: ReverseError };

export async function reverseRedemption(
  repo: ReverseRepo,
  input: ReverseInput,
  now: Date,
): Promise<ReverseResult> {
  const voucher = await repo.findVoucherByCodeForUpdate(input.code);
  if (!voucher) {
    return {
      ok: false,
      error: { code: "VOUCHER_NOT_FOUND", message: `Không tìm thấy voucher ${input.code}` },
    };
  }

  const redemption = await repo.findRedemptionByInvoice(voucher.id, input.invoiceId);
  if (!redemption) {
    return {
      ok: false,
      error: {
        code: "REDEMPTION_NOT_FOUND",
        message: `Không tìm thấy giao dịch redeem của voucher ${input.code} cho invoice ${input.invoiceId}`,
      },
    };
  }

  // Idempotent: đã reverse trước đó rồi thì trả lại kết quả cũ, không xử lý lại.
  if (redemption.reversedAt) {
    return {
      ok: true,
      data: {
        voucherId: voucher.id,
        code: voucher.code,
        status: "REINSTATED",
        invoiceId: redemption.invoiceId,
        reversedAt: redemption.reversedAt,
        alreadyReversed: true,
      },
    };
  }

  const toReinstated = validateTransition({
    from: voucher.status,
    to: "REINSTATED",
    actorType: input.actorType,
  });
  if (!toReinstated.ok) {
    return { ok: false, error: toReinstated.error };
  }

  const fromStatus = voucher.status;
  const reversedAt = now;
  await repo.markRedemptionReversed(redemption.id, reversedAt);
  await repo.updateVoucherStatus(voucher.id, "REINSTATED");
  await repo.insertVoucherEvent({
    voucherId: voucher.id,
    fromStatus,
    toStatus: "REINSTATED",
    actorType: input.actorType,
    actorId: input.actorId,
    payload: { invoice_id: input.invoiceId, reason: "reverse_redemption" },
  });

  return {
    ok: true,
    data: {
      voucherId: voucher.id,
      code: voucher.code,
      status: "REINSTATED",
      invoiceId: redemption.invoiceId,
      reversedAt,
      alreadyReversed: false,
    },
  };
}
