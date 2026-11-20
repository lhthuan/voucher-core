// Orchestrator thuần cho POST /api/v1/branches/claim (ngoài SPEC gốc, quyết
// định 2026-07-31, phase 5 — Mode 2). POS/app của chi nhánh gọi vào để
// "rút" 1 mã còn trống từ (các) lô đã cấp cho chi nhánh đó (xem
// allocate-branch-lot.ts) — khác /issue: ở đây CÙNG 1 chi nhánh rút mã
// nhiều lần cho NHIỀU khách khác nhau (không phải 1 SĐT = 1 mã/campaign),
// nên không dùng lại kiểu idempotent "tìm voucher đã gán cho SĐT này" như
// issue-voucher.ts — mỗi LƯỢT rút phải tự mang định danh riêng
// (`externalRef`, BẮT BUỘC — khác /issue nơi field này tuỳ chọn, vì 1 giao
// dịch bán hàng tại POS luôn có sẵn mã hoá đơn/giao dịch để dùng, và POS là
// hệ thống có khả năng retry khi mạng lỗi nên không nên để "opt-in" an
// toàn). Idempotent theo voucher_events.idempotencyKey =
// "branch-claim:{campaignId}:{branchCode}:{externalRef}".
import { validateTransition, type VoucherStatus } from "./voucher-state-machine";

export interface CampaignInfo {
  id: string;
  code: string;
  distributionMode: string;
  // Đã resolve sẵn từ mode_config ở route layer (branch_pool mới có field
  // này) — pure module không tự parse jsonb.
  requireCustomerIdAtClaim: boolean;
  defaultValidityDays: number | null;
}

export interface ClaimedPoolVoucher {
  id: string;
  code: string;
  denomination: number;
}

export interface ExistingClaim {
  code: string;
  denomination: number;
  expiresAt: Date | null;
}

export interface ClaimBranchVoucherRepo {
  getCampaignByCode(code: string): Promise<CampaignInfo | null>;
  branchExists(branchCode: string): Promise<boolean>;
  findExistingClaim(idempotencyKey: string): Promise<ExistingClaim | null>;
  hasAnyLotForBranch(campaignId: string, branchCode: string): Promise<boolean>;
  // FOR UPDATE SKIP LOCKED trong lô(các lô) khớp branchCode — route layer lo
  // cơ chế khoá, module này chỉ gọi qua interface.
  claimPoolVoucher(campaignId: string, branchCode: string): Promise<ClaimedPoolVoucher | null>;
  assignClaimedVoucher(
    voucherId: string,
    input: { customerId: string | null; customerPhone: string | null; sentAt: Date; expiresAt: Date },
  ): Promise<void>;
  updateVoucherStatus(voucherId: string, status: "ACTIVE"): Promise<void>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorType: "system";
    actorId: string;
    idempotencyKey: string | null;
    payload: unknown;
  }): Promise<void>;
}

export interface ClaimBranchVoucherInput {
  campaignCode: string;
  branchCode: string;
  externalRef: string;
  customerId?: string;
  customerPhone?: string;
}

export interface ClaimBranchVoucherOutput {
  code: string;
  denomination: number;
  expiresAt: Date;
  status: "ACTIVE";
  alreadyClaimed: boolean;
}

export type ClaimBranchVoucherError =
  | { code: "CAMPAIGN_NOT_FOUND"; message: string }
  | { code: "CAMPAIGN_MODE_MISMATCH"; message: string }
  | { code: "CONFIG_MISSING"; message: string }
  | { code: "BRANCH_NOT_FOUND"; message: string }
  | { code: "CUSTOMER_ID_REQUIRED"; message: string }
  | { code: "NO_LOT_ALLOCATED"; message: string }
  | { code: "LOT_SOLD_OUT"; message: string };

export type ClaimBranchVoucherResult =
  | { ok: true; data: ClaimBranchVoucherOutput }
  | { ok: false; error: ClaimBranchVoucherError };

const ACTIVATE_CHAIN: ReadonlyArray<[VoucherStatus, VoucherStatus]> = [
  ["IMPORTED", "ALLOCATED"],
  ["ALLOCATED", "DELIVERED"],
  ["DELIVERED", "ACTIVE"],
];

