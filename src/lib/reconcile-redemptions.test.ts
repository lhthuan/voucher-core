import { describe, expect, it, beforeEach } from "vitest";
import {
  reconcileRedemptions,
  type ReconcileRepo,
  type VoucherRecord,
  type RedemptionRecord,
  type RewardVoucherInsert,
} from "./reconcile-redemptions";
import type { VoucherStatus } from "./voucher-state-machine";

class FakeReconcileRepo implements ReconcileRepo {
  vouchers = new Map<string, VoucherRecord>(); // key = code
  vouchersById = new Map<string, VoucherRecord>();
  redemptions: Array<{ voucherId: string; invoiceId: string; id: string }> = [];
  events: Array<{ voucherId: string; fromStatus: VoucherStatus; toStatus: VoucherStatus; actorId: string }> = [];
  rewardVouchers: Array<RewardVoucherInsert & { id: string }> = [];
  private nextId = 1;

  addVoucher(v: VoucherRecord) {
    this.vouchers.set(v.code, v);
    this.vouchersById.set(v.id, v);
  }

  async findVoucherByCodeForUpdate(code: string) {
    return this.vouchers.get(code) ?? null;
  }

  async findRedemptionByInvoice(voucherId: string, invoiceId: string) {
    return this.redemptions.find((r) => r.voucherId === voucherId && r.invoiceId === invoiceId) ?? null;
  }

  async insertRedemption(input: {
    voucherId: string;
    invoiceId: string;
    storeId: string;
    channel: string;
    basketTotal: number;
    eligibleTotal: number;
    appliedAmount: number;
  }): Promise<RedemptionRecord> {
    const record = { id: `redemption-${this.nextId++}`, voucherId: input.voucherId, invoiceId: input.invoiceId };
    this.redemptions.push(record);
    return record;
  }

  async updateVoucherStatus(voucherId: string, status: VoucherStatus) {
    const v = this.vouchersById.get(voucherId);
    if (v) v.status = status;
  }

  async insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorId: string;
  }) {
    this.events.push(input as (typeof this.events)[number]);
  }

  async insertRewardVoucher(input: RewardVoucherInsert) {
    const id = `reward-voucher-${this.nextId++}`;
    this.rewardVouchers.push({ ...input, id });
    const record: VoucherRecord = {
      id,
      code: input.code,
      status: "IMPORTED",
      campaignId: input.campaignId,
      denomination: input.denomination,
      tier: input.tier,
      referrerCustomerId: null,
      rewardVoucherId: null,
    };
    this.vouchers.set(input.code, record);
    this.vouchersById.set(id, record);
    return { id, code: input.code };
  }

  async markRewardGranted(referredVoucherId: string, rewardVoucherId: string) {
    const v = this.vouchersById.get(referredVoucherId);
    if (v) v.rewardVoucherId = rewardVoucherId;
  }
}

