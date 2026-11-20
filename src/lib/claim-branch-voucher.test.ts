import { describe, expect, it, beforeEach } from "vitest";
import { claimBranchVoucher, type ClaimBranchVoucherRepo, type CampaignInfo } from "./claim-branch-voucher";

interface StoredVoucher {
  id: string;
  code: string;
  denomination: number;
  branchCodes: string[]; // các chi nhánh thuộc lô chứa mã này (giả lập join qua lot)
  status: string;
  customerId: string | null;
  customerPhone: string | null;
  expiresAt: Date | null;
}

class FakeClaimBranchVoucherRepo implements ClaimBranchVoucherRepo {
  campaigns = new Map<string, CampaignInfo>(); // key = code
  branches = new Set<string>(["CT01", "CT02"]);
  lotsForBranch = new Map<string, boolean>(); // branchCode -> có lô hay không
  pool: StoredVoucher[] = [];
  claimsByKey = new Map<string, { voucherId: string }>();
  events: Array<{ voucherId: string; fromStatus: string; toStatus: string; idempotencyKey: string | null }> = [];

  addCampaign(c: CampaignInfo) {
    this.campaigns.set(c.code, c);
  }

  async getCampaignByCode(code: string) {
    return this.campaigns.get(code) ?? null;
  }

  async branchExists(branchCode: string) {
    return this.branches.has(branchCode);
  }

  async findExistingClaim(idempotencyKey: string) {
    const claim = this.claimsByKey.get(idempotencyKey);
    if (!claim) return null;
    const v = this.pool.find((x) => x.id === claim.voucherId)!;
    return { code: v.code, denomination: v.denomination, expiresAt: v.expiresAt };
  }

  async hasAnyLotForBranch(_campaignId: string, branchCode: string) {
    return this.lotsForBranch.get(branchCode) ?? false;
  }

  async claimPoolVoucher(_campaignId: string, branchCode: string) {
    const v = this.pool.find((x) => x.status === "IMPORTED" && x.branchCodes.includes(branchCode));
    return v ? { id: v.id, code: v.code, denomination: v.denomination } : null;
  }

  async assignClaimedVoucher(voucherId: string, input: { customerId: string | null; customerPhone: string | null; expiresAt: Date }) {
    const v = this.pool.find((x) => x.id === voucherId);
    if (v) {
      v.customerId = input.customerId;
      v.customerPhone = input.customerPhone;
      v.expiresAt = input.expiresAt;
    }
  }

  async updateVoucherStatus(voucherId: string, status: "ACTIVE") {
    const v = this.pool.find((x) => x.id === voucherId);
    if (v) v.status = status;
  }

  async insertVoucherEvent(input: { voucherId: string; fromStatus: string; toStatus: string; idempotencyKey: string | null }) {
    this.events.push(input);
    if (input.idempotencyKey) {
      this.claimsByKey.set(input.idempotencyKey, { voucherId: input.voucherId });
    }
  }
}

function makeCampaign(overrides: Partial<CampaignInfo> = {}): CampaignInfo {
  return {
    id: "campaign-1",
    code: "MODE2-TEST",
    distributionMode: "branch_pool",
    requireCustomerIdAtClaim: false,
    defaultValidityDays: 14,
    ...overrides,
  };
}

const now = new Date("2026-08-01T00:00:00Z");

