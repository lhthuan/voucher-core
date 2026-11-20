// Hash mật khẩu admin_users — ngoài SPEC gốc (quyết định 2026-07-14, tự làm
// user/password thay vì SSO). Dùng scrypt của node:crypto (không thêm
// dependency, khớp phong cách phone-hash.ts/hmac-auth.ts) — khuyến nghị
// chính thức của Node.js cho hash mật khẩu, chống brute-force bằng GPU tốt
// hơn SHA-256/HMAC trần.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derivedKey = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  return `${salt}:${derivedKey.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hashHex] = stored.split(":");
  if (!salt || !hashHex) return false;

  const derivedKey = (await scryptAsync(password, salt, KEY_LENGTH)) as Buffer;
  const storedBuf = Buffer.from(hashHex, "hex");
  if (storedBuf.length !== derivedKey.length) return false;

  return timingSafeEqual(derivedKey, storedBuf);
}
