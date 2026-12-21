import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PgDialect } from "drizzle-orm/pg-core";

const mocks = vi.hoisted(() => {
  const query = {
    from: vi.fn(), leftJoin: vi.fn(), where: vi.fn(), orderBy: vi.fn(), limit: vi.fn(), offset: vi.fn(),
  };
  query.from.mockReturnValue(query);
  query.leftJoin.mockReturnValue(query);
  query.where.mockReturnValue(query);
  query.orderBy.mockReturnValue(query);
  query.limit.mockReturnValue(query);
  query.offset.mockResolvedValue([]);
  return { query, select: vi.fn().mockReturnValue(query) };
});

vi.mock("@/db", () => ({ getDb: () => ({ select: mocks.select }) }));
vi.mock("@/lib/authenticate-read-request", () => ({ authenticateReadRequest: async () => ({ ok: true }) }));

import { GET } from "./route";

describe("GET /api/v1/redemptions campaign filter", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("lọc theo đúng campaign và vẫn giữ bộ lọc chi nhánh", async () => {
    const id = "123e4567-e89b-42d3-a456-426614174000";
    const response = await GET(new NextRequest(`http://localhost/api/v1/redemptions?campaign_id=${id}&store_id=CT01`));
    expect(response.status).toBe(200);
    const condition = mocks.query.where.mock.calls[0][0];
    const query = new PgDialect().sqlToQuery(condition);
    expect(query.sql).toContain('"vouchers"."campaign_id"');
    expect(query.sql).toContain('"redemptions"."store_id"');
    expect(query.params).toEqual([id, "CT01"]);
  });

  it("từ chối campaign_id không hợp lệ trước khi truy vấn", async () => {
    const response = await GET(new NextRequest("http://localhost/api/v1/redemptions?campaign_id=invalid"));
    expect(response.status).toBe(422);
    expect(mocks.select).not.toHaveBeenCalled();
  });
});
