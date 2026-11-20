import { describe, expect, it, beforeEach } from "vitest";
import { issueVoucher, type IssueRepo, type CampaignInfo, type ExistingVoucher } from "./issue-voucher";
import { KvRateLimiter } from "./rate-limiter";
import { InMemoryKVStore } from "./kv-store";
import type { GameRuleConfig } from "./game-rule-check";

interface StoredVoucher {
  id: string;
  code: string;
  campaignId: string;
  denomination: number;
  customerPhone: string | null;
  customerName: string | null;
  customerExtra: unknown | null;
  expiresAt: Date | null;
  status: string;
}

interface StoredTier {
  campaignId: string;
  codePrefix: string;
  denomination: number;
  oddsWeight: number;
}

interface StoredEvent {
  voucherId: string;
  fromStatus: string;
  toStatus: string;
  actorType: string;
  idempotencyKey: string | null;
}

class FakeIssueRepo implements IssueRepo {
  campaigns = new Map<string, CampaignInfo>(); // key = code
  blacklisted = new Set<string>();
  vouchers: StoredVoucher[] = [];
  tiers: StoredTier[] = [];
  events: StoredEvent[] = [];
  attemptKeys = new Map<string, string>(); // idempotencyKey -> voucherId
  gameRules = new Map<string, GameRuleConfig>(); // key = id
  // Test helper: đếm lượt Game Rule TỰ ĐẶT trực tiếp (không suy từ vouchers)
  // — logic đếm THẬT (query vouchers theo campaign_id IN (...) + ngày) chỉ
  // verify thật trên Neon (route layer), fake này chỉ cần kiểm tra issueVoucher()
  // GỌI ĐÚNG checkGameRule với số liệu cho trước.
  gameRulePlaysToday = new Map<string, number>(); // key = `${gameRuleId}:${phone}`
  gameRulePlaysTotal = new Map<string, number>();
  private nextId = 1;

  addCampaign(c: CampaignInfo) {
    this.campaigns.set(c.code, c);
  }

  addGameRule(rule: GameRuleConfig) {
    this.gameRules.set(rule.id, rule);
  }

  setGameRulePlays(gameRuleId: string, phone: string, input: { today?: number; total?: number }) {
    if (input.today !== undefined) this.gameRulePlaysToday.set(`${gameRuleId}:${phone}`, input.today);
    if (input.total !== undefined) this.gameRulePlaysTotal.set(`${gameRuleId}:${phone}`, input.total);
  }

  async getGameRule(gameRuleId: string) {
    return this.gameRules.get(gameRuleId) ?? null;
  }

  async countGameRulePlaysToday(gameRuleId: string, phone: string) {
    return this.gameRulePlaysToday.get(`${gameRuleId}:${phone}`) ?? 0;
  }

  async countGameRulePlaysTotal(gameRuleId: string, phone: string) {
    return this.gameRulePlaysTotal.get(`${gameRuleId}:${phone}`) ?? 0;
  }

  addTier(campaignId: string, codePrefix: string, denomination: number, oddsWeight: number) {
    this.tiers.push({ campaignId, codePrefix, denomination, oddsWeight });
  }

  // Test helper: giả lập pool đã sinh sẵn qua generate-prize-tiers.ts —
  // voucher IMPORTED, chưa gán khách hàng.
  addPoolVoucher(campaignId: string, code: string, denomination: number) {
    const id = `voucher-${this.nextId++}`;
    this.vouchers.push({
      id,
      code,
      campaignId,
      denomination,
      customerPhone: null,
      customerName: null,
      customerExtra: null,
      expiresAt: null,
      status: "IMPORTED",
    });
    return id;
  }

  async getCampaignByCode(code: string) {
    return this.campaigns.get(code) ?? null;
  }

  async codeExists(code: string) {
    return this.vouchers.some((v) => v.code === code);
  }

  async isPhoneBlacklisted(phone: string) {
    return this.blacklisted.has(phone);
  }

  async findExistingVoucher(campaignId: string, phone: string): Promise<ExistingVoucher | null> {
    const v = this.vouchers.find((x) => x.campaignId === campaignId && x.customerPhone === phone);
    return v ? { code: v.code, denomination: v.denomination, expiresAt: v.expiresAt } : null;
  }

