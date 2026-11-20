import { describe, expect, it, beforeEach } from "vitest";
import {
  allocateCampaign,
  type AllocateRepo,
  type CampaignInfo,
  type SegmentCustomer,
} from "./allocate-campaign";

interface StoredVoucher {
  id: string;
  code: string;
  campaignId: string;
  customerId: string;
  status: string;
}

class FakeAllocateRepo implements AllocateRepo {
  campaigns = new Map<string, CampaignInfo>();
  customers: SegmentCustomer[] = [];
  vouchers: StoredVoucher[] = [];
  events: Array<{ voucherId: string; fromStatus: string; toStatus: string; actorType: string; actorId: string }> = [];
  private nextId = 1;

  addCampaign(c: CampaignInfo) {
    this.campaigns.set(c.id, c);
  }

  async getCampaign(campaignId: string) {
    return this.campaigns.get(campaignId) ?? null;
  }

  async findMatchingCustomers() {
    return this.customers;
  }

  async countAllocatedForCampaign(campaignId: string) {
    return this.vouchers.filter((v) => v.campaignId === campaignId).length;
  }

  async countAllocatedForCustomer(campaignId: string, customerId: string) {
    return this.vouchers.filter((v) => v.campaignId === campaignId && v.customerId === customerId).length;
  }

  async insertVoucher(input: { code: string; campaignId: string; customerId: string }) {
    const id = `voucher-${this.nextId++}`;
    this.vouchers.push({ id, code: input.code, campaignId: input.campaignId, customerId: input.customerId, status: "IMPORTED" });
    return { id, code: input.code };
  }

  async updateVoucherStatus(voucherId: string, status: "ALLOCATED") {
    const v = this.vouchers.find((x) => x.id === voucherId);
    if (v) v.status = status;
  }

  async insertVoucherEvent(input: { voucherId: string; fromStatus: string; toStatus: string; actorType: string; actorId: string }) {
    this.events.push(input);
  }
}

function makeCampaign(overrides: Partial<CampaignInfo> = {}): CampaignInfo {
  return {
    id: "campaign-1",
    code: "SN-VIP-2026-08",
    status: "approved",
    quotaTotal: null,
    maxPerCustomer: 1,
    defaultDenomination: 50_000,
    ...overrides,
  };
}

function makeCustomer(overrides: Partial<SegmentCustomer> = {}): SegmentCustomer {
  return {
    customerId: "KH0001",
    customerPhone: "0900000001",
    customerName: "Nguyen Van A",
    tier: "vip",
    ...overrides,
  };
}

