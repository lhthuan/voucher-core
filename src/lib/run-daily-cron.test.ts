import { describe, expect, it, beforeEach } from "vitest";
import { runDailyCron, type CronRepo, type ReinstatedCandidate, type VoucherCandidate } from "./run-daily-cron";
import type { ActorType, VoucherStatus } from "./voucher-state-machine";

interface StoredVoucher {
  id: string;
  code: string;
  status: VoucherStatus;
  expiresAt: Date | null;
  reservedUntil: Date | null;
}

class FakeCronRepo implements CronRepo {
  vouchers = new Map<string, StoredVoucher>(); // key = id
  events: Array<{ voucherId: string; fromStatus: VoucherStatus; toStatus: VoucherStatus; actorType: ActorType }> = [];
  lockCalls = 0;

  addVoucher(v: StoredVoucher) {
    this.vouchers.set(v.id, v);
  }

  async findReservedPastDeadline(now: Date): Promise<VoucherCandidate[]> {
    return [...this.vouchers.values()]
      .filter((v) => v.status === "RESERVED" && v.reservedUntil && v.reservedUntil.getTime() <= now.getTime())
      .map((v) => ({ id: v.id, code: v.code }));
  }

  async findExpirableVouchers(now: Date): Promise<VoucherCandidate[]> {
    return [...this.vouchers.values()]
      .filter(
        (v) =>
          (v.status === "ACTIVE" || v.status === "DELIVERED") &&
          v.expiresAt &&
          v.expiresAt.getTime() <= now.getTime(),
      )
      .map((v) => ({ id: v.id, code: v.code }));
  }

  async findReinstatedVouchers(): Promise<ReinstatedCandidate[]> {
    return [...this.vouchers.values()]
      .filter((v) => v.status === "REINSTATED")
      .map((v) => ({ id: v.id, code: v.code, expiresAt: v.expiresAt }));
  }

  async lockVoucher(voucherId: string) {
    this.lockCalls++;
    const v = this.vouchers.get(voucherId);
    return v ? { status: v.status } : null;
  }

  async updateVoucherStatus(voucherId: string, status: VoucherStatus) {
    const v = this.vouchers.get(voucherId);
    if (v) v.status = status;
  }

  async insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorType: ActorType;
  }) {
    this.events.push(input);
  }
}

const now = new Date("2026-07-14T00:00:00Z");

