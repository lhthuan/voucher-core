import { describe, expect, it, beforeEach } from "vitest";
import { reserveVoucher, type ReserveRepo, type VoucherRecord } from "./reserve-voucher";
import { InMemoryKVStore } from "./kv-store";
import type { VoucherStatus } from "./voucher-state-machine";

class FakeReserveRepo implements ReserveRepo {
  vouchers = new Map<string, VoucherRecord>();
  events: Array<{ voucherId: string; fromStatus: VoucherStatus; toStatus: string; payload: unknown }> = [];
  autoReleaseEvents: Array<{ voucherId: string; payload: unknown }> = [];

  addVoucher(v: VoucherRecord) {
    this.vouchers.set(v.code, v);
  }

  async findVoucherByCodeForUpdate(code: string) {
    return this.vouchers.get(code) ?? null;
  }

  async updateVoucherReserved(voucherId: string, reservedUntil: Date) {
    for (const v of this.vouchers.values()) {
      if (v.id === voucherId) {
        v.status = "RESERVED";
        v.reservedUntil = reservedUntil;
      }
    }
  }

  async insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: "RESERVED";
    actorType: "pos";
    actorId: string;
    payload: unknown;
  }) {
    this.events.push(input);
  }

  async insertAutoReleaseEvent(input: { voucherId: string; payload: unknown }) {
    this.autoReleaseEvents.push(input);
    for (const v of this.vouchers.values()) {
      if (v.id === input.voucherId) {
        v.status = "ACTIVE";
        v.reservedUntil = null;
      }
    }
  }
}

function makeVoucher(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
  return {
    id: "voucher-1",
    code: "BDAY-0001",
    status: "ACTIVE",
    expiresAt: new Date("2026-06-20T00:00:00Z"),
    reservedUntil: null,
    ...overrides,
  };
}

const now = new Date("2026-06-15T00:00:00Z");

describe("reserveVoucher", () => {
  let repo: FakeReserveRepo;
  let kv: InMemoryKVStore;

  beforeEach(() => {
    repo = new FakeReserveRepo();
    kv = new InMemoryKVStore();
  });

  it("reserve thành công từ ACTIVE, set reserved_until và ghi event", async () => {
    repo.addVoucher(makeVoucher());
    const result = await reserveVoucher(repo, kv, { code: "BDAY-0001", storeId: "S01" }, now);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.status).toBe("RESERVED");
    expect(result.data.reservedUntil.getTime()).toBe(now.getTime() + 180_000);
    expect(repo.vouchers.get("BDAY-0001")?.status).toBe("RESERVED");
    expect(repo.events).toHaveLength(1);
    expect(repo.events[0]).toMatchObject({ fromStatus: "ACTIVE", toStatus: "RESERVED" });
  });

  it("lỗi VOUCHER_LOCKED nếu khóa Redis đang được giữ bởi request khác", async () => {
    await kv.set("voucher-reserve-lock:BDAY-0001", "other-store", { nx: true, exSeconds: 60 });
    repo.addVoucher(makeVoucher());

    const result = await reserveVoucher(repo, kv, { code: "BDAY-0001", storeId: "S01" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VOUCHER_LOCKED");
    // Không được động vào DB khi bị chặn ở lớp khóa Redis.
    expect(repo.events).toHaveLength(0);
  });

  it("lỗi VOUCHER_NOT_FOUND và nhả khóa Redis đã lấy", async () => {
    const result = await reserveVoucher(repo, kv, { code: "NOPE", storeId: "S01" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VOUCHER_NOT_FOUND");
    expect(await kv.get("voucher-reserve-lock:NOPE")).toBeNull();
  });

  it("lỗi VOUCHER_EXPIRED và nhả khóa Redis nếu đã quá HSD", async () => {
    repo.addVoucher(makeVoucher({ expiresAt: new Date("2026-06-14T00:00:00Z") }));
    const result = await reserveVoucher(repo, kv, { code: "BDAY-0001", storeId: "S01" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VOUCHER_EXPIRED");
    expect(await kv.get("voucher-reserve-lock:BDAY-0001")).toBeNull();
  });

  it("lỗi INVALID_TRANSITION và nhả khóa Redis nếu voucher không ở trạng thái có thể reserve (vd: REDEEMED)", async () => {
    repo.addVoucher(makeVoucher({ status: "REDEEMED" }));
    const result = await reserveVoucher(repo, kv, { code: "BDAY-0001", storeId: "S01" }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_TRANSITION");
    expect(await kv.get("voucher-reserve-lock:BDAY-0001")).toBeNull();
  });

  it("lazy-expire: RESERVED quá hạn khóa cũ tự trả về ACTIVE rồi reserve lại thành công", async () => {
    repo.addVoucher(
      makeVoucher({ status: "RESERVED", reservedUntil: new Date("2026-06-14T23:00:00Z") }),
    );
    const result = await reserveVoucher(repo, kv, { code: "BDAY-0001", storeId: "S02" }, now);

    expect(result.ok).toBe(true);
    expect(repo.autoReleaseEvents).toHaveLength(1);
    expect(repo.events).toHaveLength(1);
    expect(repo.events[0]).toMatchObject({ fromStatus: "ACTIVE", toStatus: "RESERVED" });
  });

  it("clamp ttlSeconds vào khoảng 120-300 giây (2-5 phút theo SPEC)", async () => {
    repo.addVoucher(makeVoucher());
    const result = await reserveVoucher(
      repo,
      kv,
      { code: "BDAY-0001", storeId: "S01", ttlSeconds: 10 },
      now,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.reservedUntil.getTime()).toBe(now.getTime() + 120_000);
  });
});
