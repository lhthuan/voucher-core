// Checksum toàn vẹn lô import (mục 4 SPEC: voucher_batches.checksum
// "kiểm tra toàn vẹn file/API import"). SHA-256 trên danh sách mã đã sort +
// nối bằng "\n" — ổn định bất kể thứ tự mã trong payload, đổi 1 mã là đổi
// checksum.
import { createHash } from "node:crypto";

export function computeBatchChecksum(codes: readonly string[]): string {
  const sorted = [...codes].sort();
  return createHash("sha256").update(sorted.join("\n"), "utf8").digest("hex");
}
