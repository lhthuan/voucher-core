import { describe, expect, it } from "vitest";
import {
  computeEligibility,
  isLineEligible,
  type BasketItem,
  type EligibilityRule,
} from "./eligibility-rule-engine";

// Rule mẫu khớp mục 4/6.1 SPEC: excluded_categories {'THUOC'},
// excluded_brands {'ECOGREEN','THAI_MINH_MN','A_AU','NHAT_NHAT'}
const rule: EligibilityRule = {
  excludedCategories: ["THUOC"],
  excludedBrands: ["ECOGREEN", "THAI_MINH_MN", "A_AU", "NHAT_NHAT"],
};

describe("isLineEligible", () => {
  it("loại trừ sản phẩm thuộc danh mục Thuốc", () => {
    const item: BasketItem = {
      sku: "THUOC001",
      category: "THUOC",
      brand: "OTHER_BRAND",
      qty: 1,
      price: 50_000,
    };
    expect(isLineEligible(item, rule)).toBe(false);
  });

  it("loại trừ sản phẩm thuộc nhãn hạn chế dù không phải danh mục Thuốc", () => {
    const item: BasketItem = {
      sku: "TPCN001",
      category: "TPCN",
      brand: "Ecogreen", // không phân biệt hoa/thường
      qty: 2,
      price: 100_000,
    };
    expect(isLineEligible(item, rule)).toBe(false);
  });

  it("cho phép sản phẩm không thuộc danh mục/nhãn hạn chế", () => {
    const item: BasketItem = {
      sku: "TP001",
      category: "TIEU_DUNG",
      brand: "OTHER_BRAND",
      qty: 1,
      price: 30_000,
    };
    expect(isLineEligible(item, rule)).toBe(true);
  });

  it("cho phép sản phẩm không có brand nếu category không bị loại trừ", () => {
    const item: BasketItem = {
      sku: "TP002",
      category: "TIEU_DUNG",
      qty: 1,
      price: 20_000,
    };
    expect(isLineEligible(item, rule)).toBe(true);
  });
});

describe("computeEligibility", () => {
  it("chỉ tính eligible_total trên phần giỏ hàng đủ điều kiện, giỏ hàng có Thuốc + nhãn hạn chế", () => {
    const basket: BasketItem[] = [
      { sku: "THUOC001", category: "THUOC", brand: "DHG", qty: 2, price: 50_000 }, // 100,000 loại trừ (category)
      { sku: "TPCN001", category: "TPCN", brand: "NHAT_NHAT", qty: 1, price: 80_000 }, // 80,000 loại trừ (brand)
      { sku: "TP001", category: "TIEU_DUNG", brand: "OTHER", qty: 3, price: 20_000 }, // 60,000 đủ điều kiện
      { sku: "TP002", category: "MY_PHAM", qty: 1, price: 150_000 }, // 150,000 đủ điều kiện
    ];

    const result = computeEligibility(basket, rule);

    expect(result.basketTotal).toBe(100_000 + 80_000 + 60_000 + 150_000); // 390,000
    expect(result.eligibleTotal).toBe(60_000 + 150_000); // 210,000
    expect(result.excludedTotal).toBe(100_000 + 80_000); // 180,000
    expect(result.lines.find((l) => l.sku === "THUOC001")?.eligible).toBe(false);
    expect(result.lines.find((l) => l.sku === "TPCN001")?.eligible).toBe(false);
    expect(result.lines.find((l) => l.sku === "TP001")?.eligible).toBe(true);
    expect(result.lines.find((l) => l.sku === "TP002")?.eligible).toBe(true);
  });

  it("giỏ hàng toàn sản phẩm đủ điều kiện → eligible_total = basket_total", () => {
    const basket: BasketItem[] = [
      { sku: "TP001", category: "TIEU_DUNG", qty: 2, price: 25_000 },
      { sku: "TP002", category: "MY_PHAM", qty: 1, price: 100_000 },
    ];
    const result = computeEligibility(basket, rule);
    expect(result.eligibleTotal).toBe(result.basketTotal);
    expect(result.excludedTotal).toBe(0);
  });

  it("giỏ hàng toàn sản phẩm bị loại trừ → eligible_total = 0", () => {
    const basket: BasketItem[] = [
      { sku: "THUOC001", category: "THUOC", qty: 1, price: 50_000 },
      { sku: "THUOC002", category: "THUOC", qty: 1, price: 30_000 },
    ];
    const result = computeEligibility(basket, rule);
    expect(result.eligibleTotal).toBe(0);
    expect(result.excludedTotal).toBe(result.basketTotal);
  });

  it("giỏ hàng rỗng → mọi tổng đều bằng 0", () => {
    const result = computeEligibility([], rule);
    expect(result.basketTotal).toBe(0);
    expect(result.eligibleTotal).toBe(0);
    expect(result.excludedTotal).toBe(0);
    expect(result.lines).toHaveLength(0);
  });
});
