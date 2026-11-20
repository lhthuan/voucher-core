import { describe, expect, it } from "vitest";
import {
  ACTORS_BY_STATUS,
  VALID_TRANSITIONS,
  VOUCHER_STATUSES,
  canTransition,
  isActorAllowed,
  nextStatusAfterReinstate,
  validateTransition,
  type ActorType,
  type VoucherStatus,
} from "./voucher-state-machine";

describe("canTransition", () => {
  it("cho phép đúng các cạnh hợp lệ theo mục 3 SPEC", () => {
    expect(canTransition("IMPORTED", "ALLOCATED")).toBe(true);
    expect(canTransition("ALLOCATED", "DELIVERED")).toBe(true);
    expect(canTransition("DELIVERED", "ACTIVE")).toBe(true);
    expect(canTransition("ACTIVE", "RESERVED")).toBe(true);
    expect(canTransition("RESERVED", "REDEEMED")).toBe(true);
    expect(canTransition("RESERVED", "ACTIVE")).toBe(true); // timeout/hủy thanh toán
    expect(canTransition("REDEEMED", "REINSTATED")).toBe(true);
    expect(canTransition("REINSTATED", "ACTIVE")).toBe(true);
    expect(canTransition("REINSTATED", "EXPIRED")).toBe(true);
    expect(canTransition("DELIVERED", "EXPIRED")).toBe(true);
    expect(canTransition("ACTIVE", "EXPIRED")).toBe(true);
    // Ngoài SPEC gốc (2026-07-13): đối soát ERP có thể đánh dấu REDEEMED
    // thẳng từ ACTIVE mà không qua RESERVED (voucher dùng ở hệ thống ngoài
    // luồng /reserve+/redeem của Core).
    expect(canTransition("ACTIVE", "REDEEMED")).toBe(true);
  });

  it("từ chối các cạnh không có trong SPEC", () => {
    expect(canTransition("IMPORTED", "DELIVERED")).toBe(false); // bỏ qua ALLOCATED
    expect(canTransition("IMPORTED", "ACTIVE")).toBe(false);
    expect(canTransition("EXPIRED", "ACTIVE")).toBe(false);
    expect(canTransition("REDEEMED", "ACTIVE")).toBe(false); // phải qua REINSTATED
    expect(canTransition("VOIDED", "ACTIVE")).toBe(false);
  });

  it("bất kỳ trạng thái nào (trừ VOIDED) đều có thể chuyển sang VOIDED", () => {
    for (const status of VOUCHER_STATUSES) {
      if (status === "VOIDED") continue;
      expect(canTransition(status, "VOIDED")).toBe(true);
    }
  });

  it("VOIDED là trạng thái cuối, không có cạnh đi ra", () => {
    expect(VALID_TRANSITIONS.VOIDED).toHaveLength(0);
  });
});

describe("isActorAllowed", () => {
  it("khớp đúng cột 'Ai kích hoạt' của mục 3 SPEC", () => {
    expect(isActorAllowed("RESERVED", "pos")).toBe(true);
    expect(isActorAllowed("REDEEMED", "pos")).toBe(true);
    expect(isActorAllowed("EXPIRED", "cron")).toBe(true);
    expect(isActorAllowed("VOIDED", "admin")).toBe(true);
    expect(isActorAllowed("REINSTATED", "pos")).toBe(true);
    expect(isActorAllowed("REINSTATED", "admin")).toBe(true);
    expect(isActorAllowed("REDEEMED", "system")).toBe(true); // đối soát ERP (2026-07-13)
  });

  it("từ chối actor không được phép cho trạng thái đích", () => {
    expect(isActorAllowed("RESERVED", "admin")).toBe(false); // chỉ POS được reserve
    expect(isActorAllowed("EXPIRED", "admin")).toBe(false); // chỉ cron
    expect(isActorAllowed("VOIDED", "pos")).toBe(false); // chỉ admin (maker-checker)
    expect(isActorAllowed("REDEEMED", "admin")).toBe(false);
  });
});