function makeVoucher(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
  return {
    id: "voucher-1",
    code: "REF-0001",
    status: "ACTIVE",
    campaignId: "campaign-1",
    denomination: 50_000,
    tier: null,
    referrerCustomerId: null,
    rewardVoucherId: null,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<Parameters<typeof reconcileRedemptions>[1][number]> = {}) {
  return {
    code: "REF-0001",
    invoiceId: "INV1",
    storeId: "CT01",
    channel: "pos",
    basketTotal: 200_000,
    appliedAmount: 50_000,
    ...overrides,
  };
}

const now = new Date("2026-07-13T00:00:00Z");

describe("reconcileRedemptions", () => {
  let repo: FakeReconcileRepo;

  beforeEach(() => {
    repo = new FakeReconcileRepo();
  });

  it("lỗi VOUCHER_NOT_FOUND khi mã không tồn tại", async () => {
    const results = await reconcileRedemptions(repo, [makeEntry({ code: "NOPE" })], now);
    expect(results[0]).toMatchObject({ ok: false, error: { code: "VOUCHER_NOT_FOUND" } });
  });

  it("lỗi VOUCHER_NOT_ACTIVE nếu voucher không ở trạng thái ACTIVE", async () => {
    repo.addVoucher(makeVoucher({ status: "IMPORTED" }));
    const results = await reconcileRedemptions(repo, [makeEntry()], now);
    expect(results[0]).toMatchObject({ ok: false, error: { code: "VOUCHER_NOT_ACTIVE" } });
  });

  it("đối soát thành công: ACTIVE→REDEEMED, ghi redemption + event đúng dữ liệu", async () => {
    repo.addVoucher(makeVoucher());
    const results = await reconcileRedemptions(repo, [makeEntry()], now);

    expect(results[0]).toMatchObject({ ok: true, alreadyReconciled: false, rewardVoucherCode: null });
    expect(repo.vouchers.get("REF-0001")?.status).toBe("REDEEMED");
    expect(repo.redemptions).toHaveLength(1);
    expect(repo.events).toHaveLength(1);
    expect(repo.events[0]).toMatchObject({ fromStatus: "ACTIVE", toStatus: "REDEEMED", actorId: "reconciliation-import" });
  });

  it("idempotent: đối soát lại đúng (voucher, invoice_id) không xử lý lại", async () => {
    repo.addVoucher(makeVoucher());
    const first = await reconcileRedemptions(repo, [makeEntry()], now);
    expect(first[0]).toMatchObject({ ok: true, alreadyReconciled: false });

    const second = await reconcileRedemptions(repo, [makeEntry()], now);
    expect(second[0]).toMatchObject({ ok: true, alreadyReconciled: true });
    expect(repo.redemptions).toHaveLength(1); // không insert lại
    expect(repo.events).toHaveLength(1); // không ghi thêm event
  });

  it("voucher không gắn referrer_customer_id → không tạo voucher thưởng", async () => {
    repo.addVoucher(makeVoucher({ referrerCustomerId: null }));
    await reconcileRedemptions(repo, [makeEntry()], now);
    expect(repo.rewardVouchers).toHaveLength(0);
  });

  it("voucher có referrer_customer_id → tự tạo voucher thưởng cùng denomination/campaign, kích hoạt ACTIVE, gắn vào rewardVoucherId của voucher gốc", async () => {
    repo.addVoucher(
      makeVoucher({ referrerCustomerId: "KH-REFERRER-01", denomination: 100_000, campaignId: "campaign-9", tier: "vip" }),
    );
    const results = await reconcileRedemptions(repo, [makeEntry()], now);

    expect(results[0]).toMatchObject({ ok: true, rewardVoucherCode: "RWD-REF-0001" });
    expect(repo.rewardVouchers).toHaveLength(1);
    expect(repo.rewardVouchers[0]).toMatchObject({
      code: "RWD-REF-0001",
      campaignId: "campaign-9",
      denomination: 100_000,
      tier: "vip",
      customerId: "KH-REFERRER-01",
    });

    const rewardVoucher = repo.vouchers.get("RWD-REF-0001");
    expect(rewardVoucher?.status).toBe("ACTIVE");

    const originalVoucher = repo.vouchers.get("REF-0001");
    expect(originalVoucher?.rewardVoucherId).toBe(rewardVoucher?.id);

    const rewardEvents = repo.events.filter((e) => e.voucherId === rewardVoucher?.id);
    expect(rewardEvents.map((e) => [e.fromStatus, e.toStatus])).toEqual([
      ["IMPORTED", "ALLOCATED"],
      ["ALLOCATED", "DELIVERED"],
      ["DELIVERED", "ACTIVE"],
    ]);
  });

  it("không thưởng trùng nếu voucher đã có rewardVoucherId từ trước (bảo vệ dù status vẫn ACTIVE)", async () => {
    repo.addVoucher(
      makeVoucher({ referrerCustomerId: "KH-REFERRER-01", rewardVoucherId: "already-rewarded-id" }),
    );
    const results = await reconcileRedemptions(repo, [makeEntry()], now);
    expect(results[0]).toMatchObject({ ok: true, rewardVoucherCode: null });
    expect(repo.rewardVouchers).toHaveLength(0);
  });

  it("HSD voucher thưởng = now + 7 ngày", async () => {
    repo.addVoucher(makeVoucher({ referrerCustomerId: "KH-REFERRER-01" }));
    await reconcileRedemptions(repo, [makeEntry()], now);
    expect(repo.rewardVouchers[0].expiresAt.getTime()).toBe(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  });

  it("eligibleTotal mặc định = basketTotal nếu ERP không cung cấp riêng", async () => {
    repo.addVoucher(makeVoucher());
    let capturedEligible: number | undefined;
    const originalInsert = repo.insertRedemption.bind(repo);
    repo.insertRedemption = async (input) => {
      capturedEligible = input.eligibleTotal;
      return originalInsert(input);
    };
    await reconcileRedemptions(repo, [makeEntry({ basketTotal: 300_000 })], now);
    expect(capturedEligible).toBe(300_000);
  });

  it("xử lý độc lập nhiều dòng — 1 mã lỗi không chặn các mã khác", async () => {
    repo.addVoucher(makeVoucher({ id: "voucher-1", code: "REF-0001" }));
    repo.addVoucher(makeVoucher({ id: "voucher-2", code: "REF-0002", status: "VOIDED" }));

    const results = await reconcileRedemptions(
      repo,
      [makeEntry({ code: "REF-0001" }), makeEntry({ code: "REF-0002", invoiceId: "INV2" })],
      now,
    );
    expect(results.map((r) => r.ok)).toEqual([true, false]);
  });
});
