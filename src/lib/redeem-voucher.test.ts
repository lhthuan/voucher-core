import { describe, expect, it, beforeEach } from "vitest";
import { redeemVoucher, type RedeemRepo, type VoucherRecord, type RedemptionRecord } from "./redeem-voucher";
import type { EligibilityRule, BasketItem } from "./eligibility-rule-engine";
import type { VoucherStatus } from "./voucher-state-machine";

const rule: EligibilityRule = {
  excludedCategories: ["THUOC"],
  excludedBrands: ["ECOGREEN", "THAI_MINH_MN", "A_AU", "NHAT_NHAT"],
};

interface StoredEvent {
  voucherId: string;
  fromStatus: VoucherStatus;
  toStatus: VoucherStatus;
  actorType: "pos";
  actorId: string;
  idempotencyKey: string;
  payload: unknown;
}

class FakeRedeemRepo implements RedeemRepo {
  vouchers = new Map<string, VoucherRecord>();
  redemptions: RedemptionRecord[] = [];
  events: StoredEvent[] = [];
  insertRedemptionCalls = 0;

  addVoucher(v: VoucherRecord) {
    this.vouchers.set(v.code, v);
  }

  async findVoucherByCodeForUpdate(code: string) {
    return this.vouchers.get(code) ?? null;
  }

  async findRedemptionByInvoice(voucherId: string, invoiceId: string) {
    return (
      this.redemptions.find((r) => r.voucherId === voucherId && r.invoiceId === invoiceId) ?? null
    );
  }

  async getActiveRuleSet() {
    return rule;
  }

  async insertRedemption(input: {
    voucherId: string;
    invoiceId: string;
    storeId: string;
    channel: string;
    basketTotal: number;
    eligibleTotal: number;
    appliedAmount: number;
    basketDetail: unknown;
  }) {
    this.insertRedemptionCalls += 1;
    const record: RedemptionRecord = {
      id: `redemption-${this.redemptions.length + 1}`,
      voucherId: input.voucherId,
      invoiceId: input.invoiceId,
      storeId: input.storeId,
      channel: input.channel,
      basketTotal: input.basketTotal,
      eligibleTotal: input.eligibleTotal,
      appliedAmount: input.appliedAmount,
    };
    this.redemptions.push(record);
    return record;
  }

  async insertVoucherEvent(input: StoredEvent) {
    this.events.push(input);
  }

  async updateVoucherStatus(voucherId: string, status: VoucherStatus) {
    for (const v of this.vouchers.values()) {
      if (v.id === voucherId) v.status = status;
    }
  }
}

function makeVoucher(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
  return {
    id: "voucher-1",
    code: "BDAY-0001",
    denomination: 50_000,
    status: "RESERVED",
    expiresAt: new Date("2026-06-20T00:00:00Z"),
    reservedUntil: new Date("2026-06-15T00:05:00Z"),
    ...overrides,
  };
}

const now = new Date("2026-06-15T00:02:00Z"); // trong cửa sổ reserve, trước HSD

const eligibleBasket: BasketItem[] = [
  { sku: "TP001", category: "TIEU_DUNG", qty: 2, price: 40_000 }, // 80,000 đủ điều kiện
];

const mixedBasket: BasketItem[] = [
  { sku: "THUOC001", category: "THUOC", qty: 1, price: 200_000 }, // loại trừ
  { sku: "TP001", category: "TIEU_DUNG", qty: 1, price: 30_000 }, // 30,000 đủ điều kiện
];

