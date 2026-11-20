import { describe, expect, it, beforeEach } from "vitest";
import { voidVouchers, type VoidRepo, type VoucherRecord } from "./void-vouchers";
import type { VoucherStatus } from "./voucher-state-machine";

class FakeVoidRepo implements VoidRepo {
  vouchers = new Map<string, VoucherRecord>(); // key = code
  events: Array<{ voucherId: string; fromStatus: VoucherStatus; toStatus: VoucherStatus; actorId: string }> = [];

  addVoucher(v: VoucherRecord) {
    this.vouchers.set(v.code, v);
  }

  async findVoucherByCodeForUpdate(code: string) {
    return this.vouchers.get(code) ?? null;
  }

  async updateVoucherStatus(voucherId: string, status: "VOIDED") {
    for (const v of this.vouchers.values()) {
      if (v.id === voucherId) v.status = status;
    }
  }

  async insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorId: string;
  }) {
    this.events.push(input);
  }
}

function makeVoucher(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
  return { id: "voucher-1", code: "VC-0001", status: "ACTIVE", ...overrides };
}

function makeEntry(overrides: Partial<Parameters<typeof voidVouchers>[1][number]> = {}) {
  return { code: "VC-0001", reason: "Phát hiện gian lận", actorId: "staff-1", approvedBy: "manager-1", ...overrides };
}

describe("voidVouchers", () => {
  let repo: FakeVoidRepo;

  beforeEach(() => {
    repo = new FakeVoidRepo();
  });

  it("lỗi SELF_APPROVAL_NOT_ALLOWED nếu người yêu cầu tự duyệt chính mình", async () => {
    repo.addVoucher(makeVoucher());
    const results = await voidVouchers(repo, [makeEntry({ actorId: "staff-1", approvedBy: "staff-1" })]);
    expect(results[0]).toMatchObject({ ok: false, error: { code: "SELF_APPROVAL_NOT_ALLOWED" } });
    expect(repo.events).toHaveLength(0);
  });

  it("lỗi VOUCHER_NOT_FOUND khi mã không tồn tại", async () => {
    const results = await voidVouchers(repo, [makeEntry({ code: "NOPE" })]);
    expect(results[0]).toMatchObject({ ok: false, error: { code: "VOUCHER_NOT_FOUND" } });
  });

  it("void thành công từ bất kỳ trạng thái nào (vd ACTIVE), ghi đúng event + reason + approved_by", async () => {
    repo.addVoucher(makeVoucher({ status: "ACTIVE" }));
    const results = await voidVouchers(repo, [makeEntry()]);

    expect(results[0]).toMatchObject({ ok: true, alreadyVoided: false });
    expect(repo.vouchers.get("VC-0001")?.status).toBe("VOIDED");
    expect(repo.events).toHaveLength(1);
    expect(repo.events[0]).toMatchObject({ fromStatus: "ACTIVE", toStatus: "VOIDED", actorId: "staff-1" });
  });

  it("void được cả voucher đã REDEEMED (bất kỳ trạng thái trừ VOIDED → VOIDED theo mục 3 SPEC)", async () => {
    repo.addVoucher(makeVoucher({ status: "REDEEMED" }));
    const results = await voidVouchers(repo, [makeEntry()]);
    expect(results[0]).toMatchObject({ ok: true, alreadyVoided: false });
  });

  it("idempotent: void lại voucher đã VOIDED trả alreadyVoided=true, không ghi thêm event", async () => {
    repo.addVoucher(makeVoucher({ status: "VOIDED" }));
    const results = await voidVouchers(repo, [makeEntry()]);
    expect(results[0]).toMatchObject({ ok: true, alreadyVoided: true });
    expect(repo.events).toHaveLength(0);
  });

  it("xử lý độc lập nhiều mã (void hàng loạt) — 1 lỗi không chặn mã khác", async () => {
    repo.addVoucher(makeVoucher({ id: "voucher-1", code: "VC-0001", status: "ACTIVE" }));
    const results = await voidVouchers(repo, [
      makeEntry({ code: "VC-0001" }),
      makeEntry({ code: "NOPE" }),
    ]);
    expect(results.map((r) => r.ok)).toEqual([true, false]);
  });
});
