import { describe, expect, it } from "vitest";
import { KvRateLimiter } from "./rate-limiter";
import { InMemoryKVStore } from "./kv-store";

describe("KvRateLimiter", () => {
  it("allowed=true khi chưa vượt limit", async () => {
    const limiter = new KvRateLimiter(new InMemoryKVStore());
    const result = await limiter.check("client:1", 3, 60);
    expect(result).toEqual({ allowed: true, count: 1, limit: 3 });
  });

  it("allowed=false khi vượt limit", async () => {
    const kv = new InMemoryKVStore();
    const limiter = new KvRateLimiter(kv);
    await limiter.check("client:1", 2, 60);
    await limiter.check("client:1", 2, 60);
    const third = await limiter.check("client:1", 2, 60);
    expect(third).toEqual({ allowed: false, count: 3, limit: 2 });
  });

  it("2 key khác nhau đếm độc lập", async () => {
    const kv = new InMemoryKVStore();
    const limiter = new KvRateLimiter(kv);
    await limiter.check("client:1", 1, 60);
    const other = await limiter.check("client:2", 1, 60);
    expect(other.allowed).toBe(true);
  });
});
