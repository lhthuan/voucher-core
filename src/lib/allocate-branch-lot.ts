// Orchestrator thuần cho POST /api/v1/campaigns/:id/branch-lots (ngoài SPEC
// gốc, quyết định 2026-07-31, phase 5 — Mode 2 "cấp lô voucher cho cụm chi
// nhánh"). Lấy 1 phần pool đã sinh qua prize-tiers (xem generate-prize-
// tiers.ts) và "gán" cho 1 tập chi nhánh — chi nhánh sau đó tự rút mã qua
// POST /api/v1/branches/claim (xem claim-branch-voucher.ts).
//
// "Cụm" = các chi nhánh cùng am_name, resolve tại THỜI ĐIỂM cấp lô rồi chụp
// ảnh (snapshot) vào branch_voucher_lots.branch_codes — KHÔNG live-join với
// bảng branches, nên chi nhánh đổi AM sau này không ảnh hưởng lô đã cấp.
//
// Không fail cứng nếu pool không đủ số lượng yêu cầu — cấp phần có, báo rõ
// requested/allocated (giống pattern allocate-campaign.ts).
export interface CampaignInfo {
  id: string;
  code: string;
  distributionMode: string;
}

export interface AllocateBranchLotRepo {
  getCampaign(campaignId: string): Promise<CampaignInfo | null>;
  // amName -> mã các chi nhánh ACTIVE thuộc AM đó. Mảng rỗng = không có chi
  // nhánh nào (AM không tồn tại hoặc không còn chi nhánh active nào).
  resolveBranchCodesByAmName(amName: string): Promise<string[]>;
  // Lọc danh sách branchCodes chỉ định thẳng, chỉ giữ mã ACTIVE và tồn tại.
  validateBranchCodes(codes: string[]): Promise<string[]>;
  // Lấy tối đa `limit` id voucher IMPORTED, đúng campaign+prefix, CHƯA
  // thuộc lô nào (branch_lot_id IS NULL). Route layer chịu trách nhiệm khoá
  // dòng (FOR UPDATE) — module này không biết cơ chế khoá.
  findAvailablePoolVoucherIds(campaignId: string, codePrefix: string, limit: number): Promise<string[]>;
  insertLot(input: {
    campaignId: string;
    codePrefix: string;
    branchCodes: string[];
    quantity: number;
    createdBy: string;
  }): Promise<{ id: string }>;
  assignVouchersToLot(voucherIds: string[], lotId: string): Promise<void>;
}

export interface AllocateBranchLotInput {
  campaignId: string;
  codePrefix: string;
  quantity: number;
  amName?: string;
  branchCodes?: string[];
  actorId: string;
}

export interface AllocateBranchLotOutput {
  lotId: string;
  branchCodes: string[];
  requested: number;
  allocated: number;
}

export type AllocateBranchLotError =
  | { code: "CAMPAIGN_NOT_FOUND"; message: string }
  | { code: "CAMPAIGN_MODE_MISMATCH"; message: string }
  | { code: "BRANCH_TARGET_REQUIRED"; message: string }
  | { code: "NO_BRANCHES_MATCHED"; message: string };

export type AllocateBranchLotResult =
  | { ok: true; data: AllocateBranchLotOutput }
  | { ok: false; error: AllocateBranchLotError };

export async function allocateBranchLot(
  repo: AllocateBranchLotRepo,
  input: AllocateBranchLotInput,
): Promise<AllocateBranchLotResult> {
  const campaign = await repo.getCampaign(input.campaignId);
  if (!campaign) {
    return { ok: false, error: { code: "CAMPAIGN_NOT_FOUND", message: `Không tìm thấy campaign ${input.campaignId}` } };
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

  if (!input.amName && (!input.branchCodes || input.branchCodes.length === 0)) {
    return {
      ok: false,
      error: { code: "BRANCH_TARGET_REQUIRED", message: "Phải truyền am_name hoặc branch_codes để xác định cụm nhận lô" },
    };
  }

  const targetCodes = input.amName
    ? await repo.resolveBranchCodesByAmName(input.amName)
    : await repo.validateBranchCodes(input.branchCodes!);

  if (targetCodes.length === 0) {
    return {
      ok: false,
      error: { code: "NO_BRANCHES_MATCHED", message: "Không tìm thấy chi nhánh nào đang hoạt động khớp yêu cầu" },
    };
  }

  const voucherIds = await repo.findAvailablePoolVoucherIds(campaign.id, input.codePrefix, input.quantity);

  const lot = await repo.insertLot({
    campaignId: campaign.id,
    codePrefix: input.codePrefix,
    branchCodes: targetCodes,
    quantity: voucherIds.length,
    createdBy: input.actorId,
  });

  if (voucherIds.length > 0) {
    await repo.assignVouchersToLot(voucherIds, lot.id);
  }

  return {
    ok: true,
    data: { lotId: lot.id, branchCodes: targetCodes, requested: input.quantity, allocated: voucherIds.length },
  };
}
