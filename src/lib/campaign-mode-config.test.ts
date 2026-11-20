import { describe, expect, it } from "vitest";
import { modeConfigSchema, defaultModeConfig } from "./campaign-mode-config";

describe("modeConfigSchema", () => {
  it("chấp nhận direct không cần field nào khác", () => {
    const result = modeConfigSchema.safeParse({ mode: "direct" });
    expect(result.success).toBe(true);
  });

  it("branch_pool: requireCustomerIdAtClaim mặc định false nếu không truyền", () => {
    const result = modeConfigSchema.safeParse({ mode: "branch_pool" });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toMatchObject({ mode: "branch_pool", requireCustomerIdAtClaim: false });
  });

  it("branch_pool: giữ đúng giá trị requireCustomerIdAtClaim=true nếu truyền", () => {
    const result = modeConfigSchema.safeParse({ mode: "branch_pool", requireCustomerIdAtClaim: true });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toMatchObject({ requireCustomerIdAtClaim: true });
  });

  it("chấp nhận weighted_random", () => {
    const result = modeConfigSchema.safeParse({ mode: "weighted_random" });
    expect(result.success).toBe(true);
  });

  it("từ chối mode không hợp lệ", () => {
    const result = modeConfigSchema.safeParse({ mode: "invalid_mode" });
    expect(result.success).toBe(false);
  });

  it("bỏ qua field thuộc mode khác lẫn vào (vd requireCustomerIdAtClaim trên direct), không lỗi cứng", () => {
    // zod discriminated union strip field lạ theo variant đã khớp — field đó
    // KHÔNG được giữ lại trong kết quả. Xác nhận hành vi này rõ ràng thay vì
    // giả định (không phải "lỗi cứng" như tên biến ban đầu có thể gây hiểu nhầm).
    const result = modeConfigSchema.safeParse({ mode: "direct", requireCustomerIdAtClaim: true });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).not.toHaveProperty("requireCustomerIdAtClaim");
  });
});

describe("defaultModeConfig", () => {
  it("direct -> {mode:direct}", () => {
    expect(defaultModeConfig("direct")).toEqual({ mode: "direct" });
  });

  it("branch_pool -> requireCustomerIdAtClaim false mặc định", () => {
    expect(defaultModeConfig("branch_pool")).toEqual({ mode: "branch_pool", requireCustomerIdAtClaim: false });
  });

  it("weighted_random -> {mode:weighted_random}", () => {
    expect(defaultModeConfig("weighted_random")).toEqual({ mode: "weighted_random" });
  });
});
