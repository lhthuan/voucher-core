import { describe, expect, it, beforeEach } from "vitest";
import { generatePrizeTiers, type PrizeTierRepo } from "./generate-prize-tiers";

interface StoredTier {
  campaignId: string;
  codePrefix: string;
  denomination: number;
  quantityTotal: number;
  requiresCustomerId: boolean;
  oddsWeight: number | null;
  minBasketValue: number | null;
}

class FakePrizeTierRepo implements PrizeTierRepo {
  campaign: { id: string; code: string; type: string } | null = {
    id: "campaign-1",
    code: "LUCKYSPIN-0826",
    type: "game",
  };
  allCodes = new Set<string>();
  prizeTiers: StoredTier[] = [];
  insertedVouchers: Array<{ campaignId: string; denomination: number; code: string; minBasketValue: number | null }> = [];

  async getCampaign(campaignId: string) {
    if (!this.campaign || this.campaign.id !== campaignId) return null;
    return this.campaign;
  }

  async listExistingCodesWithPrefix(prefix: string) {
    return new Set([...this.allCodes].filter((c) => c.startsWith(prefix)));
  }

  async findConflictingPrefix(campaignId: string, codePrefix: string) {
    return this.prizeTiers.find((t) => t.campaignId === campaignId &&
      (t.codePrefix.startsWith(codePrefix) || codePrefix.startsWith(t.codePrefix)))?.codePrefix ?? null;
  }

  async insertPrizeTier(input: StoredTier) {
    this.prizeTiers.push(input);
    return { id: `tier-${this.prizeTiers.length}` };
  }

  async insertVouchersBatch(input: { campaignId: string; denomination: number; codes: string[]; minBasketValue: number | null }) {
    for (const code of input.codes) {
      this.allCodes.add(code);
      this.insertedVouchers.push({ campaignId: input.campaignId, denomination: input.denomination, code, minBasketValue: input.minBasketValue });
    }
    return input.codes.length;
  }
}