describe("validateTransition", () => {
  it("trả ok=true khi cạnh hợp lệ và actor được phép", () => {
    const result = validateTransition({
      from: "ACTIVE",
      to: "RESERVED",
      actorType: "pos",
    });
    expect(result.ok).toBe(true);
  });

  it("trả lỗi INVALID_TRANSITION khi cạnh không tồn tại trong đồ thị", () => {
    const result = validateTransition({
      from: "IMPORTED",
      to: "REDEEMED",
      actorType: "pos",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_TRANSITION");
    }
  });

  it("trả lỗi ACTOR_NOT_ALLOWED khi cạnh hợp lệ nhưng actor sai", () => {
    const result = validateTransition({
      from: "ACTIVE",
      to: "RESERVED",
      actorType: "admin", // reserve chỉ do API POS kích hoạt
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("ACTOR_NOT_ALLOWED");
    }
  });

  it("cho phép đối soát ERP đánh dấu REDEEMED thẳng từ ACTIVE với actor system", () => {
    const result = validateTransition({ from: "ACTIVE", to: "REDEEMED", actorType: "system" });
    expect(result.ok).toBe(true);
  });

  it("ưu tiên báo INVALID_TRANSITION trước khi kiểm tra actor", () => {
    const result = validateTransition({
      from: "VOIDED",
      to: "ACTIVE",
      actorType: "admin",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_TRANSITION");
    }
  });

  it("toàn bộ đồ thị VALID_TRANSITIONS đều có ít nhất một actor hợp lệ khớp ACTORS_BY_STATUS", () => {
    for (const from of VOUCHER_STATUSES) {
      for (const to of VALID_TRANSITIONS[from]) {
        const allowedActors = ACTORS_BY_STATUS[to];
        expect(allowedActors.length).toBeGreaterThan(0);
        for (const actorType of allowedActors as readonly ActorType[]) {
          const result = validateTransition({ from, to, actorType });
          expect(result.ok).toBe(true);
        }
      }
    }
  });
});

describe("nextStatusAfterReinstate", () => {
  it("về ACTIVE nếu còn trong hạn gốc (expires_at ở tương lai)", () => {
    const now = new Date("2026-06-10T00:00:00Z");
    const expiresAt = new Date("2026-06-15T00:00:00Z");
    expect(nextStatusAfterReinstate(expiresAt, now)).toBe("ACTIVE");
  });

  it("về EXPIRED nếu đã quá hạn gốc (expires_at ở quá khứ)", () => {
    const now = new Date("2026-06-20T00:00:00Z");
    const expiresAt = new Date("2026-06-15T00:00:00Z");
    expect(nextStatusAfterReinstate(expiresAt, now)).toBe("EXPIRED");
  });

  it("về EXPIRED nếu đúng thời điểm hết hạn (không còn hiệu lực)", () => {
    const now = new Date("2026-06-15T00:00:00Z");
    const expiresAt = new Date("2026-06-15T00:00:00Z");
    expect(nextStatusAfterReinstate(expiresAt, now)).toBe("EXPIRED");
  });

  it("về ACTIVE nếu voucher không có expires_at (không áp dụng HSD động)", () => {
    const now = new Date("2026-06-15T00:00:00Z");
    expect(nextStatusAfterReinstate(null, now)).toBe("ACTIVE");
  });
});

describe("tính toàn vẹn dữ liệu enum", () => {
  it("VOUCHER_STATUSES khớp đầy đủ 9 trạng thái của mục 3 SPEC", () => {
    const expected: VoucherStatus[] = [
      "IMPORTED",
      "ALLOCATED",
      "DELIVERED",
      "ACTIVE",
      "RESERVED",
      "REDEEMED",
      "REINSTATED",
      "EXPIRED",
      "VOIDED",
    ];
    expect([...VOUCHER_STATUSES]).toEqual(expected);
  });
});
