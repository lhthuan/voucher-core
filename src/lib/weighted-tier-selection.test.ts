import { describe, expect, it } from "vitest";
import { pickWeightedTier, type TierState } from "./weighted-tier-selection";

function tier(overrides: Partial<TierState>): TierState {
  return { codePrefix: "DD38-", denomination: 38_000, oddsWeight: 30, remaining: 10, ...overrides };
}

describe("pickWeightedTier", () => {
  it("trả về null nếu không có tier nào", () => {
    expect(pickWeightedTier([], () => 0.5)).toBeNull();
  });

  it("trả về null nếu mọi tier đều hết hàng", () => {
    const tiers = [tier({ remaining: 0 }), tier({ codePrefix: "DD68-", remaining: 0 })];
    expect(pickWeightedTier(tiers, () => 0.5)).toBeNull();
  });

  it("bỏ qua tier oddsWeight=0 (không tính vào mẫu random dù còn hàng)", () => {
    const tiers = [tier({ codePrefix: "A-", oddsWeight: 0, remaining: 10 }), tier({ codePrefix: "B-", oddsWeight: 10, remaining: 10 })];
    const result = pickWeightedTier(tiers, () => 0.01);
    expect(result?.codePrefix).toBe("B-");
  });

  it("chỉ 1 tier còn hàng -> luôn chọn đúng tier đó bất kể randomFn trả gì", () => {
    const tiers = [tier({ codePrefix: "ONLY-", oddsWeight: 30, remaining: 1 })];
    expect(pickWeightedTier(tiers, () => 0)!.codePrefix).toBe("ONLY-");
    expect(pickWeightedTier(tiers, () => 0.999)!.codePrefix).toBe("ONLY-");
  });

  it("random=0 luôn rơi vào tier ĐẦU TIÊN trong mảng", () => {
    const tiers = [tier({ codePrefix: "A-", oddsWeight: 30 }), tier({ codePrefix: "B-", oddsWeight: 70 })];
    expect(pickWeightedTier(tiers, () => 0)!.codePrefix).toBe("A-");
  });

  it("random ngay biên giữa 2 tier rơi đúng tier thứ 2 (r < weight của A thì chọn A, ngược lại sang B)", () => {
    // totalWeight=100, r = 0.3*100=30 -> A có weight 30 -> r(30) không < 30 -> sang B
    const tiers = [tier({ codePrefix: "A-", oddsWeight: 30 }), tier({ codePrefix: "B-", oddsWeight: 70 })];
    expect(pickWeightedTier(tiers, () => 0.3)!.codePrefix).toBe("B-");
    // r = 0.29*100=29 < 30 -> vẫn A
    expect(pickWeightedTier(tiers, () => 0.29)!.codePrefix).toBe("A-");
  });

  it("random gần 1 rơi vào tier CUỐI", () => {
    const tiers = [tier({ codePrefix: "A-", oddsWeight: 30 }), tier({ codePrefix: "B-", oddsWeight: 70 })];
    expect(pickWeightedTier(tiers, () => 0.999999)!.codePrefix).toBe("B-");
  });

  it("tự phân bổ lại tỷ lệ khi 1 tier hết hàng: 3 tier 30/40/30, tier 30 đầu hết -> chỉ còn xét 40/30 trên tổng 70", () => {
    const tiers = [
      tier({ codePrefix: "A-30", oddsWeight: 30, remaining: 0 }), // hết hàng, bị loại
      tier({ codePrefix: "B-40", oddsWeight: 40, remaining: 5 }),
      tier({ codePrefix: "C-30", oddsWeight: 30, remaining: 5 }),
    ];
    // totalWeight còn lại (loại A) = 70. r = 0.5*70 = 35 -> B(40) chưa hết -> 35<40 -> B
    expect(pickWeightedTier(tiers, () => 0.5)!.codePrefix).toBe("B-40");
    // r gần 1 -> 0.99*70=69.3 -> vượt qua B(40) còn 29.3, < C(30) -> C
    expect(pickWeightedTier(tiers, () => 0.99)!.codePrefix).toBe("C-30");
    // Xác nhận A-30 KHÔNG BAO GIỜ được chọn dù randomFn quét toàn bộ [0,1)
    for (let i = 0; i < 20; i++) {
      const r = i / 20;
      expect(pickWeightedTier(tiers, () => r)?.codePrefix).not.toBe("A-30");
    }
  });

  it("phân phối thống kê xấp xỉ đúng tỷ lệ khai báo qua nhiều lượt (kiểm tra bằng random thật)", () => {
    const tiers = [tier({ codePrefix: "A-", oddsWeight: 30, remaining: 1000 }), tier({ codePrefix: "B-", oddsWeight: 70, remaining: 1000 })];
    let countA = 0;
    const N = 5000;
    for (let i = 0; i < N; i++) {
      if (pickWeightedTier(tiers, Math.random)?.codePrefix === "A-") countA++;
    }
    const ratio = countA / N;
    expect(ratio).toBeGreaterThan(0.25);
    expect(ratio).toBeLessThan(0.35);
  });
});
