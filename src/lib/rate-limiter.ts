// Rate limit / velocity limit (mục 5.4, 6.4 SPEC: "rate limit theo client +
// theo SĐT", "velocity limit theo SĐT/ngày") — ngoài SPEC gốc (chưa có nội
// dung cụ thể). Bọc KVStore.incr() thành API rõ nghĩa, dễ fake trong test.
import type { KVStore } from "./kv-store";

export interface RateLimitCheck {
  allowed: boolean;
  count: number;
  limit: number;
}

export interface RateLimiter {
  check(key: string, limit: number, windowSeconds: number): Promise<RateLimitCheck>;
}

export class KvRateLimiter implements RateLimiter {
  constructor(private readonly kv: KVStore) {}

  async check(key: string, limit: number, windowSeconds: number): Promise<RateLimitCheck> {
    const count = await this.kv.incr(key, windowSeconds);
    return { allowed: count <= limit, count, limit };
  }
}
