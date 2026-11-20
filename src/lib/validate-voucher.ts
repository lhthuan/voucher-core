// Orchestrator thuần cho POST /api/v1/vouchers/validate (mục 5.3 SPEC):
// input code, phone, store_id, basket[]; trả về hợp lệ?, eligible_total,
// applied_amount dự kiến. KHÔNG đổi trạng thái, KHÔNG cần FOR UPDATE (chỉ
// đọc) — vẫn có thể có race với redeem/reserve song song nên kết quả ở đây
// chỉ mang tính dự kiến, quyết định cuối cùng thuộc về /redeem.
import { computeEligibility, type BasketItem, type EligibilityRule } from "./eligibility-rule-engine";
import type { VoucherStatus } from "./voucher-state-machine";

export interface VoucherRecord {
  id: string;
  code: string;
  denomination: number;
  status: VoucherStatus;
  customerPhone: string | null;
  expiresAt: Date | null;
}

export interface ValidateRepo {
  findVoucherByCode(code: string): Promise<VoucherRecord | null>;
  getActiveRuleSet(): Promise<EligibilityRule>;
}

export interface ValidateInput {
  code: string;
  phone?: string | null;
  storeId: string;
  basket: BasketItem[];
}

export interface ValidateOutput {
  valid: boolean;
  voucherId: string;
  code: string;
  status: VoucherStatus;
  reason: string | null;
  // true/false/null: null khi không có phone để so khớp (không chặn — để
  // cashier/hệ thống downstream tự quyết định dựa trên context).
  phoneMatches: boolean | null;
  basketTotal: number;
  eligibleTotal: number;
  projectedAppliedAmount: number;
}

export type ValidateResult = { ok: true; data: ValidateOutput } | { ok: false; error: { code: "VOUCHER_NOT_FOUND"; message: string } };

export async function validateVoucher(
  repo: ValidateRepo,
  input: ValidateInput,
  now: Date,
): Promise<ValidateResult> {
  const voucher = await repo.findVoucherByCode(input.code);
  if (!voucher) {
    return {
      ok: false,
      error: { code: "VOUCHER_NOT_FOUND", message: `Không tìm thấy voucher ${input.code}` },
    };
  }

  const ruleSet = await repo.getActiveRuleSet();
  const eligibility = computeEligibility(input.basket, ruleSet);
  const projectedAppliedAmount = Math.min(voucher.denomination, eligibility.eligibleTotal);

  const isExpired = Boolean(voucher.expiresAt && voucher.expiresAt.getTime() <= now.getTime());
  // Chỉ ACTIVE hoặc RESERVED (đang giữ để redeem) mới coi là "còn dùng được".
  const usableStatus = voucher.status === "ACTIVE" || voucher.status === "RESERVED";

  const phoneMatches =
    input.phone == null || voucher.customerPhone == null ? null : input.phone === voucher.customerPhone;

  let reason: string | null = null;
  if (isExpired) reason = "VOUCHER_EXPIRED";
  else if (!usableStatus) reason = `VOUCHER_STATUS_${voucher.status}`;

  return {
    ok: true,
    data: {
      valid: !isExpired && usableStatus,
      voucherId: voucher.id,
      code: voucher.code,
      status: voucher.status,
      reason,
      phoneMatches,
      basketTotal: eligibility.basketTotal,
      eligibleTotal: eligibility.eligibleTotal,
      projectedAppliedAmount,
    },
  };
}
