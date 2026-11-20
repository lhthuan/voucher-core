import { describe, expect, it } from "vitest";
import { checkGameRule, startOfDayVN, type GameRuleConfig } from "./game-rule-check";

const now = new Date("2026-08-15T10:00:00Z"); // 17:00 giờ VN

function makeRule(overrides: Partial<GameRuleConfig> = {}): GameRuleConfig {
  return {
    id: "rule-1",
    active: true,
    startsAt: new Date("2026-08-01T00:00:00Z"),
    endsAt: new Date("2026-08-31T00:00:00Z"),
    maxPlaysPerCustomerPerDay: 3,
    maxPlaysPerCustomerTotal: 10,
    messages: {},
    ...overrides,
  };
}

describe("startOfDayVN", () => {
  it("quy đổi đúng 0h giờ VN cho 1 thời điểm bất kỳ trong ngày", () => {
    // 2026-08-15T10:00:00Z = 2026-08-15T17:00:00+07:00 -> 0h cùng ngày VN = 2026-08-14T17:00:00Z
    expect(startOfDayVN(now).toISOString()).toBe("2026-08-14T17:00:00.000Z");
  });
});

describe("checkGameRule", () => {
  it("lỗi GAME_RULE_INACTIVE nếu active=false", () => {
    const result = checkGameRule(makeRule({ active: false }), "0912345678", now, 0, 0);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("GAME_RULE_INACTIVE");
      expect(result.error.message).toBe("Chương trình hiện không hoạt động");
    }
  });

  it("lỗi GAME_RULE_INACTIVE nếu ngoài khoảng starts_at/ends_at", () => {
    const rule = makeRule({ startsAt: new Date("2026-09-01T00:00:00Z"), endsAt: new Date("2026-09-30T00:00:00Z") });
    const result = checkGameRule(rule, "0912345678", now, 0, 0);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("GAME_RULE_INACTIVE");
  });

  it("lỗi INVALID_PHONE_FORMAT nếu SĐT thiếu/thừa số", () => {
    const result = checkGameRule(makeRule(), "091234567", now, 0, 0);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID_PHONE_FORMAT");
      expect(result.error.message).toBe("Số điện thoại không hợp lệ");
    }
  });

  it("lỗi DAILY_LIMIT_EXCEEDED khi đã đạt giới hạn ngày", () => {
    const result = checkGameRule(makeRule({ maxPlaysPerCustomerPerDay: 3 }), "0912345678", now, 3, 0);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("DAILY_LIMIT_EXCEEDED");
      expect(result.error.message).toBe("Đã hết số lượt chơi trong ngày");
    }
  });

  it("lỗi TOTAL_LIMIT_EXCEEDED khi đã đạt giới hạn toàn chương trình (dù còn lượt ngày)", () => {
    const result = checkGameRule(makeRule({ maxPlaysPerCustomerTotal: 10 }), "0912345678", now, 0, 10);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("TOTAL_LIMIT_EXCEEDED");
  });

  it("OK: còn lượt ngày, trả đúng remainingToday + remainingMessage render {remaining}", () => {
    const result = checkGameRule(makeRule({ maxPlaysPerCustomerPerDay: 3 }), "0912345678", now, 1, 1);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.remainingToday).toBe(1); // 3 - 1 (đã chơi) - 1 (lượt này) = 1
      expect(result.remainingMessage).toBe("Số lần chơi của bạn còn lại trong ngày là 1 lượt");
    }
  });

  it("giới hạn ngày/tổng NULL = không giới hạn, luôn OK, remainingToday=null", () => {
    const rule = makeRule({ maxPlaysPerCustomerPerDay: null, maxPlaysPerCustomerTotal: null });
    const result = checkGameRule(rule, "0912345678", now, 999, 9999);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.remainingToday).toBeNull();
      expect(result.remainingMessage).toBeNull();
    }
  });

  it("message rơi về default khi admin chưa cấu hình key đó, dùng đúng message admin đã cấu hình cho key khác", () => {
    const rule = makeRule({ maxPlaysPerCustomerPerDay: 1, messages: { daily_limit_exceeded: "Bạn đã hết lượt hôm nay rồi nhé!" } });
    const result = checkGameRule(rule, "0912345678", now, 1, 0);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toBe("Bạn đã hết lượt hôm nay rồi nhé!");
  });
});