describe("redeemVoucher", () => {
  let repo: FakeRedeemRepo;

  beforeEach(() => {
    repo = new FakeRedeemRepo();
  });

  it("lỗi VOUCHER_NOT_FOUND khi mã không tồn tại", async () => {
    const result = await redeemVoucher(
      repo,
      { code: "NOPE", invoiceId: "INV1", storeId: "S01", channel: "pos", basket: eligibleBasket },
      now,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VOUCHER_NOT_FOUND");
  });

  it("lỗi VOUCHER_NOT_RESERVED nếu voucher chưa được reserve (đang ACTIVE)", async () => {
    repo.addVoucher(makeVoucher({ status: "ACTIVE", reservedUntil: null }));
    const result = await redeemVoucher(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", storeId: "S01", channel: "pos", basket: eligibleBasket },
      now,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VOUCHER_NOT_RESERVED");
  });

  it("lỗi RESERVATION_EXPIRED nếu quá thời gian khóa reserve", async () => {
    repo.addVoucher(makeVoucher({ reservedUntil: new Date("2026-06-15T00:00:00Z") })); // đã qua now
    const result = await redeemVoucher(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", storeId: "S01", channel: "pos", basket: eligibleBasket },
      now,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("RESERVATION_EXPIRED");
  });

  it("lỗi VOUCHER_EXPIRED nếu đã quá HSD dù status vẫn RESERVED (cron chưa kịp chạy)", async () => {
    repo.addVoucher(makeVoucher({ expiresAt: new Date("2026-06-14T00:00:00Z") }));
    const result = await redeemVoucher(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", storeId: "S01", channel: "pos", basket: eligibleBasket },
      now,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VOUCHER_EXPIRED");
  });

  it("redeem thành công: cập nhật status REDEEMED, ghi redemption + event đúng dữ liệu", async () => {
    repo.addVoucher(makeVoucher());
    const result = await redeemVoucher(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", storeId: "S01", channel: "pos", basket: eligibleBasket },
      now,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.idempotentReplay).toBe(false);
    expect(result.data.basketTotal).toBe(80_000);
    expect(result.data.eligibleTotal).toBe(80_000);
    expect(result.data.appliedAmount).toBe(50_000); // capped bởi denomination

    expect(repo.vouchers.get("BDAY-0001")?.status).toBe("REDEEMED");
    expect(repo.events).toHaveLength(1);
    expect(repo.events[0]).toMatchObject({
      voucherId: "voucher-1",
      fromStatus: "RESERVED",
      toStatus: "REDEEMED",
      actorType: "pos",
      actorId: "S01",
      idempotencyKey: "INV1:BDAY-0001",
    });
  });

  it("applied_amount không vượt quá eligible_total kể cả khi denomination lớn hơn", async () => {
    repo.addVoucher(makeVoucher({ denomination: 1_000_000 }));
    const result = await redeemVoucher(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", storeId: "S01", channel: "pos", basket: mixedBasket },
      now,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.eligibleTotal).toBe(30_000);
    expect(result.data.appliedAmount).toBe(30_000); // capped bởi eligible_total, không phải denomination
  });

  it("loại trừ đúng sản phẩm Thuốc khỏi eligible_total khi redeem", async () => {
    repo.addVoucher(makeVoucher());
    const result = await redeemVoucher(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", storeId: "S01", channel: "pos", basket: mixedBasket },
      now,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.basketTotal).toBe(230_000);
    expect(result.data.eligibleTotal).toBe(30_000);
  });

  it("idempotent: gọi lại đúng invoice_id:code trả kết quả cũ, KHÔNG insert lần 2", async () => {
    repo.addVoucher(makeVoucher());
    const input = {
      code: "BDAY-0001",
      invoiceId: "INV1",
      storeId: "S01",
      channel: "pos" as const,
      basket: eligibleBasket,
    };

    const first = await redeemVoucher(repo, input, now);
    expect(first.ok).toBe(true);
    expect(repo.insertRedemptionCalls).toBe(1);

    // Giả lập POS retry do mạng chập chờn — gọi lại với payload giống hệt.
    const second = await redeemVoucher(repo, input, now);
    expect(second.ok).toBe(true);
    if (!second.ok || !first.ok) return;

    expect(repo.insertRedemptionCalls).toBe(1); // không insert lại
    expect(repo.events).toHaveLength(1); // không ghi event lần 2
    expect(second.data.idempotentReplay).toBe(true);
    expect(second.data.appliedAmount).toBe(first.data.appliedAmount);
  });

  it("cùng mã voucher nhưng invoice_id khác nhau → KHÔNG bị coi là idempotent replay (redeem lần 2 hợp lệ nếu voucher đã REDEEMED thì bị chặn ở status)", async () => {
    repo.addVoucher(makeVoucher());
    const first = await redeemVoucher(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", storeId: "S01", channel: "pos", basket: eligibleBasket },
      now,
    );
    expect(first.ok).toBe(true);

    const second = await redeemVoucher(
      repo,
      { code: "BDAY-0001", invoiceId: "INV2", storeId: "S01", channel: "pos", basket: eligibleBasket },
      now,
    );
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe("VOUCHER_NOT_RESERVED");
  });
});