describe("generatePrizeTiers", () => {
  let repo: FakePrizeTierRepo;

  beforeEach(() => {
    repo = new FakePrizeTierRepo();
  });

  it("lỗi TIERS_REQUIRED nếu không khai báo tier nào", async () => {
    const result = await generatePrizeTiers(repo, { campaignId: "campaign-1", tiers: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("TIERS_REQUIRED");
  });

  it("lỗi CAMPAIGN_NOT_FOUND", async () => {
    const result = await generatePrizeTiers(repo, {
      campaignId: "nope",
      tiers: [{ codePrefix: "DD38-", denomination: 38_000, quantity: 5 }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CAMPAIGN_NOT_FOUND");
  });

  it("phổ quát hoá (2026-07-31): campaign KHÔNG phải game/event vẫn khai báo tier được", async () => {
    repo.campaign = { id: "campaign-1", code: "SN-BDAY", type: "birthday" };
    const result = await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [{ codePrefix: "DD38-", denomination: 38_000, quantity: 5 }],
    });
    expect(result.ok).toBe(true);
  });

  it("lỗi DUPLICATE_PREFIX nếu 2 tier trong cùng lần gọi trùng prefix", async () => {
    const result = await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [
        { codePrefix: "DD38-", denomination: 38_000, quantity: 5 },
        { codePrefix: "DD38-", denomination: 68_000, quantity: 5 },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("DUPLICATE_PREFIX");
  });

  it("lỗi DUPLICATE_PREFIX nếu prefix đã khai báo ở LẦN GỌI TRƯỚC (không chỉ trong cùng request)", async () => {
    const first = await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [{ codePrefix: "DD38-", denomination: 38_000, quantity: 5 }],
    });
    expect(first.ok).toBe(true);

    const second = await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [{ codePrefix: "DD38-", denomination: 38_000, quantity: 3 }],
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe("DUPLICATE_PREFIX");
  });

  it("không lưu dòng nào nếu một dòng phía sau trùng prefix đã có", async () => {
    await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [{ codePrefix: "DD68-", denomination: 68_000, quantity: 0 }],
    });
    const result = await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [
        { codePrefix: "DD38-", denomination: 38_000, quantity: 2 },
        { codePrefix: "DD68-", denomination: 68_000, quantity: 0 },
      ],
    });
    expect(result.ok).toBe(false);
    expect(repo.prizeTiers.map((tier) => tier.codePrefix)).toEqual(["DD68-"]);
    expect(repo.insertedVouchers).toHaveLength(0);
  });

  it("từ chối đầu mã chồng lấn để một voucher không thuộc hai nhóm", async () => {
    const result = await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [
        { codePrefix: "DD-", denomination: 38_000, quantity: 0 },
        { codePrefix: "DD-68-", denomination: 68_000, quantity: 0 },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("OVERLAPPING_PREFIX");
    expect(repo.prizeTiers).toHaveLength(0);
  });

  it("từ chối đầu mã chồng lấn với nhóm đã lưu trước đó", async () => {
    await generatePrizeTiers(repo, { campaignId: "campaign-1", tiers: [{ codePrefix: "DD38-", denomination: 38_000, quantity: 0 }] });
    const result = await generatePrizeTiers(repo, { campaignId: "campaign-1", tiers: [{ codePrefix: "DD", denomination: 50_000, quantity: 0 }] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("OVERLAPPING_PREFIX");
    expect(repo.prizeTiers).toHaveLength(1);
  });

  it("sinh đúng số lượng mã cho từng tier, đúng prefix, đúng mệnh giá, không trùng nhau", async () => {
    const result = await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [
        { codePrefix: "DD38-", denomination: 38_000, quantity: 50 },
        { codePrefix: "DD68-", denomination: 68_000, quantity: 30 },
        { codePrefix: "DD88-", denomination: 88_000, quantity: 10 },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.outcomes).toEqual([
      { codePrefix: "DD38-", denomination: 38_000, requested: 50, generated: 50 },
      { codePrefix: "DD68-", denomination: 68_000, requested: 30, generated: 30 },
      { codePrefix: "DD88-", denomination: 88_000, requested: 10, generated: 10 },
    ]);

    expect(repo.insertedVouchers).toHaveLength(90);
    const codes = repo.insertedVouchers.map((v) => v.code);
    expect(new Set(codes).size).toBe(90); // không trùng mã nào

    const dd38 = repo.insertedVouchers.filter((v) => v.code.startsWith("DD38-"));
    expect(dd38).toHaveLength(50);
    expect(dd38.every((v) => v.denomination === 38_000)).toBe(true);
    expect(dd38.every((v) => /^DD38-[A-Z0-9]{5}$/.test(v.code))).toBe(true);

    expect(repo.prizeTiers).toHaveLength(3);
    expect(repo.prizeTiers[0]).toMatchObject({
      campaignId: "campaign-1",
      codePrefix: "DD38-",
      denomination: 38_000,
      quantityTotal: 50,
      requiresCustomerId: false,
      oddsWeight: null,
    });
  });

  it("giữ đúng requiresCustomerId/oddsWeight khi được truyền", async () => {
    const result = await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [{ codePrefix: "DD38-", denomination: 38_000, quantity: 2, requiresCustomerId: true, oddsWeight: 30 }],
    });
    expect(result.ok).toBe(true);
    expect(repo.prizeTiers[0]).toMatchObject({ requiresCustomerId: true, oddsWeight: 30 });
  });

  it("giữ đúng minBasketValue RIÊNG theo từng tier, stamp vào mã vừa sinh của đúng tier đó", async () => {
    const result = await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [
        { codePrefix: "DD38-", denomination: 38_000, quantity: 2, minBasketValue: 200_000 },
        { codePrefix: "DD88-", denomination: 88_000, quantity: 2, minBasketValue: 500_000 },
      ],
    });
    expect(result.ok).toBe(true);
    expect(repo.prizeTiers[0]).toMatchObject({ codePrefix: "DD38-", minBasketValue: 200_000 });
    expect(repo.prizeTiers[1]).toMatchObject({ codePrefix: "DD88-", minBasketValue: 500_000 });
    expect(repo.insertedVouchers.filter((v) => v.code.startsWith("DD38-")).every((v) => v.minBasketValue === 200_000)).toBe(true);
    expect(repo.insertedVouchers.filter((v) => v.code.startsWith("DD88-")).every((v) => v.minBasketValue === 500_000)).toBe(true);
  });

  it("không sinh mã trùng với mã đã tồn tại sẵn trong DB cùng prefix", async () => {
    repo.allCodes.add("DD38-AAAAA");
    const result = await generatePrizeTiers(repo, {
      campaignId: "campaign-1",
      tiers: [{ codePrefix: "DD38-", denomination: 38_000, quantity: 20 }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const codes = repo.insertedVouchers.map((v) => v.code);
    expect(codes).not.toContain("DD38-AAAAA");
    expect(codes).toHaveLength(20);
  });
});
