import { describe, expect, it, beforeEach } from "vitest";
import {
  reverseRedemption,
  type ReverseRepo,
  type VoucherRecord,
  type RedemptionRecord,
} from "./reverse-redemption";
import type { VoucherStatus } from "./voucher-state-machine";

class FakeReverseRepo implements ReverseRepo {
  vouchers = new Map<string, VoucherRecord>();
  redemptions: RedemptionRecord[] = [];
  events: Array<{ voucherId: string; fromStatus: VoucherStatus; toStatus: VoucherStatus; actorType: string; actorId: string }> = [];

  addVoucher(v: VoucherRecord) {
    this.vouchers.set(v.code, v);
  }

  addRedemption(r: RedemptionRecord) {
    this.redemptions.push(r);
  }

  async findVoucherByCodeForUpdate(code: string) {
    return this.vouchers.get(code) ?? null;
  }

  async findRedemptionByInvoice(voucherId: string, invoiceId: string) {
    return this.redemptions.find((r) => r.voucherId === voucherId && r.invoiceId === invoiceId) ?? null;
  }

  async markRedemptionReversed(redemptionId: string, reversedAt: Date) {
    const r = this.redemptions.find((x) => x.id === redemptionId);
    if (r) r.reversedAt = reversedAt;
  }

  async updateVoucherStatus(voucherId: string, status: VoucherStatus) {
    for (const v of this.vouchers.values()) {
      if (v.id === voucherId) v.status = status;
    }
  }

  async insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorType: "pos" | "admin";
    actorId: string;
  }) {
    this.events.push(input);
  }
}

function makeVoucher(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
  return {
    id: "voucher-1",
    code: "BDAY-0001",
    status: "REDEEMED",
    expiresAt: new Date("2026-06-20T00:00:00Z"),
    ...overrides,
  };
}

function makeRedemption(overrides: Partial<RedemptionRecord> = {}): RedemptionRecord {
  return {
    id: "redemption-1",
    voucherId: "voucher-1",
    invoiceId: "INV1",
    reversedAt: null,
    ...overrides,
  };
}

const now = new Date("2026-06-16T00:00:00Z");

describe("reverseRedemption", () => {
  let repo: FakeReverseRepo;

  beforeEach(() => {
    repo = new FakeReverseRepo();
  });

  it("lỗi VOUCHER_NOT_FOUND khi mã không tồn tại", async () => {
    const result = await reverseRedemption(
      repo,
      { code: "NOPE", invoiceId: "INV1", actorType: "pos", actorId: "S01" },
      now,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VOUCHER_NOT_FOUND");
  });

  it("lỗi REDEMPTION_NOT_FOUND khi voucher tồn tại nhưng không có redemption khớp invoice", async () => {
    repo.addVoucher(makeVoucher());
    const result = await reverseRedemption(
      repo,
      { code: "BDAY-0001", invoiceId: "INV_KHONG_TON_TAI", actorType: "pos", actorId: "S01" },
      now,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("REDEMPTION_NOT_FOUND");
  });

  it("reverse thành công: REDEEMED → REINSTATED, ghi reversed_at + voucher_event", async () => {
    repo.addVoucher(makeVoucher());
    repo.addRedemption(makeRedemption());

    const result = await reverseRedemption(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", actorType: "pos", actorId: "S01" },
      now,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.status).toBe("REINSTATED");
    expect(result.data.alreadyReversed).toBe(false);
    expect(result.data.reversedAt).toEqual(now);

    expect(repo.vouchers.get("BDAY-0001")?.status).toBe("REINSTATED");
    expect(repo.redemptions[0].reversedAt).toEqual(now);
    expect(repo.events).toHaveLength(1);
    expect(repo.events[0]).toMatchObject({ fromStatus: "REDEEMED", toStatus: "REINSTATED", actorType: "pos" });
  });

  it("admin cũng được phép reverse (theo mục 3 SPEC: API POS / Admin)", async () => {
    repo.addVoucher(makeVoucher());
    repo.addRedemption(makeRedemption());
    const result = await reverseRedemption(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", actorType: "admin", actorId: "admin-01" },
      now,
    );
    expect(result.ok).toBe(true);
  });

  it("lỗi INVALID_TRANSITION nếu voucher chưa từng REDEEMED (vd: đang ACTIVE)", async () => {
    repo.addVoucher(makeVoucher({ status: "ACTIVE" }));
    repo.addRedemption(makeRedemption());
    const result = await reverseRedemption(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", actorType: "pos", actorId: "S01" },
      now,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TRANSITION");
  });

  it("idempotent: reverse lại cùng invoice_id trả kết quả cũ, không ghi thêm event", async () => {
    repo.addVoucher(makeVoucher());
    repo.addRedemption(makeRedemption());

    const first = await reverseRedemption(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", actorType: "pos", actorId: "S01" },
      now,
    );
    expect(first.ok).toBe(true);
    expect(repo.events).toHaveLength(1);

    const later = new Date("2026-06-17T00:00:00Z");
    const second = await reverseRedemption(
      repo,
      { code: "BDAY-0001", invoiceId: "INV1", actorType: "pos", actorId: "S01" },
      later,
    );
    expect(second.ok).toBe(true);
    if (!second.ok || !first.ok) return;
    expect(second.data.alreadyReversed).toBe(true);
    expect(second.data.reversedAt).toEqual(first.data.reversedAt); // giữ nguyên thời điểm reverse gốc
    expect(repo.events).toHaveLength(1); // không ghi thêm
  });
});