  async findVoucherByAttemptKey(key: string): Promise<ExistingVoucher | null> {
    const voucherId = this.attemptKeys.get(key);
    if (!voucherId) return null;
    const v = this.vouchers.find((x) => x.id === voucherId);
    return v ? { code: v.code, denomination: v.denomination, expiresAt: v.expiresAt } : null;
  }

  async countIssuedForCustomer(campaignId: string, phone: string) {
    return this.vouchers.filter((v) => v.campaignId === campaignId && v.customerPhone === phone).length;
  }

  async countAllocatedForCampaign(campaignId: string) {
    return this.vouchers.filter((v) => v.campaignId === campaignId).length;
  }

  async insertVoucher(input: {
    code: string;
    campaignId: string;
    denomination: number;
    customerPhone: string;
    customerName: string;
    customerExtra: unknown | null;
    expiresAt: Date;
  }) {
    const id = `voucher-${this.nextId++}`;
    this.vouchers.push({
      id,
      code: input.code,
      campaignId: input.campaignId,
      denomination: input.denomination,
      customerPhone: input.customerPhone,
      customerName: input.customerName,
      customerExtra: input.customerExtra,
      expiresAt: input.expiresAt,
      status: "IMPORTED",
    });
    return { id, code: input.code };
  }

  async claimPoolVoucher(campaignId: string, denomination: number) {
    const v = this.vouchers.find(
      (x) => x.campaignId === campaignId && x.denomination === denomination && x.status === "IMPORTED" && x.customerPhone === null,
    );
    return v ? { id: v.id, code: v.code, denomination: v.denomination } : null;
  }

  async listWeightedTierStates(campaignId: string) {
    return this.tiers
      .filter((t) => t.campaignId === campaignId)
      .map((t) => ({
        codePrefix: t.codePrefix,
        denomination: t.denomination,
        oddsWeight: t.oddsWeight,
        remaining: this.vouchers.filter(
          (v) => v.campaignId === campaignId && v.code.startsWith(t.codePrefix) && v.status === "IMPORTED" && v.customerPhone === null,
        ).length,
      }));
  }

  async claimPoolVoucherByPrefix(campaignId: string, codePrefix: string) {
    const v = this.vouchers.find(
      (x) => x.campaignId === campaignId && x.code.startsWith(codePrefix) && x.status === "IMPORTED" && x.customerPhone === null,
    );
    return v ? { id: v.id, code: v.code, denomination: v.denomination } : null;
  }

  async assignClaimedVoucher(
    voucherId: string,
    input: { customerPhone: string; customerName: string; customerExtra: unknown | null; sentAt: Date; expiresAt: Date },
  ) {
    const v = this.vouchers.find((x) => x.id === voucherId);
    if (v) {
      v.customerPhone = input.customerPhone;
      v.customerName = input.customerName;
      v.customerExtra = input.customerExtra;
      v.expiresAt = input.expiresAt;
    }
  }

  async updateVoucherStatus(voucherId: string, status: "ACTIVE") {
    const v = this.vouchers.find((x) => x.id === voucherId);
    if (v) v.status = status;
  }

  async insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: string;
    toStatus: string;
    actorType: string;
    idempotencyKey: string | null;
  }) {
    this.events.push(input);
    if (input.idempotencyKey) {
      this.attemptKeys.set(input.idempotencyKey, input.voucherId);
    }
  }
}

function makeCampaign(overrides: Partial<CampaignInfo> = {}): CampaignInfo {
  return {
    id: "campaign-1",
    code: "GAME-TET-2026",
    type: "game",
    status: "approved",
    quotaTotal: null,
    defaultDenomination: 20_000,
    defaultValidityDays: 3,
    distributionMode: "direct",
    maxPerCustomer: 1,
    gameRuleId: null,
    ...overrides,
  };
}

const now = new Date("2026-07-15T00:00:00Z");

