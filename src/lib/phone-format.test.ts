import { describe, expect, it } from "vitest";
import { isValidVnPhone, normalizePhone } from "./phone-format";

describe("normalizePhone", () => {
  it("giữ nguyên dạng nội địa 0xxxxxxxxx", () => {
    expect(normalizePhone("0912345678")).toBe("0912345678");
  });

  it("chuẩn hoá +84 về 0", () => {
    expect(normalizePhone("+84912345678")).toBe("0912345678");
  });

  it("chuẩn hoá 84 (không dấu +) về 0", () => {
    expect(normalizePhone("84912345678")).toBe("0912345678");
  });

  it("loại bỏ khoảng trắng/dấu gạch ngang", () => {
    expect(normalizePhone("091 234 5678")).toBe("0912345678");
    expect(normalizePhone("091-234-5678")).toBe("0912345678");
  });
});

describe("isValidVnPhone", () => {
  it("hợp lệ: đúng 10 số, bắt đầu bằng 0", () => {
    expect(isValidVnPhone("0912345678")).toBe(true);
  });

  it("không hợp lệ: thiếu số", () => {
    expect(isValidVnPhone("091234567")).toBe(false);
  });

  it("không hợp lệ: thừa số", () => {
    expect(isValidVnPhone("09123456789")).toBe(false);
  });

  it("không hợp lệ: không bắt đầu bằng 0", () => {
    expect(isValidVnPhone("1912345678")).toBe(false);
  });

  it("không hợp lệ: chứa ký tự không phải số", () => {
    expect(isValidVnPhone("091234567a")).toBe(false);
  });
});