describe("allocateCampaign", () => {
  let repo: FakeAllocateRepo;

  beforeEach(() => {
    repo = new FakeAllocateRepo();
  });

  it("lỗi SEGMENT_FILTER_REQUIRED nếu không truyền tier/rfm_segment nào", async () => {
    const result = await allocateCampaign(repo, { campaignId: "campaign-1", segmentFilter: {}, actorId: "admin-1" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("SEGMENT_FILTER_REQUIRED");
  });

  it("lỗi CAMPAIGN_NOT_FOUND", async () => {
    const result = await allocateCampaign(repo, {
      campaignId: "nope",
      segmentFilter: { tier: ["vip"] },
      actorId: "admin-1",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CAMPAIGN_NOT_FOUND");
  });

  it("lỗi CAMPAIGN_NOT_APPROVED nếu campaign còn draft", async () => {
    repo.addCampaign(makeCampaign({ status: "draft" }));
    const result = await allocateCampaign(repo, {
      campaignId: "campaign-1",
      segmentFilter: { tier: ["vip"] },
      actorId: "admin-1",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CAMPAIGN_NOT_APPROVED");
  });

  it("lỗi DEFAULT_DENOMINATION_NOT_CONFIGURED nếu campaign chưa cấu hình mệnh giá", async () => {
    repo.addCampaign(makeCampaign({ defaultDenomination: null }));
    const result = await allocateCampaign(repo, {
      campaignId: "campaign-1",
      segmentFilter: { tier: ["vip"] },
      actorId: "admin-1",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("DEFAULT_DENOMINATION_NOT_CONFIGURED");
  });

  it("cấp phát thành công: tạo voucher mã = {campaign.code}-{customerId}, status ALLOCATED, đủ event", async () => {
    repo.addCampaign(makeCampaign());
    repo.customers = [makeCustomer()];

    const result = await allocateCampaign(repo, {
      campaignId: "campaign-1",
      segmentFilter: { tier: ["vip"] },
      actorId: "admin-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.allocatedCount).toBe(1);
    expect(result.data.outcomes[0]).toMatchObject({ customerId: "KH0001", ok: true, code: "SN-VIP-2026-08-KH0001" });
    expect(repo.vouchers[0]).toMatchObject({ status: "ALLOCATED" });
    expect(repo.events[0]).toMatchObject({ fromStatus: "IMPORTED", toStatus: "ALLOCATED", actorType: "admin", actorId: "admin-1" });
  });

  it("dừng cấp phát khi hết quota_total, các khách còn lại nhận QUOTA_EXCEEDED", async () => {
    repo.addCampaign(makeCampaign({ quotaTotal: 1 }));
    repo.customers = [makeCustomer({ customerId: "KH0001" }), makeCustomer({ customerId: "KH0002" })];

    const result = await allocateCampaign(repo, {
      campaignId: "campaign-1",
      segmentFilter: { tier: ["vip"] },
      actorId: "admin-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.allocatedCount).toBe(1);
    expect(result.data.outcomes[0]).toMatchObject({ customerId: "KH0001", ok: true });
    expect(result.data.outcomes[1]).toMatchObject({ customerId: "KH0002", ok: false, error: { code: "QUOTA_EXCEEDED" } });
  });

  it("quota_total tính cả voucher đã cấp phát TRƯỚC lần gọi này (không phải chỉ trong request hiện tại)", async () => {
    repo.addCampaign(makeCampaign({ quotaTotal: 1 }));
    repo.vouchers.push({ id: "v0", code: "OLD-0001", campaignId: "campaign-1", customerId: "KH-OLD", status: "ALLOCATED" });
    repo.customers = [makeCustomer({ customerId: "KH0001" })];

    const result = await allocateCampaign(repo, {
      campaignId: "campaign-1",
      segmentFilter: { tier: ["vip"] },
      actorId: "admin-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.allocatedCount).toBe(0);
    expect(result.data.outcomes[0]).toMatchObject({ ok: false, error: { code: "QUOTA_EXCEEDED" } });
  });

  it("khách đã đạt max_per_customer bị bỏ qua với MAX_PER_CUSTOMER_REACHED", async () => {
    repo.addCampaign(makeCampaign({ maxPerCustomer: 1 }));
    repo.vouchers.push({ id: "v0", code: "SN-VIP-2026-08-KH0001", campaignId: "campaign-1", customerId: "KH0001", status: "ALLOCATED" });
    repo.customers = [makeCustomer({ customerId: "KH0001" })];

    const result = await allocateCampaign(repo, {
      campaignId: "campaign-1",
      segmentFilter: { tier: ["vip"] },
      actorId: "admin-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.allocatedCount).toBe(0);
    expect(result.data.outcomes[0]).toMatchObject({ ok: false, error: { code: "MAX_PER_CUSTOMER_REACHED" } });
  });

  it("max_per_customer > 1: mã voucher thứ 2 trở đi có hậu tố số thứ tự", async () => {
    repo.addCampaign(makeCampaign({ maxPerCustomer: 2 }));
    repo.vouchers.push({ id: "v0", code: "SN-VIP-2026-08-KH0001", campaignId: "campaign-1", customerId: "KH0001", status: "ALLOCATED" });
    repo.customers = [makeCustomer({ customerId: "KH0001" })];

    const result = await allocateCampaign(repo, {
      campaignId: "campaign-1",
      segmentFilter: { tier: ["vip"] },
      actorId: "admin-1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.outcomes[0]).toMatchObject({ ok: true, code: "SN-VIP-2026-08-KH0001-2" });
  });

  it("gọi lại allocate lần 2 cho cùng segment không tạo voucher trùng (idempotent qua max_per_customer)", async () => {
    repo.addCampaign(makeCampaign());
    repo.customers = [makeCustomer()];

    const first = await allocateCampaign(repo, { campaignId: "campaign-1", segmentFilter: { tier: ["vip"] }, actorId: "admin-1" });
    expect(first.ok).toBe(true);

    const second = await allocateCampaign(repo, { campaignId: "campaign-1", segmentFilter: { tier: ["vip"] }, actorId: "admin-1" });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.allocatedCount).toBe(0);
    expect(second.data.outcomes[0]).toMatchObject({ ok: false, error: { code: "MAX_PER_CUSTOMER_REACHED" } });
    expect(repo.vouchers).toHaveLength(1); // không tạo thêm
  });

  it("nhiều khách độc lập trong 1 lần gọi, không khách nào chặn khách khác", async () => {
    repo.addCampaign(makeCampaign());
    repo.customers = [makeCustomer({ customerId: "KH0001" }), makeCustomer({ customerId: "KH0002" }), makeCustomer({ customerId: "KH0003" })];

    const result = await allocateCampaign(repo, { campaignId: "campaign-1", segmentFilter: { tier: ["vip"] }, actorId: "admin-1" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.allocatedCount).toBe(3);
    expect(repo.vouchers.map((v) => v.code)).toEqual([
      "SN-VIP-2026-08-KH0001",
      "SN-VIP-2026-08-KH0002",
      "SN-VIP-2026-08-KH0003",
    ]);
  });
});
