// Orchestrator thuần cho POST /api/v1/vouchers/reserve (mục 5.3 SPEC):
// "khóa mã 2–5 phút trong lúc thanh toán (RESERVED, reserved_until)".
//
// Dùng 2 lớp khóa, đúng vai trò kiến trúc ở mục 2 SPEC:
// - KVStore (Redis ở Phase 2): khóa nhanh, fail-fast trước khi mở transaction
//   DB cho các request trùng lặp tới cùng 1 mã trong lúc đang xử lý.
// - DB (SELECT ... FOR UPDATE + cột reserved_until): nguồn sự thật — nếu
//   khóa Redis bị mất (restart, evict...) thì DB vẫn đảm bảo đúng.
import type { KVStore } from "./kv-store";
import { validateTransition, type VoucherStatus } from "./voucher-state-machine";

export interface VoucherRecord {
  id: string;
  code: string;
  status: VoucherStatus;
  expiresAt: Date | null;
  reservedUntil: Date | null;
}

export interface ReserveRepo {
  // Phải khoá dòng voucher (SELECT ... FOR UPDATE) trong transaction đang mở.
  findVoucherByCodeForUpdate(code: string): Promise<VoucherRecord | null>;
  updateVoucherReserved(voucherId: string, reservedUntil: Date): Promise<void>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: "RESERVED";
    actorType: "pos";
    actorId: string;
    payload: unknown;
  }): Promise<void>;
  // Lazy-expire: RESERVED quá hạn khóa được tự trả về ACTIVE (mục 3 SPEC:
  // "RESERVED → ACTIVE (timeout/hủy thanh toán)") ngay trong transaction
  // hiện tại, trước khi thử reserve lại.
  insertAutoReleaseEvent(input: { voucherId: string; payload: unknown }): Promise<void>;
}

export interface ReserveInput {
  code: string;
  storeId: string;
  ttlSeconds?: number;
}

const DEFAULT_TTL_SECONDS = 180; // 3 phút, trong khoảng "2-5 phút" của SPEC
const MIN_TTL_SECONDS = 120;
const MAX_TTL_SECONDS = 300;

export interface ReserveOutput {
  voucherId: string;
  code: string;
  status: "RESERVED";
  reservedUntil: Date;
}

export type ReserveError =
  | { code: "VOUCHER_NOT_FOUND"; message: string }
  | { code: "VOUCHER_LOCKED"; message: string }
  | { code: "VOUCHER_EXPIRED"; message: string }
  | { code: "INVALID_TRANSITION"; message: string }
  | { code: "ACTOR_NOT_ALLOWED"; message: string };

export type ReserveResult =
  | { ok: true; data: ReserveOutput }
  | { ok: false; error: ReserveError };

function lockKeyOf(code: string): string {
  return `voucher-reserve-lock:${code}`;
}

function clampTtl(ttlSeconds: number | undefined): number {
  const ttl = ttlSeconds ?? DEFAULT_TTL_SECONDS;
  return Math.min(MAX_TTL_SECONDS, Math.max(MIN_TTL_SECONDS, ttl));
}

export async function reserveVoucher(
  repo: ReserveRepo,
  kv: KVStore,
  input: ReserveInput,
  now: Date,
): Promise<ReserveResult> {
  const ttlSeconds = clampTtl(input.ttlSeconds);
  const lockKey = lockKeyOf(input.code);

  const lockAcquired = await kv.set(lockKey, input.storeId, { nx: true, exSeconds: ttlSeconds });
  if (!lockAcquired) {
    return {
      ok: false,
      error: { code: "VOUCHER_LOCKED", message: `Voucher ${input.code} đang được giữ bởi giao dịch khác` },
    };
  }

  const releaseLockAndFail = async (error: ReserveError): Promise<ReserveResult> => {
    await kv.del(lockKey);
    return { ok: false, error };
  };

  let voucher = await repo.findVoucherByCodeForUpdate(input.code);
  if (!voucher) {
    return releaseLockAndFail({
      code: "VOUCHER_NOT_FOUND",
      message: `Không tìm thấy voucher ${input.code}`,
    });
  }

  // Lazy-expire khóa reserve cũ đã hết hạn nhưng cron/luồng khác chưa kịp cập nhật.
  if (voucher.status === "RESERVED" && (!voucher.reservedUntil || voucher.reservedUntil.getTime() <= now.getTime())) {
    await repo.insertAutoReleaseEvent({
      voucherId: voucher.id,
      payload: { reason: "reserve_timeout", reserved_until: voucher.reservedUntil },
    });
    voucher = { ...voucher, status: "ACTIVE", reservedUntil: null };
  }

  if (voucher.expiresAt && voucher.expiresAt.getTime() <= now.getTime()) {
    return releaseLockAndFail({
      code: "VOUCHER_EXPIRED",
      message: `Voucher ${input.code} đã hết hạn sử dụng`,
    });
  }

  const transitionCheck = validateTransition({
    from: voucher.status,
    to: "RESERVED",
    actorType: "pos",
  });
  if (!transitionCheck.ok) {
    return releaseLockAndFail(transitionCheck.error);
  }

  const fromStatus = voucher.status; // chụp lại trước khi ghi, tránh phụ thuộc
  // thứ tự gọi nếu repo implementation mutate ngược lại object đã trả về.
  const reservedUntil = new Date(now.getTime() + ttlSeconds * 1000);
  await repo.updateVoucherReserved(voucher.id, reservedUntil);
  await repo.insertVoucherEvent({
    voucherId: voucher.id,
    fromStatus,
    toStatus: "RESERVED",
    actorType: "pos",
    actorId: input.storeId,
    payload: { store_id: input.storeId, ttl_seconds: ttlSeconds },
  });

  return {
    ok: true,
    data: { voucherId: voucher.id, code: voucher.code, status: "RESERVED", reservedUntil },
  };
}
