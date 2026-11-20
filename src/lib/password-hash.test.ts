import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password-hash";

describe("hashPassword / verifyPassword", () => {
  it("verify trả true với đúng mật khẩu", async () => {
    const hash = await hashPassword("Sup3rSecret!");
    expect(await verifyPassword("Sup3rSecret!", hash)).toBe(true);
  });

  it("verify trả false với sai mật khẩu", async () => {
    const hash = await hashPassword("Sup3rSecret!");
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("2 lần hash cùng 1 mật khẩu ra 2 chuỗi khác nhau (salt ngẫu nhiên)", async () => {
    const a = await hashPassword("Sup3rSecret!");
    const b = await hashPassword("Sup3rSecret!");
    expect(a).not.toBe(b);
    expect(await verifyPassword("Sup3rSecret!", a)).toBe(true);
    expect(await verifyPassword("Sup3rSecret!", b)).toBe(true);
  });

  it("không lộ mật khẩu gốc trong chuỗi hash", async () => {
    const hash = await hashPassword("Sup3rSecret!");
    expect(hash).not.toContain("Sup3rSecret!");
  });

  it("verify trả false với chuỗi hash hỏng/không đúng định dạng", async () => {
    expect(await verifyPassword("Sup3rSecret!", "not-a-valid-hash")).toBe(false);
    expect(await verifyPassword("Sup3rSecret!", "")).toBe(false);
  });
});
