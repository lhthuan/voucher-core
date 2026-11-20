// Orchestrator thuần cho POST /api/v1/vouchers/redeem (mục 5.3 SPEC).
// Không phụ thuộc Drizzle/Next trực tiếp — nhận vào một RedeemRepo (đại diện
// cho 1 transaction DB đã SELECT ... FOR UPDATE khoá đúng dòng voucher) để
// có thể unit test toàn bộ logic nghiệp vụ mà không cần kết nối Postgres
// thật. Route handler sẽ implement RedeemRepo bằng Drizzle + transaction.
import {
  computeEligibility,
  type BasketItem,
  type EligibilityRule,
} from "./eligibility-rule-engine";
import { validateTransition, type VoucherStatus } from "./voucher-state-machine";

export interface VoucherRecord {
  id: string;
  code: string;
  denomination: number;
  status: VoucherStatus;
  expiresAt: Date | null;
  reservedUntil: Date | null;
}

export interface RedemptionRecord {
  id: string;
  voucherId: string;
  invoiceId: string;
  storeId: string;
  channel: string;
  basketTotal: number;
  eligibleTotal: number;
  appliedAmount: number;
}

export interface RedeemRepo {
  // Phải khoá dòng voucher (SELECT ... FOR UPDATE) trong transaction đang mở.
  findVoucherByCodeForUpdate(code: string): Promise<VoucherRecord | null>;
  findRedemptionByInvoice(voucherId: string, invoiceId: string): Promise<RedemptionRecord | null>;
  getActiveRuleSet(): Promise<EligibilityRule>;
  insertRedemption(input: {
    voucherId: string;
    invoiceId: string;
    storeId: string;
    channel: string;
    basketTotal: number;
    eligibleTotal: number;
    appliedAmount: number;
    basketDetail: unknown;
  }): Promise<RedemptionRecord>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorType: "pos";
    actorId: string;
    idempotencyKey: string;
    payload: unknown;
  }): Promise<void>;
  updateVoucherStatus(voucherId: string, status: VoucherStatus): Promise<void>;
}

export interface RedeemInput {
  code: string;
  invoiceId: string;
  storeId: string;
  channel: "pos" | "app" | "web";
  basket: BasketItem[];
}

export interface RedeemOutput {
  voucherId: string;
  code: string;
  status: "REDEEMED";
  invoiceId: string;
  basketTotal: number;
  eligibleTotal: number;
  appliedAmount: number;
  idempotentReplay: boolean;
}

export type RedeemError =
  | { code: "VOUCHER_NOT_FOUND"; message: string }
  | { code: "VOUCHER_NOT_RESERVED"; message: string }
  | { code: "RESERVATION_EXPIRED"; message: string }
  | { code: "VOUCHER_EXPIRED"; message: string }
  | { code: "INVALID_TRANSITION"; message: string }
  | { code: "ACTOR_NOT_ALLOWED"; message: string };

export type RedeemResult =
  | { ok: true; data: RedeemOutput }
  | { ok: false; error: RedeemError };

function idempotencyKeyOf(invoiceId: string, code: string): string {
  return `${invoiceId}:${code}`;
}

export async function redeemVoucher(
  repo: RedeemRepo,
  input: RedeemInput,
  now: Date,
): Promise<RedeemResult> {
  const voucher = await repo.findVoucherByCodeForUpdate(input.code);
  if (!voucher) {
    return {
      ok: false,
      error: { code: "VOUCHER_NOT_FOUND", message: `Không tìm thấy voucher ${input.code}` },
    };
  }

  // Idempotent retry: đã có redemption cho (voucher, invoice) này rồi thì
  // trả lại kết quả cũ, KHÔNG xử lý lại nghiệp vụ (an toàn khi POS retry).
  const existing = await repo.findRedemptionByInvoice(voucher.id, input.invoiceId);
  if (existing) {
    return {
      ok: true,
      data: {
        voucherId: voucher.id,
        code: voucher.code,
        status: "REDEEMED",
        invoiceId: existing.invoiceId,
        basketTotal: existing.basketTotal,
        eligibleTotal: existing.eligibleTotal,
        appliedAmount: existing.appliedAmount,
        idempotentReplay: true,
      },
    };
  }

  if (voucher.status !== "RESERVED") {
    return {
      ok: false,
      error: {
        code: "VOUCHER_NOT_RESERVED",
        message: `Voucher ${input.code} phải được /reserve trước khi redeem (đang ở trạng thái ${voucher.status})`,
      },
    };
  }

  if (!voucher.reservedUntil || voucher.reservedUntil.getTime() <= now.getTime()) {
    return {
      ok: false,
      error: {
        code: "RESERVATION_EXPIRED",
        message: `Khóa reserve của voucher ${input.code} đã hết hạn, vui lòng reserve lại`,
      },
    };
  }

  // Kiểm tra HSD độc lập với status: cron có thể chưa kịp chuyển EXPIRED.
  if (voucher.expiresAt && voucher.expiresAt.getTime() <= now.getTime()) {
    return {
      ok: false,
      error: { code: "VOUCHER_EXPIRED", message: `Voucher ${input.code} đã hết hạn sử dụng` },
    };
  }

  const transitionCheck = validateTransition({
    from: voucher.status,
    to: "REDEEMED",
    actorType: "pos",
  });
  if (!transitionCheck.ok) {
    return { ok: false, error: transitionCheck.error };
  }

  const ruleSet = await repo.getActiveRuleSet();
  const eligibility = computeEligibility(input.basket, ruleSet);
  // denomination là giá trị giảm cố định (VND) — không thể giảm quá phần
  // giỏ hàng đủ điều kiện.
  const appliedAmount = Math.min(voucher.denomination, eligibility.eligibleTotal);

  const redemption = await repo.insertRedemption({
    voucherId: voucher.id,
    invoiceId: input.invoiceId,
    storeId: input.storeId,
    channel: input.channel,
    basketTotal: eligibility.basketTotal,
    eligibleTotal: eligibility.eligibleTotal,
    appliedAmount,
    basketDetail: eligibility.lines,
  });

  await repo.insertVoucherEvent({
    voucherId: voucher.id,
    fromStatus: voucher.status,
    toStatus: "REDEEMED",
    actorType: "pos",
    actorId: input.storeId,
    idempotencyKey: idempotencyKeyOf(input.invoiceId, input.code),
    payload: {
      invoice_id: input.invoiceId,
      store_id: input.storeId,
      channel: input.channel,
      applied_amount: appliedAmount,
      eligible_total: eligibility.eligibleTotal,
    },
  });

  await repo.updateVoucherStatus(voucher.id, "REDEEMED");

  return {
    ok: true,
    data: {
      voucherId: voucher.id,
      code: voucher.code,
      status: "REDEEMED",
      invoiceId: redemption.invoiceId,
      basketTotal: redemption.basketTotal,
      eligibleTotal: redemption.eligibleTotal,
      appliedAmount: redemption.appliedAmount,
      idempotentReplay: false,
    },
  };
}