describe("claimBranchVoucher", () => {
  let repo: FakeClaimBranchVoucherRepo;

  beforeEach(() => {
    repo = new FakeClaimBranchVoucherRepo();
  });

  it("lỗi CAMPAIGN_NOT_FOUND", async () => {
    const result = await claimBranchVoucher(repo, { campaignCode: "NOPE", branchCode: "CT01", externalRef: "INV1" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CAMPAIGN_NOT_FOUND");
  });

  it("lỗi CAMPAIGN_MODE_MISMATCH nếu campaign không phải branch_pool", async () => {
    repo.addCampaign(makeCampaign({ distributionMode: "direct" }));
    const result = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT01", externalRef: "INV1" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CAMPAIGN_MODE_MISMATCH");
  });

  it("lỗi CONFIG_MISSING nếu thiếu default_validity_days", async () => {
    repo.addCampaign(makeCampaign({ defaultValidityDays: null }));
    const result = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT01", externalRef: "INV1" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CONFIG_MISSING");
  });

  it("lỗi BRANCH_NOT_FOUND nếu chi nhánh không tồn tại/không active", async () => {
    repo.addCampaign(makeCampaign());
    const result = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT99", externalRef: "INV1" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("BRANCH_NOT_FOUND");
  });

  it("lỗi CUSTOMER_ID_REQUIRED khi campaign bắt buộc mà thiếu cả customerId lẫn phone", async () => {
    repo.addCampaign(makeCampaign({ requireCustomerIdAtClaim: true }));
    repo.lotsForBranch.set("CT01", true);
    const result = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT01", externalRef: "INV1" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CUSTOMER_ID_REQUIRED");
  });

  it("lỗi NO_LOT_ALLOCATED nếu chi nhánh chưa từng được cấp lô nào", async () => {
    repo.addCampaign(makeCampaign());
    const result = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT01", externalRef: "INV1" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NO_LOT_ALLOCATED");
  });

  it("lỗi LOT_SOLD_OUT nếu có lô nhưng hết mã", async () => {
    repo.addCampaign(makeCampaign());
    repo.lotsForBranch.set("CT01", true);
    const result = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT01", externalRef: "INV1" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("LOT_SOLD_OUT");
  });

  it("rút mã thành công: ACTIVE ngay, đủ 3 event, chỉ event đầu mang idempotencyKey", async () => {
    repo.addCampaign(makeCampaign());
    repo.lotsForBranch.set("CT01", true);
    repo.pool.push({ id: "v1", code: "BR38-AAAAA", denomination: 38_000, branchCodes: ["CT01"], status: "IMPORTED", customerId: null, customerPhone: null, expiresAt: null });

    const result = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT01", externalRef: "INV1" }, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ code: "BR38-AAAAA", denomination: 38_000, status: "ACTIVE", alreadyClaimed: false });
    expect(result.data.expiresAt.getTime()).toBe(now.getTime() + 14 * 24 * 60 * 60 * 1000);
    expect(repo.pool[0].status).toBe("ACTIVE");
    expect(repo.events).toHaveLength(3);
    expect(repo.events.map((e) => e.idempotencyKey)).toEqual(["branch-claim:campaign-1:CT01:INV1", null, null]);
  });

  it("2 chi nhánh CÙNG cụm rút mã cùng lúc nhận mã KHÁC NHAU (dùng chung pool)", async () => {
    repo.addCampaign(makeCampaign());
    repo.lotsForBranch.set("CT01", true);
    repo.lotsForBranch.set("CT02", true);
    repo.pool.push(
      { id: "v1", code: "BR38-AAAAA", denomination: 38_000, branchCodes: ["CT01", "CT02"], status: "IMPORTED", customerId: null, customerPhone: null, expiresAt: null },
      { id: "v2", code: "BR38-BBBBB", denomination: 38_000, branchCodes: ["CT01", "CT02"], status: "IMPORTED", customerId: null, customerPhone: null, expiresAt: null },
    );

    const first = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT01", externalRef: "INV1" }, now);
    const second = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT02", externalRef: "INV2" }, now);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.data.code).not.toBe(second.data.code);
  });

  it("idempotent: gọi lại đúng external_ref trả lại đúng mã cũ, không rút thêm", async () => {
    repo.addCampaign(makeCampaign());
    repo.lotsForBranch.set("CT01", true);
    repo.pool.push(
      { id: "v1", code: "BR38-AAAAA", denomination: 38_000, branchCodes: ["CT01"], status: "IMPORTED", customerId: null, customerPhone: null, expiresAt: null },
      { id: "v2", code: "BR38-BBBBB", denomination: 38_000, branchCodes: ["CT01"], status: "IMPORTED", customerId: null, customerPhone: null, expiresAt: null },
    );

    const first = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT01", externalRef: "INV1" }, now);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT01", externalRef: "INV1" }, now);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.code).toBe(first.data.code);
    expect(second.data.alreadyClaimed).toBe(true);
    // mã v2 vẫn còn nguyên trong pool, không bị rút nhầm
    expect(repo.pool.find((v) => v.id === "v2")!.status).toBe("IMPORTED");
  });

  it("gắn đúng customerId/customerPhone khi được truyền (vô danh cho phép nếu KHÔNG bắt buộc)", async () => {
    repo.addCampaign(makeCampaign({ requireCustomerIdAtClaim: false }));
    repo.lotsForBranch.set("CT01", true);
    repo.pool.push({ id: "v1", code: "BR38-AAAAA", denomination: 38_000, branchCodes: ["CT01"], status: "IMPORTED", customerId: null, customerPhone: null, expiresAt: null });

    const result = await claimBranchVoucher(repo, { campaignCode: "MODE2-TEST", branchCode: "CT01", externalRef: "INV1" }, now);
    expect(result.ok).toBe(true);
    expect(repo.pool[0].customerId).toBeNull();
    expect(repo.pool[0].customerPhone).toBeNull();
  });
});