describe("runDailyCron", () => {
  let repo: FakeCronRepo;

  beforeEach(() => {
    repo = new FakeCronRepo();
  });

  it("không có voucher nào cần xử lý → mọi bộ đếm = 0", async () => {
    const result = await runDailyCron(repo, now);
    expect(result).toMatchObject({
      releasedReservations: 0,
      expiredCount: 0,
      reinstatedResolved: { toActive: 0, toExpired: 0 },
    });
    expect(result.outcomes).toHaveLength(0);
  });

  it("nhả khóa RESERVED quá hạn về ACTIVE, ghi event actor system", async () => {
    repo.addVoucher({
      id: "v1",
      code: "V-0001",
      status: "RESERVED",
      expiresAt: new Date("2026-08-01T00:00:00Z"),
      reservedUntil: new Date("2026-07-13T23:00:00Z"), // đã qua now
    });
    const result = await runDailyCron(repo, now);

    expect(result.releasedReservations).toBe(1);
    expect(repo.vouchers.get("v1")?.status).toBe("ACTIVE");
    expect(repo.events).toHaveLength(1);
    expect(repo.events[0]).toMatchObject({ fromStatus: "RESERVED", toStatus: "ACTIVE", actorType: "system" });
  });

  it("KHÔNG động vào RESERVED chưa quá hạn khóa", async () => {
    repo.addVoucher({
      id: "v1",
      code: "V-0001",
      status: "RESERVED",
      expiresAt: null,
      reservedUntil: new Date("2026-07-14T01:00:00Z"), // vẫn còn hạn
    });
    const result = await runDailyCron(repo, now);
    expect(result.releasedReservations).toBe(0);
    expect(repo.vouchers.get("v1")?.status).toBe("RESERVED");
  });

  it("hết hạn ACTIVE quá HSD → EXPIRED, actor cron", async () => {
    repo.addVoucher({
      id: "v1",
      code: "V-0001",
      status: "ACTIVE",
      expiresAt: new Date("2026-07-13T00:00:00Z"),
      reservedUntil: null,
    });
    const result = await runDailyCron(repo, now);

    expect(result.expiredCount).toBe(1);
    expect(repo.vouchers.get("v1")?.status).toBe("EXPIRED");
    expect(repo.events).toHaveLength(1);
    expect(repo.events[0]).toMatchObject({ fromStatus: "ACTIVE", toStatus: "EXPIRED", actorType: "cron" });
  });

  it("hết hạn DELIVERED quá HSD → EXPIRED (đúng đồ thị mục 3 SPEC)", async () => {
    repo.addVoucher({
      id: "v1",
      code: "V-0001",
      status: "DELIVERED",
      expiresAt: new Date("2026-07-13T00:00:00Z"),
      reservedUntil: null,
    });
    const result = await runDailyCron(repo, now);
    expect(result.expiredCount).toBe(1);
    expect(repo.vouchers.get("v1")?.status).toBe("EXPIRED");
  });

  it("RESERVED vừa được nhả khóa mà cũng đã quá HSD → tiếp tục bị EXPIRED trong cùng lần chạy", async () => {
    repo.addVoucher({
      id: "v1",
      code: "V-0001",
      status: "RESERVED",
      expiresAt: new Date("2026-07-13T00:00:00Z"), // đã quá HSD
      reservedUntil: new Date("2026-07-13T23:00:00Z"), // khóa cũng đã hết hạn
    });
    const result = await runDailyCron(repo, now);

    expect(result.releasedReservations).toBe(1);
    expect(result.expiredCount).toBe(1);
    expect(repo.vouchers.get("v1")?.status).toBe("EXPIRED");
    expect(repo.events.map((e) => [e.fromStatus, e.toStatus])).toEqual([
      ["RESERVED", "ACTIVE"],
      ["ACTIVE", "EXPIRED"],
    ]);
  });

  it("REINSTATED còn trong HSD gốc → về ACTIVE, actor system", async () => {
    repo.addVoucher({
      id: "v1",
      code: "V-0001",
      status: "REINSTATED",
      expiresAt: new Date("2026-07-20T00:00:00Z"), // còn hạn
      reservedUntil: null,
    });
    const result = await runDailyCron(repo, now);

    expect(result.reinstatedResolved).toEqual({ toActive: 1, toExpired: 0 });
    expect(repo.vouchers.get("v1")?.status).toBe("ACTIVE");
    expect(repo.events[0]).toMatchObject({ fromStatus: "REINSTATED", toStatus: "ACTIVE", actorType: "system" });
  });

  it("REINSTATED đã quá HSD gốc → về EXPIRED, actor cron", async () => {
    repo.addVoucher({
      id: "v1",
      code: "V-0001",
      status: "REINSTATED",
      expiresAt: new Date("2026-07-10T00:00:00Z"), // đã quá hạn
      reservedUntil: null,
    });
    const result = await runDailyCron(repo, now);

    expect(result.reinstatedResolved).toEqual({ toActive: 0, toExpired: 1 });
    expect(repo.vouchers.get("v1")?.status).toBe("EXPIRED");
    expect(repo.events[0]).toMatchObject({ fromStatus: "REINSTATED", toStatus: "EXPIRED", actorType: "cron" });
  });

  it("bỏ qua an toàn (applied=false) nếu trạng thái đã đổi khi khóa lại (race)", async () => {
    repo.addVoucher({
      id: "v1",
      code: "V-0001",
      status: "ACTIVE",
      expiresAt: new Date("2026-07-13T00:00:00Z"),
      reservedUntil: null,
    });
    // Giả lập voucher đã bị VOIDED bởi 1 request khác giữa lúc quét danh
    // sách ứng viên và lúc cron thực sự khóa để update.
    const originalLock = repo.lockVoucher.bind(repo);
    let callCount = 0;
    repo.lockVoucher = async (id: string) => {
      callCount++;
      if (callCount === 1) {
        const v = repo.vouchers.get(id);
        if (v) v.status = "VOIDED";
      }
      return originalLock(id);
    };

    const result = await runDailyCron(repo, now);
    expect(result.expiredCount).toBe(0);
    expect(result.outcomes[0]).toMatchObject({ applied: false, fromStatus: "VOIDED" });
    expect(repo.vouchers.get("v1")?.status).toBe("VOIDED"); // giữ nguyên, không ghi đè
  });

  it("xử lý nhiều voucher độc lập trong cả 3 bước, tổng hợp đúng bộ đếm", async () => {
    repo.addVoucher({ id: "v1", code: "RESERVED-1", status: "RESERVED", expiresAt: null, reservedUntil: new Date("2026-07-13T00:00:00Z") });
    repo.addVoucher({ id: "v2", code: "ACTIVE-EXPIRED-1", status: "ACTIVE", expiresAt: new Date("2026-07-01T00:00:00Z"), reservedUntil: null });
    repo.addVoucher({ id: "v3", code: "REINSTATED-ACTIVE-1", status: "REINSTATED", expiresAt: new Date("2026-12-01T00:00:00Z"), reservedUntil: null });
    repo.addVoucher({ id: "v4", code: "REINSTATED-EXPIRED-1", status: "REINSTATED", expiresAt: new Date("2026-01-01T00:00:00Z"), reservedUntil: null });
    repo.addVoucher({ id: "v5", code: "UNTOUCHED-VOIDED", status: "VOIDED", expiresAt: null, reservedUntil: null });

    const result = await runDailyCron(repo, now);

    expect(result.releasedReservations).toBe(1);
    expect(result.expiredCount).toBe(1);
    expect(result.reinstatedResolved).toEqual({ toActive: 1, toExpired: 1 });
    expect(repo.vouchers.get("v5")?.status).toBe("VOIDED"); // không đụng tới
  });
});