function idempotencyKeyOf(campaignId: string, branchCode: string, externalRef: string): string {
  return `branch-claim:${campaignId}:${branchCode}:${externalRef}`;
}

export async function claimBranchVoucher(
  repo: ClaimBranchVoucherRepo,
  input: ClaimBranchVoucherInput,
  now: Date,
): Promise<ClaimBranchVoucherResult> {
  const campaign = await repo.getCampaignByCode(input.campaignCode);
  if (!campaign) {
    return { ok: false, error: { code: "CAMPAIGN_NOT_FOUND", message: `Không tìm thấy campaign ${input.campaignCode}` } };
  }
  if (campaign.distributionMode !== "branch_pool") {
    return {
      ok: false,
      error: {
        code: "CAMPAIGN_MODE_MISMATCH",
        message: `Campaign ${campaign.code} không dùng distribution_mode='branch_pool' (đang '${campaign.distributionMode}')`,
      },
    };
  }
  if (!campaign.defaultValidityDays) {
    return {
      ok: false,
      error: { code: "CONFIG_MISSING", message: "Campaign chưa cấu hình default_validity_days (xem PATCH /api/v1/campaigns/:id)" },
    };
  }

  // Chặn inactive giống hệt "không tồn tại" — không lộ thông tin chi nhánh
  // đã bị tắt cho caller ngoài (POS bên thứ 3).
  if (!(await repo.branchExists(input.branchCode))) {
    return { ok: false, error: { code: "BRANCH_NOT_FOUND", message: `Không tìm thấy chi nhánh ${input.branchCode} (hoặc đã tắt hoạt động)` } };
  }

  const idempotencyKey = idempotencyKeyOf(campaign.id, input.branchCode, input.externalRef);
  const existing = await repo.findExistingClaim(idempotencyKey);
  if (existing) {
    return {
      ok: true,
      data: {
        code: existing.code,
        denomination: existing.denomination,
        expiresAt: existing.expiresAt ?? now,
        status: "ACTIVE",
        alreadyClaimed: true,
      },
    };
  }

  if (campaign.requireCustomerIdAtClaim && !input.customerId && !input.customerPhone) {
    return {
      ok: false,
      error: { code: "CUSTOMER_ID_REQUIRED", message: "Campaign này bắt buộc gắn customer_id hoặc SĐT khi rút mã" },
    };
  }

  if (!(await repo.hasAnyLotForBranch(campaign.id, input.branchCode))) {
    return { ok: false, error: { code: "NO_LOT_ALLOCATED", message: `Chưa có lô voucher nào cấp cho chi nhánh ${input.branchCode}` } };
  }

  const claimed = await repo.claimPoolVoucher(campaign.id, input.branchCode);
  if (!claimed) {
    return { ok: false, error: { code: "LOT_SOLD_OUT", message: `Lô voucher của chi nhánh ${input.branchCode} đã hết mã` } };
  }

  const expiresAt = new Date(now.getTime() + campaign.defaultValidityDays * 24 * 60 * 60 * 1000);
  await repo.assignClaimedVoucher(claimed.id, {
    customerId: input.customerId ?? null,
    customerPhone: input.customerPhone ?? null,
    sentAt: now,
    expiresAt,
  });

  for (const [i, [from, to]] of ACTIVATE_CHAIN.entries()) {
    if (!validateTransition({ from, to, actorType: "system" }).ok) {
      throw new Error(`Đồ thị state machine không còn cho phép ${from}→${to} (actor system)`);
    }
    await repo.insertVoucherEvent({
      voucherId: claimed.id,
      fromStatus: from,
      toStatus: to,
      actorType: "system",
      actorId: "branch-claim-api",
      // Chỉ gắn idempotencyKey vào event ĐẦU TIÊN của chuỗi — cột này có
      // unique index toàn cục, gắn cả 3 event sẽ tự đụng độ ngay trong cùng
      // 1 voucher.
      idempotencyKey: i === 0 ? idempotencyKey : null,
      payload: { reason: "branch_pool_claim", campaign_code: campaign.code, branch_code: input.branchCode, external_ref: input.externalRef },
    });
  }
  await repo.updateVoucherStatus(claimed.id, "ACTIVE");

  return {
    ok: true,
    data: { code: claimed.code, denomination: claimed.denomination, expiresAt, status: "ACTIVE", alreadyClaimed: false },
  };
}
