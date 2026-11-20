import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { signAdminToken, verifyAdminToken } from "./admin-jwt";

describe("signAdminToken / verifyAdminToken", () => {
  const originalSecret = process.env.ADMIN_JWT_SECRET;

  beforeEach(() => {
    process.env.ADMIN_JWT_SECRET = "test-admin-jwt-secret-key-1234567890";
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.ADMIN_JWT_SECRET;
    else process.env.ADMIN_JWT_SECRET = originalSecret;
  });

  it("verify token vừa ký ra đúng payload đã ký", async () => {
    const token = await signAdminToken({ userId: "user-1", email: "admin@trungson.vn", role: "admin" });
    const payload = await verifyAdminToken(token);
    expect(payload).toEqual({ userId: "user-1", email: "admin@trungson.vn", role: "admin" });
  });

  it("verify trả null nếu token bị sửa (chữ ký sai)", async () => {
    const token = await signAdminToken({ userId: "user-1", email: "admin@trungson.vn", role: "staff" });
    const tampered = token.slice(0, -4) + "abcd";
    expect(await verifyAdminToken(tampered)).toBeNull();
  });

  it("verify trả null nếu ký bằng secret khác với secret đang dùng để verify", async () => {
    const token = await signAdminToken({ userId: "user-1", email: "admin@trungson.vn", role: "staff" });
    process.env.ADMIN_JWT_SECRET = "khac-hoan-toan-secret-key-0000000000";
    expect(await verifyAdminToken(token)).toBeNull();
  });

  it("verify trả null với chuỗi rác không phải JWT", async () => {
    expect(await verifyAdminToken("not-a-jwt-token")).toBeNull();
  });

  it("giữ đúng role staff vs admin", async () => {
    const staffToken = await signAdminToken({ userId: "u1", email: "staff@trungson.vn", role: "staff" });
    const adminToken = await signAdminToken({ userId: "u2", email: "admin@trungson.vn", role: "admin" });
    expect((await verifyAdminToken(staffToken))?.role).toBe("staff");
    expect((await verifyAdminToken(adminToken))?.role).toBe("admin");
  });
});
