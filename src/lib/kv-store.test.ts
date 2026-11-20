import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { InMemoryKVStore } from "./kv-store";

describe("InMemoryKVStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("get trả null khi key chưa tồn tại", async () => {
    const store = new InMemoryKVStore();
    expect(await store.get("missing")).toBeNull();
  });

  it("set rồi get trả đúng giá trị", async () => {
    const store = new InMemoryKVStore();
    await store.set("k", "v");
    expect(await store.get("k")).toBe("v");
  });

  it("nx:true chỉ set thành công nếu key chưa tồn tại (mô phỏng khóa reserve)", async () => {
    const store = new InMemoryKVStore();
    expect(await store.set("lock:ABC", "holder1", { nx: true })).toBe(true);
    expect(await store.set("lock:ABC", "holder2", { nx: true })).toBe(false);
    expect(await store.get("lock:ABC")).toBe("holder1");
  });

  it("key tự hết hạn sau exSeconds", async () => {
    const store = new InMemoryKVStore();
    await store.set("lock:ABC", "holder1", { nx: true, exSeconds: 5 });
    vi.advanceTimersByTime(4_000);
    expect(await store.get("lock:ABC")).toBe("holder1");
    vi.advanceTimersByTime(2_000);
    expect(await store.get("lock:ABC")).toBeNull();
  });

  it("sau khi hết hạn, nx:true cho phép set lại (khóa được nhả tự động)", async () => {
    const store = new InMemoryKVStore();
    await store.set("lock:ABC", "holder1", { nx: true, exSeconds: 5 });
    vi.advanceTimersByTime(6_000);
    expect(await store.set("lock:ABC", "holder2", { nx: true })).toBe(true);
    expect(await store.get("lock:ABC")).toBe("holder2");
  });

  it("del xóa key ngay lập tức", async () => {
    const store = new InMemoryKVStore();
    await store.set("k", "v");
    await store.del("k");
    expect(await store.get("k")).toBeNull();
  });

  it("incr trên key chưa có bắt đầu từ 1", async () => {
    const store = new InMemoryKVStore();
    expect(await store.incr("counter")).toBe(1);
  });

  it("incr nhiều lần cộng dồn đúng (dùng cho rate limit)", async () => {
    const store = new InMemoryKVStore();
    await store.incr("counter");
    await store.incr("counter");
    expect(await store.incr("counter")).toBe(3);
  });

  it("incr đặt TTL lần đầu, các lần tăng sau KHÔNG gia hạn lại cửa sổ", async () => {
    const store = new InMemoryKVStore();
    await store.incr("counter", 5);
    vi.advanceTimersByTime(3_000);
    await store.incr("counter", 5); // không được reset TTL về 5s nữa
    vi.advanceTimersByTime(3_000); // tổng 6s > 5s ban đầu
    expect(await store.get("counter")).toBeNull(); // đã hết hạn đúng theo cửa sổ đầu tiên
  });

  it("sau khi hết hạn, incr lại bắt đầu từ 1 (cửa sổ mới)", async () => {
    const store = new InMemoryKVStore();
    await store.incr("counter", 5);
    vi.advanceTimersByTime(6_000);
    expect(await store.incr("counter", 5)).toBe(1);
  });
});
