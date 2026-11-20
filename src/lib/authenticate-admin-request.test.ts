import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { authenticateAdminRequest } from "./authenticate-admin-request";
import { signAdminToken } from "./admin-jwt";

function headersWith(authorization?: string): Headers {
  const h = new Headers();
  if (authorization) h.set("authorization", authorization);
  return h;
}

describe("authenticateAdminRequest", () => {
  beforeEach(() => {
    process.env.ADMIN_JWT_SECRET = "test-admin-jwt-secret-key-1234567890";
  });

  afterEach(() => {
    delete process.env.ADMIN_JWT_SECRET;
  });

  it("lỗi UNAUTHORIZED khi thiếu header Authorization", async () => {
    const result = await authenticateAdminRequest(headersWith());
    expect(result).toMatchObject({ ok: false, status: 401, code: "UNAUTHORIZED" });
  });

  it("lỗi INVALID_TOKEN khi token sai/hết hạn", async () => {
    const result = await authenticateAdminRequest(headersWith("Bearer not-a-real-token"));
    expect(result).toMatchObject({ ok: false, status: 401, code: "INVALID_TOKEN" });
  });

  it("ok=true với token hợp lệ, trả đúng user context", async () => {
    const token = await signAdminToken({ userId: "u1", email: "staff@trungson.vn", role: "staff" });
    const result = await authenticateAdminRequest(headersWith(`Bearer ${token}`));
    expect(result).toMatchObject({ ok: true, user: { userId: "u1", email: "staff@trungson.vn", role: "staff" } });
  });

  it("lỗi FORBIDDEN nếu role không đủ quyền yêu cầu", async () => {
    const token = await signAdminToken({ userId: "u1", email: "staff@trungson.vn", role: "staff" });
    const result = await authenticateAdminRequest(headersWith(`Bearer ${token}`), "admin");
    expect(result).toMatchObject({ ok: false, status: 403, code: "FORBIDDEN" });
  });

  it("cho qua nếu role đúng bằng requiredRole", async () => {
    const token = await signAdminToken({ userId: "u1", email: "admin@trungson.vn", role: "admin" });
    const result = await authenticateAdminRequest(headersWith(`Bearer ${token}`), "admin");
    expect(result.ok).toBe(true);
  });
});
