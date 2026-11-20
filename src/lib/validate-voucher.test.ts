import { describe, expect, it } from "vitest";
import { validateVoucher, type ValidateRepo, type VoucherRecord } from "./validate-voucher";
import type { EligibilityRule, BasketItem } from "./eligibility-rule-engine";

const rule: EligibilityRule = {
  excludedCategories: ["THUOC"],
  excludedBrands: ["ECOGREEN"],
};

class FakeValidateRepo implements ValidateRepo {
  constructor(private voucher: VoucherRecord | null) {}
  async findVoucherByCode() {
    return this.voucher;
  }
  async getActiveRuleSet() {
    return rule;
  }
}

function makeVoucher(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
  return {
    id: "voucher-1",
    code: "BDAY-0001",
    denomination: 50_000,
    status: "ACTIVE",
    customerPhone: "0912345678",
    expiresAt: new Date("2026-06-20T00:00:00Z"),
    ...overrides,
  };
}

const now = new Date("2026-06-15T00:00:00Z");
const basket: BasketItem[] = [
  { sku: "THUOC001", category: "THUOC", qty: 1, price: 100_000 },
  { sku: "TP001", category: "TIEU_DUNG", qty: 1, price: 40_000 },
];

describe("validateVoucher", () => {
  it("lỗi VOUCHER_NOT_FOUND khi mã không tồn tại", async () => {
    const repo = new FakeValidateRepo(null);
    const result = await validateVoucher(repo, { code: "NOPE", storeId: "S01", basket }, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VOUCHER_NOT_FOUND");
  });

  it("valid=true khi voucher ACTIVE và chưa hết hạn, tính đúng eligible_total", async () => {
    const repo = new FakeValidateRepo(makeVoucher());
    const result = await validateVoucher(repo, { code: "BDAY-0001", storeId: "S01", basket }, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.valid).toBe(true);
    expect(result.data.reason).toBeNull();
    expect(result.data.basketTotal).toBe(140_000);
    expect(result.data.eligibleTotal).toBe(40_000); // loại trừ THUOC001
    expect(result.data.projectedAppliedAmount).toBe(40_000); // capped bởi eligible_total
  });

  it("valid=true khi voucher đang RESERVED (đang giữ để redeem)", async () => {
    const repo = new FakeValidateRepo(makeVoucher({ status: "RESERVED" }));
    const result = await validateVoucher(repo, { code: "BDAY-0001", storeId: "S01", basket }, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.valid).toBe(true);
  });

  it("valid=false với reason VOUCHER_EXPIRED nếu đã quá HSD dù status vẫn ACTIVE", async () => {
    const repo = new FakeValidateRepo(makeVoucher({ expiresAt: new Date("2026-06-14T00:00:00Z") }));
    const result = await validateVoucher(repo, { code: "BDAY-0001", storeId: "S01", basket }, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.valid).toBe(false);
    expect(result.data.reason).toBe("VOUCHER_EXPIRED");
  });

  it("valid=false với reason theo status nếu voucher đã REDEEMED/VOIDED/...", async () => {
    const repo = new FakeValidateRepo(makeVoucher({ status: "REDEEMED" }));
    const result = await validateVoucher(repo, { code: "BDAY-0001", storeId: "S01", basket }, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.valid).toBe(false);
    expect(result.data.reason).toBe("VOUCHER_STATUS_REDEEMED");
  });

  it("phoneMatches=true khi SĐT trùng khớp", async () => {
    const repo = new FakeValidateRepo(makeVoucher());
    const result = await validateVoucher(
      repo,
      { code: "BDAY-0001", phone: "0912345678", storeId: "S01", basket },
      now,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.phoneMatches).toBe(true);
  });

  it("phoneMatches=false khi SĐT không khớp (không tự động chặn valid)", async () => {
    const repo = new FakeValidateRepo(makeVoucher());
    const result = await validateVoucher(
      repo,
      { code: "BDAY-0001", phone: "0999999999", storeId: "S01", basket },
      now,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.phoneMatches).toBe(false);
    expect(result.data.valid).toBe(true); // API chỉ báo hiệu, quyết định cuối là nghiệp vụ downstream
  });

  it("phoneMatches=null khi không truyền phone", async () => {
    const repo = new FakeValidateRepo(makeVoucher());
    const result = await validateVoucher(repo, { code: "BDAY-0001", storeId: "S01", basket }, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.phoneMatches).toBeNull();
  });
});
