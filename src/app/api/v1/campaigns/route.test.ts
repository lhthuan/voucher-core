import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PgDialect } from "drizzle-orm/pg-core";

const mocks = vi.hoisted(() => {
  const query = { from: vi.fn(), where: vi.fn(), orderBy: vi.fn(), limit: vi.fn(), offset: vi.fn(), groupBy: vi.fn() };
  query.from.mockReturnValue(query);
  query.where.mockReturnValue(query);
  query.orderBy.mockReturnValue(query);
  query.limit.mockReturnValue(query);
  query.offset.mockResolvedValue([]);
  query.groupBy.mockResolvedValue([]);
  return { query, select: vi.fn().mockReturnValue(query) };
});

vi.mock("@/db", () => ({ getDb: () => ({ select: mocks.select }) }));
vi.mock("@/lib/authenticate-read-request", () => ({ authenticateReadRequest: async () => ({ ok: true }) }));

import { GET } from "./route";

describe("GET /api/v1/campaigns search", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("tìm theo tên hoặc mã và kết hợp bộ lọc trạng thái", async () => {
    const response = await GET(new NextRequest("http://localhost/api/v1/campaigns?q=carepoint&status=running"));
    expect(response.status).toBe(200);
    const query = new PgDialect().sqlToQuery(mocks.query.where.mock.calls[0][0]);
    expect(query.sql).toContain('"campaigns"."name"');
    expect(query.sql).toContain('"campaigns"."code"');
    expect(query.sql).toContain('"campaigns"."status"');
    expect(query.params).toEqual(["running", "%carepoint%", "%carepoint%"]);
  });

  it("trả số voucher đã gắn cho từng campaign, kể cả số 0", async () => {
    mocks.query.offset.mockResolvedValueOnce([{ id: "campaign-1", code: "A" }, { id: "campaign-2", code: "B" }]);
    mocks.query.groupBy.mockResolvedValueOnce([{ campaignId: "campaign-1", voucherCount: 12 }]);
    const response = await GET(new NextRequest("http://localhost/api/v1/campaigns?include_voucher_counts=true"));
    const body = await response.json();
    expect(body.data.campaigns).toEqual([
      { id: "campaign-1", code: "A", voucherCount: 12 },
      { id: "campaign-2", code: "B", voucherCount: 0 },
    ]);
    expect(mocks.select).toHaveBeenCalledTimes(2);
  });
});
