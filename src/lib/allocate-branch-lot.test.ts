import { describe, expect, it, beforeEach } from "vitest";
import { allocateBranchLot, type AllocateBranchLotRepo, type CampaignInfo } from "./allocate-branch-lot";

class FakeAllocateBranchLotRepo implements AllocateBranchLotRepo {
  campaign: CampaignInfo | null = { id: "campaign-1", code: "MODE2-TEST", distributionMode: "branch_pool" };
  branchesByAm = new Map<string, string[]>();
  activeBranchCodes = new Set<string>();
  poolVoucherIds: string[] = []; // mã còn trống, chưa gán lô nào
  lots: Array<{ id: string; campaignId: string; codePrefix: string; branchCodes: string[]; quantity: number; createdBy: string }> = [];
  assignments: Array<{ voucherId: string; lotId: string }> = [];
  private nextId = 1;

  async getCampaign(campaignId: string) {
    return this.campaign && this.campaign.id === campaignId ? this.campaign : null;
  }

  async resolveBranchCodesByAmName(amName: string) {
    return this.branchesByAm.get(amName) ?? [];
  }

  async validateBranchCodes(codes: string[]) {
    return codes.filter((c) => this.activeBranchCodes.has(c));
  }

  async findAvailablePoolVoucherIds(_campaignId: string, _codePrefix: string, limit: number) {
    return this.poolVoucherIds.slice(0, limit);
  }

  async insertLot(input: { campaignId: string; codePrefix: string; branchCodes: string[]; quantity: number; createdBy: string }) {
    const id = `lot-${this.nextId++}`;
    this.lots.push({ id, ...input });
    return { id };
  }

  async assignVouchersToLot(voucherIds: string[], lotId: string) {
    for (const voucherId of voucherIds) {
      this.assignments.push({ voucherId, lotId });
      this.poolVoucherIds = this.poolVoucherIds.filter((v) => v !== voucherId);
    }
  }
}

function baseInput(overrides: Partial<Parameters<typeof allocateBranchLot>[1]> = {}) {
  return {
    campaignId: "campaign-1",
    codePrefix: "BR38-",
    quantity: 5,
    actorId: "admin-1",
    ...overrides,
  };
}

describe("allocateBranchLot", () => {
  let repo: FakeAllocateBranchLotRepo;

  beforeEach(() => {
    repo = new FakeAllocateBranchLotRepo();
  });

  it("lỗi CAMPAIGN_NOT_FOUND", async () => {
    const result = await allocateBranchLot(repo, baseInput({ campaignId: "nope", amName: "AM1" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CAMPAIGN_NOT_FOUND");
  });

  it("lỗi CAMPAIGN_MODE_MISMATCH nếu campaign không phải branch_pool", async () => {
    repo.campaign = { id: "campaign-1", code: "MODE2-TEST", distributionMode: "direct" };
    const result = await allocateBranchLot(repo, baseInput({ amName: "AM1" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CAMPAIGN_MODE_MISMATCH");
  });

  it("lỗi BRANCH_TARGET_REQUIRED nếu không truyền am_name lẫn branch_codes", async () => {
    const result = await allocateBranchLot(repo, baseInput());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("BRANCH_TARGET_REQUIRED");
  });

  it("lỗi NO_BRANCHES_MATCHED nếu am_name không khớp chi nhánh active nào", async () => {
    const result = await allocateBranchLot(repo, baseInput({ amName: "AM-KHONG-TON-TAI" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NO_BRANCHES_MATCHED");
  });

  it("cấp lô thành công theo am_name, resolve đúng danh sách chi nhánh", async () => {
    repo.branchesByAm.set("AM Can Tho", ["CT01", "CT02", "CT03"]);
    repo.poolVoucherIds = ["v1", "v2", "v3", "v4", "v5"];

    const result = await allocateBranchLot(repo, baseInput({ amName: "AM Can Tho", quantity: 5 }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ branchCodes: ["CT01", "CT02", "CT03"], requested: 5, allocated: 5 });
    expect(repo.lots[0]).toMatchObject({ campaignId: "campaign-1", codePrefix: "BR38-", branchCodes: ["CT01", "CT02", "CT03"], quantity: 5 });
    expect(repo.assignments).toHaveLength(5);
  });

  it("cấp lô theo branch_codes chỉ định thẳng, lọc bỏ mã không active", async () => {
    repo.activeBranchCodes = new Set(["CT01", "CT02"]);
    repo.poolVoucherIds = ["v1", "v2"];

    const result = await allocateBranchLot(repo, baseInput({ branchCodes: ["CT01", "CT02", "CT99-INACTIVE"], quantity: 2 }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.branchCodes).toEqual(["CT01", "CT02"]);
  });

  it("pool không đủ số lượng: cấp PHẦN CÓ, KHÔNG fail cứng, báo đúng requested/allocated", async () => {
    repo.branchesByAm.set("AM Can Tho", ["CT01"]);
    repo.poolVoucherIds = ["v1", "v2"]; // chỉ còn 2, yêu cầu 5

    const result = await allocateBranchLot(repo, baseInput({ amName: "AM Can Tho", quantity: 5 }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ requested: 5, allocated: 2 });
    expect(repo.lots[0].quantity).toBe(2);
  });

  it("pool rỗng: vẫn tạo lô (quantity=0), không lỗi cứng", async () => {
    repo.branchesByAm.set("AM Can Tho", ["CT01"]);
    repo.poolVoucherIds = [];

    const result = await allocateBranchLot(repo, baseInput({ amName: "AM Can Tho", quantity: 5 }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.allocated).toBe(0);
    expect(repo.assignments).toHaveLength(0);
  });
});
