import { describe, expect, it } from "vitest";
import { computeBatchChecksum } from "./batch-checksum";

describe("computeBatchChecksum", () => {
  it("ổn định bất kể thứ tự mã trong payload", () => {
    const a = computeBatchChecksum(["C001", "A001", "B001"]);
    const b = computeBatchChecksum(["B001", "C001", "A001"]);
    expect(a).toBe(b);
  });

  it("đổi 1 mã làm đổi checksum", () => {
    const a = computeBatchChecksum(["A001", "B001"]);
    const b = computeBatchChecksum(["A001", "B002"]);
    expect(a).not.toBe(b);
  });

  it("danh sách rỗng vẫn ra 1 checksum xác định", () => {
    expect(computeBatchChecksum([])).toBe(computeBatchChecksum([]));
  });
});
