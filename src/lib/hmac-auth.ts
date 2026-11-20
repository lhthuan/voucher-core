// Xác thực API hệ thống bằng API key + chữ ký HMAC (mục 2, mục 5 SPEC).
// Chuỗi ký = `${timestamp}.${rawBody}`, thuật toán HMAC-SHA256, gửi kèm
// header x-api-key / x-timestamp / x-signature. Đây là quy ước canonical
// string do Core tự chọn (SPEC chỉ nói "body + timestamp"); mọi hệ thống
// tích hợp (ERP, POS, game) phải ký theo đúng định dạng này.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export function hashApiKey(apiKey: string): string {
  return createHash("sha256").update(apiKey, "utf8").digest("hex");
}

export function signPayload(hmacSecret: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", hmacSecret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
}

export function verifySignature(
  hmacSecret: string,
  timestamp: string,
  rawBody: string,
  signature: string,
): boolean {
  const expected = signPayload(hmacSecret, timestamp, rawBody);
  const expectedBuf = Buffer.from(expected, "hex");
  const actualBuf = Buffer.from(signature, "hex");
  if (expectedBuf.length !== actualBuf.length) return false;
  return timingSafeEqual(expectedBuf, actualBuf);
}

// Chống replay: timestamp (epoch ms, dạng string) phải nằm trong cửa sổ dung
// sai so với "now" (mặc định 5 phút, đủ rộng cho lệch giờ POS nhưng chặn
// replay request cũ).
export function isTimestampFresh(
  timestamp: string,
  now: number,
  toleranceMs = 5 * 60 * 1000,
): boolean {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  return Math.abs(now - ts) <= toleranceMs;
}