describe("issueVoucher", () => {
  let repo: FakeIssueRepo;
  let rateLimiter: KvRateLimiter;

  beforeEach(() => {
    repo = new FakeIssueRepo();
    rateLimiter = new KvRateLimiter(new InMemoryKVStore());
  });

  it("lỗi CAMPAIGN_NOT_FOUND", async () => {
    const result = await issueVoucher(repo, rateLimiter, { campaignCode: "NOPE", phone: "h1", customerName: "Test User" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CAMPAIGN_NOT_FOUND");
  });

  it("lỗi CAMPAIGN_TYPE_MISMATCH nếu campaign không phải game/event", async () => {
    repo.addCampaign(makeCampaign({ type: "birthday" }));
    const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CAMPAIGN_TYPE_MISMATCH");
  });

  it("lỗi CAMPAIGN_NOT_APPROVED nếu campaign còn draft", async () => {
    repo.addCampaign(makeCampaign({ status: "draft" }));
    const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CAMPAIGN_NOT_APPROVED");
  });

  it("lỗi CONFIG_MISSING nếu thiếu default_denomination hoặc default_validity_days", async () => {
    repo.addCampaign(makeCampaign({ defaultValidityDays: null }));
    const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("CONFIG_MISSING");
  });

  it("lỗi BLACKLISTED nếu SĐT nằm trong danh sách chặn", async () => {
    repo.addCampaign(makeCampaign());
    repo.blacklisted.add("h1");
    const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("BLACKLISTED");
  });

  it("cấp mã thành công: mã ngẫu nhiên theo prefix campaign, status ACTIVE, đủ event, HSD = now + default_validity_days", async () => {
    repo.addCampaign(makeCampaign());
    const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "Test User" }, now);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.code).toMatch(/^GAME-TET-2026-[A-Z0-9]{5}$/);
    expect(result.data).toMatchObject({
      denomination: 20_000,
      status: "ACTIVE",
      alreadyIssued: false,
    });
    expect(result.data.expiresAt.getTime()).toBe(now.getTime() + 3 * 24 * 60 * 60 * 1000);
    expect(repo.vouchers[0].status).toBe("ACTIVE");
    expect(repo.events.map((e) => [e.fromStatus, e.toStatus])).toEqual([
      ["IMPORTED", "ALLOCATED"],
      ["ALLOCATED", "DELIVERED"],
      ["DELIVERED", "ACTIVE"],
    ]);
  });

  it("mã tự sinh KHÔNG chứa SĐT khách (mã ngẫu nhiên, không suy từ SĐT — quyết định 2026-08-01)", async () => {
    repo.addCampaign(makeCampaign());
    const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "Test User" }, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.code).not.toContain("0912345678");
    expect(result.data.code).not.toContain("912345678");
  });

  it("lưu đúng customerName (bắt buộc) + customerExtra (tuỳ chọn, JSON tự do) vào voucher", async () => {
    repo.addCampaign(makeCampaign());
    const result = await issueVoucher(
      repo,
      rateLimiter,
      {
        campaignCode: "GAME-TET-2026",
        phone: "0912345678",
        customerName: "Nguyen Van A",
        customerExtra: { date_of_birth: "1995-01-01", gender: "male" },
      },
      now,
    );
    expect(result.ok).toBe(true);
    expect(repo.vouchers[0].customerName).toBe("Nguyen Van A");
    expect(repo.vouchers[0].customerExtra).toEqual({ date_of_birth: "1995-01-01", gender: "male" });
  });

  it("customerExtra vắng mặt vẫn OK (tuỳ chọn) — lưu null", async () => {
    repo.addCampaign(makeCampaign());
    const result = await issueVoucher(
      repo,
      rateLimiter,
      { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "Nguyen Van A" },
      now,
    );
    expect(result.ok).toBe(true);
    expect(repo.vouchers[0].customerExtra).toBeNull();
  });

  it("idempotent: gọi lại đúng SĐT cho cùng campaign trả lại mã cũ, không tạo mới, không tính velocity", async () => {
    repo.addCampaign(makeCampaign());
    const first = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
    expect(first.ok).toBe(true);

    const second = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
    expect(second.ok).toBe(true);
    if (!second.ok || !first.ok) return;
    expect(second.data.code).toBe(first.data.code);
    expect(second.data.alreadyIssued).toBe(true);
    expect(repo.vouchers).toHaveLength(1); // không tạo thêm
  });

  it("dừng cấp khi hết quota_total", async () => {
    repo.addCampaign(makeCampaign({ quotaTotal: 1 }));
    const first = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
    expect(first.ok).toBe(true);

    const second = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h2", customerName: "Test User" }, now);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe("QUOTA_EXCEEDED");
  });

  it("velocity limit: chặn SĐT xin quá 3 mã KHÁC CAMPAIGN trong ngày", async () => {
    repo.addCampaign(makeCampaign({ code: "GAME-A" }));
    repo.addCampaign(makeCampaign({ id: "campaign-2", code: "GAME-B" }));
    repo.addCampaign(makeCampaign({ id: "campaign-3", code: "GAME-C" }));
    repo.addCampaign(makeCampaign({ id: "campaign-4", code: "GAME-D" }));

    await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-A", phone: "h1", customerName: "Test User" }, now);
    await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-B", phone: "h1", customerName: "Test User" }, now);
    await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-C", phone: "h1", customerName: "Test User" }, now);
    const fourth = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-D", phone: "h1", customerName: "Test User" }, now);

    expect(fourth.ok).toBe(false);
    if (!fourth.ok) expect(fourth.error.code).toBe("VELOCITY_LIMIT_EXCEEDED");
  });

  it("velocity limit tính riêng theo từng SĐT, không ảnh hưởng SĐT khác", async () => {
    repo.addCampaign(makeCampaign({ code: "GAME-A" }));
    repo.addCampaign(makeCampaign({ id: "campaign-2", code: "GAME-B" }));
    repo.addCampaign(makeCampaign({ id: "campaign-3", code: "GAME-C" }));
    repo.addCampaign(makeCampaign({ id: "campaign-4", code: "GAME-D" }));

    await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-A", phone: "h1", customerName: "Test User" }, now);
    await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-B", phone: "h1", customerName: "Test User" }, now);
    await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-C", phone: "h1", customerName: "Test User" }, now);

    const otherPhone = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-D", phone: "h2", customerName: "Test User" }, now);
    expect(otherPhone.ok).toBe(true);
  });

  describe("nhánh rút từ pool (denomination truyền trong request)", () => {
    it("lỗi CONFIG_MISSING nếu thiếu default_validity_days — KHÔNG cần default_denomination", async () => {
      repo.addCampaign(makeCampaign({ defaultDenomination: null, defaultValidityDays: null }));
      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", denomination: 38_000 }, now);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("CONFIG_MISSING");
    });

    it("OK dù campaign không có default_denomination, miễn có default_validity_days và pool có mã", async () => {
      repo.addCampaign(makeCampaign({ defaultDenomination: null, defaultValidityDays: 7 }));
      repo.addPoolVoucher("campaign-1", "DD38-A7K2M", 38_000);
      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", denomination: 38_000 }, now);
      expect(result.ok).toBe(true);
    });

    it("rút đúng mã theo mệnh giá yêu cầu, kích hoạt ACTIVE, đủ 3 event, HSD = now + default_validity_days", async () => {
      repo.addCampaign(makeCampaign({ defaultValidityDays: 7 }));
      repo.addPoolVoucher("campaign-1", "DD38-A7K2M", 38_000);
      repo.addPoolVoucher("campaign-1", "DD68-B1X9Q", 68_000);

      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", denomination: 68_000 }, now);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data).toMatchObject({ code: "DD68-B1X9Q", denomination: 68_000, status: "ACTIVE", alreadyIssued: false });
      expect(result.data.expiresAt.getTime()).toBe(now.getTime() + 7 * 24 * 60 * 60 * 1000);

      const dd38 = repo.vouchers.find((v) => v.code === "DD38-A7K2M")!;
      expect(dd38.status).toBe("IMPORTED"); // mã mệnh giá khác không bị đụng tới
      expect(dd38.customerPhone).toBeNull();

      const dd68 = repo.vouchers.find((v) => v.code === "DD68-B1X9Q")!;
      expect(dd68.status).toBe("ACTIVE");
      expect(dd68.customerPhone).toBe("h1");
      expect(dd68.customerName).toBe("Test User"); // rút từ pool cũng phải gắn customerName
      expect(repo.events.map((e) => [e.fromStatus, e.toStatus])).toEqual([
        ["IMPORTED", "ALLOCATED"],
        ["ALLOCATED", "DELIVERED"],
        ["DELIVERED", "ACTIVE"],
      ]);
    });

    it("lỗi TIER_SOLD_OUT khi hết mã cho đúng mệnh giá đó, dù mệnh giá khác vẫn còn", async () => {
      repo.addCampaign(makeCampaign({ defaultValidityDays: 7 }));
      repo.addPoolVoucher("campaign-1", "DD68-B1X9Q", 68_000); // chỉ còn mệnh giá 68K

      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", denomination: 38_000 }, now);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("TIER_SOLD_OUT");
    });

    it("KHÔNG bị chặn bởi quota_total dù pool đã sinh sẵn nhiều hơn quota (quota chỉ áp cho nhánh tự sinh mã cũ)", async () => {
      repo.addCampaign(makeCampaign({ defaultValidityDays: 7, quotaTotal: 1 }));
      repo.addPoolVoucher("campaign-1", "DD38-A1111", 38_000);
      repo.addPoolVoucher("campaign-1", "DD38-A2222", 38_000);

      const first = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", denomination: 38_000 }, now);
      const second = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h2", customerName: "Test User", denomination: 38_000 }, now);
      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
    });

    it("idempotent: gọi lại đúng SĐT trả lại đúng mã đã trúng trước đó, kể cả truyền mệnh giá khác lần 2", async () => {
      repo.addCampaign(makeCampaign({ defaultValidityDays: 7 }));
      repo.addPoolVoucher("campaign-1", "DD38-A7K2M", 38_000);
      repo.addPoolVoucher("campaign-1", "DD68-B1X9Q", 68_000);

      const first = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", denomination: 38_000 }, now);
      expect(first.ok).toBe(true);
      if (!first.ok) return;

      const second = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", denomination: 68_000 }, now);
      expect(second.ok).toBe(true);
      if (!second.ok) return;
      expect(second.data.code).toBe(first.data.code);
      expect(second.data.alreadyIssued).toBe(true);
      // mã 68K vẫn còn nguyên trong pool, không bị rút nhầm
      expect(repo.vouchers.find((v) => v.code === "DD68-B1X9Q")!.status).toBe("IMPORTED");
    });
  });

  describe("Mode 3: weighted_random (phase 6)", () => {
    it("lỗi DENOMINATION_NOT_ALLOWED nếu request tự chỉ định mệnh giá trên campaign weighted_random", async () => {
      repo.addCampaign(makeCampaign({ distributionMode: "weighted_random", defaultValidityDays: 7 }));
      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", denomination: 38_000 }, now);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("DENOMINATION_NOT_ALLOWED");
    });

    it("tự chọn tier theo trọng số, KHÔNG cần default_denomination, kích hoạt ACTIVE đủ 3 event", async () => {
      repo.addCampaign(makeCampaign({ distributionMode: "weighted_random", defaultDenomination: null, defaultValidityDays: 7 }));
      repo.addTier("campaign-1", "WT38-", 38_000, 100); // trọng số 100%, chắc chắn được chọn
      repo.addPoolVoucher("campaign-1", "WT38-AAAAA", 38_000);

      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data).toMatchObject({ code: "WT38-AAAAA", denomination: 38_000, status: "ACTIVE", alreadyIssued: false });
      expect(repo.vouchers[0].status).toBe("ACTIVE");
    });

    it("lỗi ALL_TIERS_SOLD_OUT khi mọi tier đều hết mã", async () => {
      repo.addCampaign(makeCampaign({ distributionMode: "weighted_random", defaultDenomination: null, defaultValidityDays: 7 }));
      repo.addTier("campaign-1", "WT38-", 38_000, 100);
      // Không addPoolVoucher -> tier tồn tại nhưng remaining=0

      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("ALL_TIERS_SOLD_OUT");
    });

    it("tier hết hàng giữa chừng vẫn rút được từ tier còn lại (không kẹt ở tier đã chọn ban đầu)", async () => {
      repo.addCampaign(makeCampaign({ distributionMode: "weighted_random", defaultDenomination: null, defaultValidityDays: 7 }));
      repo.addTier("campaign-1", "WT38-", 38_000, 1); // trọng số cực thấp nhưng KHÔNG còn hàng
      repo.addTier("campaign-1", "WT88-", 88_000, 1);
      repo.addPoolVoucher("campaign-1", "WT88-ZZZZZ", 88_000); // chỉ WT88 còn hàng

      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data.code).toBe("WT88-ZZZZZ");
    });
  });

  describe("max_per_customer > 1 (phase 6, tổng quát hoá giới hạn mã/SĐT)", () => {
    it("maxPerCustomer=1 (mặc định): hành vi Y HỆT cũ dù KHÔNG truyền external_ref", async () => {
      repo.addCampaign(makeCampaign({ maxPerCustomer: 1 }));
      const first = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
      const second = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      expect(second.data.alreadyIssued).toBe(true);
      expect(second.data.code).toBe(first.data.code);
    });

    it("maxPerCustomer=3: 3 lượt với external_ref khác nhau cùng SĐT -> 3 mã khác nhau", async () => {
      repo.addCampaign(makeCampaign({ maxPerCustomer: 3 }));
      const r1 = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", externalRef: "SPIN-1" }, now);
      const r2 = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", externalRef: "SPIN-2" }, now);
      const r3 = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", externalRef: "SPIN-3" }, now);
      expect(r1.ok && r2.ok && r3.ok).toBe(true);
      if (!r1.ok || !r2.ok || !r3.ok) return;
      const codes = new Set([r1.data.code, r2.data.code, r3.data.code]);
      expect(codes.size).toBe(3);
      expect(repo.vouchers).toHaveLength(3);
    });

    it("maxPerCustomer=2: lượt thứ 3 -> MAX_PER_CUSTOMER_REACHED", async () => {
      // Dùng maxPerCustomer=2 (không phải 3) để giữ tổng số lần gọi trong
      // test này KHÔNG vượt VELOCITY_LIMIT_PER_PHONE_PER_DAY (=3) — tránh
      // 2 giới hạn (velocity theo SĐT/ngày vs max-per-customer theo
      // campaign) chồng lấn nhau trong 1 kịch bản test, giữ test này chỉ
      // xác nhận đúng 1 điều: MAX_PER_CUSTOMER_REACHED.
      repo.addCampaign(makeCampaign({ maxPerCustomer: 2 }));
      await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", externalRef: "SPIN-1" }, now);
      await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", externalRef: "SPIN-2" }, now);
      const third = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", externalRef: "SPIN-3" }, now);
      expect(third.ok).toBe(false);
      if (!third.ok) expect(third.error.code).toBe("MAX_PER_CUSTOMER_REACHED");
    });

    it("maxPerCustomer>1: gọi lại ĐÚNG external_ref trả lại đúng mã cũ, không trừ thêm lượt", async () => {
      repo.addCampaign(makeCampaign({ maxPerCustomer: 3 }));
      const first = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", externalRef: "SPIN-1" }, now);
      expect(first.ok).toBe(true);
      if (!first.ok) return;

      const replay = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", externalRef: "SPIN-1" }, now);
      expect(replay.ok).toBe(true);
      if (!replay.ok) return;
      expect(replay.data.code).toBe(first.data.code);
      expect(replay.data.alreadyIssued).toBe(true);
      expect(repo.vouchers).toHaveLength(1); // không tạo thêm

      const second = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User", externalRef: "SPIN-2" }, now);
      expect(second.ok).toBe(true);
      if (!second.ok) return;
      expect(second.data.code).not.toBe(first.data.code); // lượt mới thật sự cấp mã mới
    });

    it("maxPerCustomer>1, KHÔNG truyền external_ref: mỗi lần gọi là 1 lượt MỚI (không dedupe được, đúng như tài liệu)", async () => {
      repo.addCampaign(makeCampaign({ maxPerCustomer: 3 }));
      const first = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
      const second = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "h1", customerName: "Test User" }, now);
      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      expect(second.data.code).not.toBe(first.data.code);
      expect(second.data.alreadyIssued).toBe(false);
    });
  });

  describe("Game Rule (quyết định 2026-08-01) — ghi đè max_per_customer + velocity-limit cũ", () => {
    function makeGameRule(overrides: Partial<GameRuleConfig> = {}): GameRuleConfig {
      return {
        id: "rule-1",
        active: true,
        startsAt: new Date("2026-07-01T00:00:00Z"),
        endsAt: new Date("2026-07-31T00:00:00Z"),
        maxPlaysPerCustomerPerDay: 3,
        maxPlaysPerCustomerTotal: 10,
        messages: {},
        ...overrides,
      };
    }

    it("lỗi GAME_RULE_NOT_FOUND nếu campaign.gameRuleId trỏ tới rule không tồn tại trong repo", async () => {
      repo.addCampaign(makeCampaign({ gameRuleId: "rule-missing" }));
      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "A", externalRef: "R1" }, now);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("GAME_RULE_NOT_FOUND");
    });

    it("lỗi GAME_RULE_INACTIVE nếu rule active=false", async () => {
      repo.addCampaign(makeCampaign({ gameRuleId: "rule-1" }));
      repo.addGameRule(makeGameRule({ active: false }));
      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "A", externalRef: "R1" }, now);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("GAME_RULE_INACTIVE");
    });

    it("lỗi INVALID_PHONE_FORMAT nếu SĐT sai định dạng (bộ lọc dữ liệu rác)", async () => {
      repo.addCampaign(makeCampaign({ gameRuleId: "rule-1" }));
      repo.addGameRule(makeGameRule());
      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "12345", customerName: "A", externalRef: "R1" }, now);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("INVALID_PHONE_FORMAT");
    });

    it("lỗi DAILY_LIMIT_EXCEEDED theo đúng số Game Rule cấu hình, KHÔNG liên quan campaign.maxPerCustomer", async () => {
      // maxPerCustomer=1 của campaign nhưng Game Rule cho phép nhiều hơn — vẫn
      // phải bị chặn ĐÚNG lúc Game Rule nói hết, không phải lúc maxPerCustomer nói hết.
      repo.addCampaign(makeCampaign({ gameRuleId: "rule-1", maxPerCustomer: 1 }));
      repo.addGameRule(makeGameRule({ maxPlaysPerCustomerPerDay: 2 }));
      repo.setGameRulePlays("rule-1", "0912345678", { today: 2 });
      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "A", externalRef: "R1" }, now);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("DAILY_LIMIT_EXCEEDED");
    });

    it("lỗi TOTAL_LIMIT_EXCEEDED dù còn lượt ngày", async () => {
      repo.addCampaign(makeCampaign({ gameRuleId: "rule-1" }));
      repo.addGameRule(makeGameRule({ maxPlaysPerCustomerTotal: 5 }));
      repo.setGameRulePlays("rule-1", "0912345678", { today: 0, total: 5 });
      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "A", externalRef: "R1" }, now);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("TOTAL_LIMIT_EXCEEDED");
    });

    it("thành công: trả đúng remainingPlaysToday/remainingMessage theo cấu hình Game Rule", async () => {
      repo.addCampaign(makeCampaign({ gameRuleId: "rule-1" }));
      repo.addGameRule(
        makeGameRule({
          maxPlaysPerCustomerPerDay: 3,
          messages: { daily_remaining_message: "Còn {remaining} lượt hôm nay" },
        }),
      );
      repo.setGameRulePlays("rule-1", "0912345678", { today: 1 });
      const result = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "A", externalRef: "R1" }, now);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data.remainingPlaysToday).toBe(1); // 3 - 1 (đã chơi) - 1 (lượt này)
      expect(result.data.remainingMessage).toBe("Còn 1 lượt hôm nay");
    });

    it("bỏ qua HẲN campaign.maxPerCustomer=1 — cấp được NHIỀU mã cho cùng SĐT nếu Game Rule cho phép", async () => {
      repo.addCampaign(makeCampaign({ gameRuleId: "rule-1", maxPerCustomer: 1 }));
      repo.addGameRule(makeGameRule({ maxPlaysPerCustomerPerDay: 10, maxPlaysPerCustomerTotal: 10 }));

      const first = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "A", externalRef: "R1" }, now);
      repo.setGameRulePlays("rule-1", "0912345678", { today: 1, total: 1 });
      const second = await issueVoucher(repo, rateLimiter, { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "A", externalRef: "R2" }, now);

      expect(first.ok).toBe(true);
      expect(second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      expect(second.data.code).not.toBe(first.data.code); // maxPerCustomer=1 của campaign KHÔNG chặn
      expect(repo.vouchers).toHaveLength(2);
    });

    it("bỏ qua HẲN velocity-limit hardcode 3/ngày toàn hệ thống — gọi >3 lần vẫn OK nếu Game Rule không giới hạn", async () => {
      repo.addCampaign(makeCampaign({ gameRuleId: "rule-1" }));
      repo.addGameRule(makeGameRule({ maxPlaysPerCustomerPerDay: null, maxPlaysPerCustomerTotal: null }));

      for (let i = 1; i <= 5; i++) {
        repo.setGameRulePlays("rule-1", "0912345678", { today: i - 1, total: i - 1 });
        const result = await issueVoucher(
          repo,
          rateLimiter,
          { campaignCode: "GAME-TET-2026", phone: "0912345678", customerName: "A", externalRef: `R${i}` },
          now,
        );
        expect(result.ok).toBe(true); // velocity-limit cũ (giới hạn 3) KHÔNG áp dụng
      }
      expect(repo.vouchers).toHaveLength(5);
    });
  });
});
