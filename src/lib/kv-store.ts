// Interface KV/cache đứng trước Upstash Redis (mục 2 SPEC: "Cache/khóa —
// Idempotency key, khóa redeem, rate limit"). Phase 1 dùng InMemoryKVStore
// để chạy được trên 1 instance/dev/test; Phase 2 cắm UpstashKVStore cùng
// interface này (không cần sửa code gọi).
export interface SetOptions {
  // Thời gian sống tính bằng giây.
  exSeconds?: number;
  // Chỉ set nếu key chưa tồn tại (dùng cho khóa reserve — SET NX EX).
  nx?: boolean;
}

export interface KVStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, opts?: SetOptions): Promise<boolean>;
  del(key: string): Promise<void>;
  // Tăng bộ đếm nguyên tử, trả về giá trị SAU khi tăng — dùng cho rate
  // limit/velocity limit (mục 5.4, 6.4 SPEC). TTL chỉ đặt lần đầu key được
  // tạo (khớp Redis INCR+EXPIRE cửa sổ cố định — không gia hạn mỗi lần tăng).
  incr(key: string, exSeconds?: number): Promise<number>;
}

interface Entry {
  value: string;
  expiresAt: number | null; // epoch ms, null = không hết hạn
}

export class InMemoryKVStore implements KVStore {
  private store = new Map<string, Entry>();

  private isLive(entry: Entry | undefined, now: number): entry is Entry {
    if (!entry) return false;
    if (entry.expiresAt !== null && entry.expiresAt <= now) return false;
    return true;
  }

  async get(key: string): Promise<string | null> {
    const now = Date.now();
    const entry = this.store.get(key);
    if (!this.isLive(entry, now)) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, opts: SetOptions = {}): Promise<boolean> {
    const now = Date.now();
    const existing = this.store.get(key);

    if (opts.nx && this.isLive(existing, now)) {
      return false; // đã có key còn hiệu lực → NX thất bại
    }

    const expiresAt = opts.exSeconds ? now + opts.exSeconds * 1000 : null;
    this.store.set(key, { value, expiresAt });
    return true;
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async incr(key: string, exSeconds?: number): Promise<number> {
    const now = Date.now();
    const existing = this.store.get(key);
    const isNew = !this.isLive(existing, now);
    const newValue = (isNew ? 0 : Number(existing!.value)) + 1;
    const expiresAt = isNew ? (exSeconds ? now + exSeconds * 1000 : null) : (existing?.expiresAt ?? null);
    this.store.set(key, { value: String(newValue), expiresAt });
    return newValue;
  }
}

// Singleton dùng chung cho toàn app trong Phase 1 (mock, in-process).
export const kvStore: KVStore = new InMemoryKVStore();
