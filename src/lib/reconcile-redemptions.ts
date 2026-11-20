// Orchestrator thuần cho POST /api/v1/reconciliation/redemptions/import —
// ngoài SPEC gốc (case "giới thiệu khách mới" 2026-07-13): ERP xuất báo cáo
// voucher đã được dùng tại POS (không qua /reserve+/redeem của Core, vd
// chương trình giới thiệu dùng POS/kênh khác) → import để Core ghi nhận lại
// (ACTIVE→REDEEMED, actor "system"), rồi TỰ ĐỘNG cấp 1 voucher thưởng cùng
// loại cho người giới thiệu (referrer_customer_id) nếu voucher đó có gắn
// giới thiệu và CHƯA từng được thưởng.
import { validateTransition, type VoucherStatus } from "./voucher-state-machine";

export interface VoucherRecord {
  id: string;
  code: string;
  status: VoucherStatus;
  campaignId: string | null;
  denomination: number;
  tier: string | null;
  referrerCustomerId: string | null;
  rewardVoucherId: string | null;
}

export interface RedemptionRecord {
  id: string;
  voucherId: string;
  invoiceId: string;
}

export interface RewardVoucherInsert {
  code: string;
  campaignId: string | null;
  denomination: number;
  tier: string | null;
  customerId: string;
  sentAt: Date;
  expiresAt: Date;
}

export interface ReconcileRepo {
  // Phải khoá dòng voucher (SELECT ... FOR UPDATE) trong transaction đang mở.
  findVoucherByCodeForUpdate(code: string): Promise<VoucherRecord | null>;
  findRedemptionByInvoice(voucherId: string, invoiceId: string): Promise<RedemptionRecord | null>;
  insertRedemption(input: {
    voucherId: string;
    invoiceId: string;
    storeId: string;
    channel: string;
    basketTotal: number;
    eligibleTotal: number;
    appliedAmount: number;
  }): Promise<RedemptionRecord>;
  updateVoucherStatus(voucherId: string, status: VoucherStatus): Promise<void>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorType: "system";
    actorId: string;
    payload: unknown;
  }): Promise<void>;
  insertRewardVoucher(input: RewardVoucherInsert): Promise<{ id: string; code: string }>;
  markRewardGranted(referredVoucherId: string, rewardVoucherId: string): Promise<void>;
}

export interface ReconcileEntryInput {
  code: string;
  invoiceId: string;
  storeId: string;
  channel: string;
  basketTotal: number;
  appliedAmount: number;
  // ERP export thường không có chi tiết giỏ hàng theo dòng, nên không tính
  // được eligible_total thật qua rule engine — mặc định = basketTotal trừ
  // khi ERP cung cấp riêng.
  eligibleTotal?: number;
}

export type ReconcileOutcome =
  | { code: string; ok: true; alreadyReconciled: boolean; rewardVoucherCode: string | null }
  | { code: string; ok: false; error: { code: string; message: string } };

// Voucher thưởng không có sẵn quy tắc HSD như birthday (mục 3 SPEC) — dùng
// tạm 7 ngày kể từ lúc thưởng, NGOÀI SPEC gốc, cần xác nhận lại khi có
// chính sách chính thức cho chương trình giới thiệu.
const REWARD_HSD_DAYS = 7;

const ACTIVATE_CHAIN: ReadonlyArray<[VoucherStatus, VoucherStatus]> = [
  ["IMPORTED", "ALLOCATED"],
  ["ALLOCATED", "DELIVERED"],
  ["DELIVERED", "ACTIVE"],
];

function generateRewardCode(referredVoucherCode: string): string {
  // Suy ra trực tiếp từ mã voucher gốc → vừa duy nhất (code gốc UNIQUE),
  // vừa là khóa idempotent tự nhiên (không cần đếm/random).
  return `RWD-${referredVoucherCode}`;
}

async function activateNewVoucher(
  repo: ReconcileRepo,
  voucherId: string,
  actorId: string,
  payload: unknown,
): Promise<void> {
  for (const [from, to] of ACTIVATE_CHAIN) {
    if (!validateTransition({ from, to, actorType: "system" }).ok) {
      throw new Error(`Đồ thị state machine không còn cho phép ${from}→${to} (actor system)`);
    }
    await repo.insertVoucherEvent({ voucherId, fromStatus: from, toStatus: to, actorType: "system", actorId, payload });
  }
}

export async function reconcileRedemptions(
  repo: ReconcileRepo,
  entries: readonly ReconcileEntryInput[],
  now: Date,
): Promise<ReconcileOutcome[]> {
  const results: ReconcileOutcome[] = [];

  for (const entry of entries) {
    const voucher = await repo.findVoucherByCodeForUpdate(entry.code);
    if (!voucher) {
      results.push({
        code: entry.code,
        ok: false,
        error: { code: "VOUCHER_NOT_FOUND", message: `Không tìm thấy voucher ${entry.code}` },
      });
      continue;
    }

    // Idempotent: (voucher, invoice_id) đã đối soát trước đó → không xử lý lại.
    const existingRedemption = await repo.findRedemptionByInvoice(voucher.id, entry.invoiceId);
    if (existingRedemption) {
      results.push({ code: entry.code, ok: true, alreadyReconciled: true, rewardVoucherCode: null });
      continue;
    }

    if (voucher.status !== "ACTIVE") {
      results.push({
        code: entry.code,
        ok: false,
        error: {
          code: "VOUCHER_NOT_ACTIVE",
          message: `Voucher ${entry.code} đang ở trạng thái ${voucher.status}, không thể đối soát REDEEMED`,
        },
      });
      continue;
    }

    const transitionCheck = validateTransition({ from: "ACTIVE", to: "REDEEMED", actorType: "system" });
    if (!transitionCheck.ok) {
      results.push({ code: entry.code, ok: false, error: transitionCheck.error });
      continue;
    }

    await repo.insertRedemption({
      voucherId: voucher.id,
      invoiceId: entry.invoiceId,
      storeId: entry.storeId,
      channel: entry.channel,
      basketTotal: entry.basketTotal,
      eligibleTotal: entry.eligibleTotal ?? entry.basketTotal,
      appliedAmount: entry.appliedAmount,
    });
    await repo.updateVoucherStatus(voucher.id, "REDEEMED");
    await repo.insertVoucherEvent({
      voucherId: voucher.id,
      fromStatus: "ACTIVE",
      toStatus: "REDEEMED",
      actorType: "system",
      actorId: "reconciliation-import",
      payload: { invoice_id: entry.invoiceId, store_id: entry.storeId, source: "erp_export" },
    });

    let rewardVoucherCode: string | null = null;
    if (voucher.referrerCustomerId && !voucher.rewardVoucherId) {
      const reward = await repo.insertRewardVoucher({
        code: generateRewardCode(voucher.code),
        campaignId: voucher.campaignId,
        denomination: voucher.denomination,
        tier: voucher.tier,
        customerId: voucher.referrerCustomerId,
        sentAt: now,
        expiresAt: new Date(now.getTime() + REWARD_HSD_DAYS * 24 * 60 * 60 * 1000),
      });

      await activateNewVoucher(repo, reward.id, "referral-reward", {
        reason: "referral_reward",
        referred_voucher_code: voucher.code,
      });
      await repo.updateVoucherStatus(reward.id, "ACTIVE");

      await repo.markRewardGranted(voucher.id, reward.id);
      rewardVoucherCode = reward.code;
    }

    results.push({ code: entry.code, ok: true, alreadyReconciled: false, rewardVoucherCode });
  }

  return results;
}
