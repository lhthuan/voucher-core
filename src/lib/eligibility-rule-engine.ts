// Rule engine loại trừ danh mục — theo mục 6.1 của docs/VOUCHER_CORE_SPEC.md
// Module thuần: không truy cập DB. Caller (API validate/redeem) chịu trách
// nhiệm enrich basket[] với category/brand từ product_catalog trước khi gọi,
// và đọc excludedCategories/excludedBrands từ eligibility_rule_sets đang active.

export interface BasketItem {
  sku: string;
  category: string;
  brand?: string | null;
  qty: number;
  price: number; // đơn giá 1 đơn vị, VND số nguyên
}

export interface EligibilityRule {
  excludedCategories: readonly string[];
  excludedBrands: readonly string[];
}

export interface BasketLineResult extends BasketItem {
  lineTotal: number;
  eligible: boolean;
}

export interface EligibilityComputation {
  basketTotal: number;
  eligibleTotal: number;
  excludedTotal: number;
  lines: BasketLineResult[];
}

function normalize(value: string): string {
  return value.trim().toUpperCase();
}

// Một dòng giỏ hàng bị loại trừ nếu category NẰM TRONG danh mục hạn chế
// (vd: Thuốc) HOẶC brand nằm trong danh sách nhãn hạn chế (vd: Ecogreen,
// Thái Minh Miền Nam, Á Âu, Nhất Nhất) — loại trừ theo category HOẶC brand.
export function isLineEligible(item: BasketItem, rule: EligibilityRule): boolean {
  const category = normalize(item.category);
  const excludedCategories = rule.excludedCategories.map(normalize);
  if (excludedCategories.includes(category)) return false;

  if (item.brand) {
    const brand = normalize(item.brand);
    const excludedBrands = rule.excludedBrands.map(normalize);
    if (excludedBrands.includes(brand)) return false;
  }

  return true;
}

// Nhận basket[] + rule loại trừ đang active, trả về eligible_total (phần
// giỏ hàng đủ điều kiện giảm trừ) cùng basket_total và chi tiết từng dòng để
// caller lưu vào redemptions.basket_detail.
export function computeEligibility(
  basket: readonly BasketItem[],
  rule: EligibilityRule,
): EligibilityComputation {
  let basketTotal = 0;
  let eligibleTotal = 0;

  const lines: BasketLineResult[] = basket.map((item) => {
    const lineTotal = item.qty * item.price;
    const eligible = isLineEligible(item, rule);

    basketTotal += lineTotal;
    if (eligible) eligibleTotal += lineTotal;

    return { ...item, lineTotal, eligible };
  });

  return {
    basketTotal,
    eligibleTotal,
    excludedTotal: basketTotal - eligibleTotal,
    lines,
  };
}
