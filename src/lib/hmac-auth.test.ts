import { describe, expect, it } from "vitest";
import { hashApiKey, isTimestampFresh, signPayload, verifySignature } from "./hmac-auth";

describe("hashApiKey", () => {
  it("băm ổn định, cùng input ra cùng output", () => {
    expect(hashApiKey("abc")).toBe(hashApiKey("abc"));
  });

  it("input khác nhau ra hash khác nhau", () => {
    expect(hashApiKey("abc")).not.toBe(hashApiKey("abd"));
  });
});

describe("signPayload / verifySignature", () => {
  const secret = "super-secret-hmac-key";

  it("verifySignature true với chữ ký đúng", () => {
    const timestamp = "1750000000000";
    const body = JSON.stringify({ code: "ABC123" });
    const signature = signPayload(secret, timestamp, body);
    expect(verifySignature(secret, timestamp, body, signature)).toBe(true);
  });

  it("verifySignature false nếu body bị sửa sau khi ký", () => {
    const timestamp = "1750000000000";
    const signature = signPayload(secret, timestamp, JSON.stringify({ code: "ABC123" }));
    const tamperedBody = JSON.stringify({ code: "XYZ999" });
    expect(verifySignature(secret, timestamp, tamperedBody, signature)).toBe(false);
  });

  it("verifySignature false nếu sai secret", () => {
    const timestamp = "1750000000000";
    const body = JSON.stringify({ code: "ABC123" });
    const signature = signPayload(secret, timestamp, body);
    expect(verifySignature("wrong-secret", timestamp, body, signature)).toBe(false);
  });

  it("verifySignature false nếu chữ ký sai độ dài", () => {
    expect(verifySignature(secret, "123", "{}", "deadbeef")).toBe(false);
  });
});

describe("isTimestampFresh", () => {
  const now = 1_750_000_000_000;

  it("true khi timestamp trong cửa sổ dung sai mặc định (5 phút)", () => {
    expect(isTimestampFresh(String(now - 60_000), now)).toBe(true);
    expect(isTimestampFresh(String(now + 60_000), now)).toBe(true);
  });

  it("false khi timestamp quá cũ (replay)", () => {
    expect(isTimestampFresh(String(now - 10 * 60_000), now)).toBe(false);
  });

  it("false khi timestamp không phải số hợp lệ", () => {
    expect(isTimestampFresh("not-a-number", now)).toBe(false);
  });

  it("tôn trọng tolerance tùy chỉnh", () => {
    expect(isTimestampFresh(String(now - 90_000), now, 60_000)).toBe(false);
    expect(isTimestampFresh(String(now - 30_000), now, 60_000)).toBe(true);
  });
});
