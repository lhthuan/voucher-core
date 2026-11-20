// Orchestrator thuần cho job cron hằng ngày (mục 3, mục 6.7 SPEC — trước
// đây chỉ có hàm `nextStatusAfterReinstate()` mà chưa có job nào gọi tới).
// Gồm 3 bước, theo đúng "Ai kích hoạt" của mục 3:
//   1. RESERVED quá hạn khóa (reserved_until < now) → ACTIVE (timeout), actor "system".
//   2. ACTIVE/DELIVERED quá HSD (expires_at <= now) → EXPIRED, actor "cron".
//   3. REINSTATED → ACTIVE hoặc EXPIRED tùy HSD (nextStatusAfterReinstate),
//      actor "system" nếu về ACTIVE, "cron" nếu về EXPIRED (khớp
//      ACTORS_BY_STATUS của từng trạng thái đích).
// Chạy 1 lần/request — CHƯA chia batch qua QStash (mục 2 SPEC: tác vụ dài
// phải chia batch), chấp nhận được ở quy mô pilot, cần xem lại nếu số
// voucher cần quét tăng lớn.
import {
  nextStatusAfterReinstate,
  validateTransition,
  type ActorType,
  type VoucherStatus,
} from "./voucher-state-machine";

export interface VoucherCandidate {
  id: string;
  code: string;
}

export interface ReinstatedCandidate extends VoucherCandidate {
  expiresAt: Date | null;
}

export interface LockedVoucher {
  status: VoucherStatus;
}

export interface CronRepo {
  findReservedPastDeadline(now: Date): Promise<VoucherCandidate[]>;
  findExpirableVouchers(now: Date): Promise<VoucherCandidate[]>;
  findReinstatedVouchers(): Promise<ReinstatedCandidate[]>;
  // Khoá (SELECT ... FOR UPDATE) + đọc lại trạng thái hiện tại — chống race
  // với thao tác khác (vd redeem) xảy ra giữa lúc quét danh sách và lúc
  // update. Trả null nếu voucher không còn tồn tại (không nên xảy ra).
  lockVoucher(voucherId: string): Promise<LockedVoucher | null>;
  updateVoucherStatus(voucherId: string, status: VoucherStatus): Promise<void>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorType: ActorType;
    actorId: string;
    payload: unknown;
  }): Promise<void>;
}

export interface CronOutcome {
  code: string;
  step: "release_reservation" | "expire" | "resolve_reinstated";
  fromStatus: VoucherStatus;
  toStatus: VoucherStatus;
  applied: boolean; // false nếu bị bỏ qua do trạng thái đã đổi khi khoá lại (race)
}

export interface CronResult {
  releasedReservations: number;
  expiredCount: number;
  reinstatedResolved: { toActive: number; toExpired: number };
  outcomes: CronOutcome[];
}

// Khoá lại voucher và chỉ thực hiện chuyển trạng thái nếu trạng thái hiện
// tại (sau khi khoá) vẫn nằm trong `acceptedFrom` — chống race với thao tác
// khác (vd redeem) xảy ra giữa lúc quét danh sách ứng viên và lúc update.
async function applyTransition(
  repo: CronRepo,
  candidate: VoucherCandidate,
  acceptedFrom: readonly VoucherStatus[],
  to: VoucherStatus,
  actorType: ActorType,
  actorId: string,
  payload: unknown,
  step: CronOutcome["step"],
): Promise<CronOutcome> {
  const locked = await repo.lockVoucher(candidate.id);
  const fromStatus = locked?.status ?? to;
  if (!locked || !acceptedFrom.includes(locked.status)) {
    return { code: candidate.code, step, fromStatus, toStatus: to, applied: false };
  }

  const check = validateTransition({ from: locked.status, to, actorType });
  if (!check.ok) {
    throw new Error(`Đồ thị state machine không còn cho phép ${locked.status}→${to} (actor ${actorType})`);
  }

  await repo.updateVoucherStatus(candidate.id, to);
  await repo.insertVoucherEvent({
    voucherId: candidate.id,
    fromStatus: locked.status,
    toStatus: to,
    actorType,
    actorId,
    payload,
  });

  return { code: candidate.code, step, fromStatus: locked.status, toStatus: to, applied: true };
}

export async function runDailyCron(repo: CronRepo, now: Date): Promise<CronResult> {
  const outcomes: CronOutcome[] = [];

  // Bước 1: nhả khóa reserve quá hạn (RESERVED → ACTIVE).
  let releasedReservations = 0;
  for (const candidate of await repo.findReservedPastDeadline(now)) {
    const outcome = await applyTransition(
      repo,
      candidate,
      ["RESERVED"],
      "ACTIVE",
      "system",
      "cron-daily",
      { reason: "reserve_timeout" },
      "release_reservation",
    );
    outcomes.push(outcome);
    if (outcome.applied) releasedReservations++;
  }

  // Bước 2: hết hạn (ACTIVE/DELIVERED quá HSD → EXPIRED). Chạy SAU bước 1 để
  // bắt luôn các mã vừa được nhả khóa mà cũng đã quá HSD.
  let expiredCount = 0;
  for (const candidate of await repo.findExpirableVouchers(now)) {
    const outcome = await applyTransition(
      repo,
      candidate,
      ["ACTIVE", "DELIVERED"],
      "EXPIRED",
      "cron",
      "cron-daily",
      { reason: "hsd_expired" },
      "expire",
    );
    outcomes.push(outcome);
    if (outcome.applied) expiredCount++;
  }

  // Bước 3: resolve REINSTATED → ACTIVE hoặc EXPIRED tùy HSD.
  let toActive = 0;
  let toExpired = 0;
  for (const candidate of await repo.findReinstatedVouchers()) {
    const target = nextStatusAfterReinstate(candidate.expiresAt, now);
    const actorType: ActorType = target === "ACTIVE" ? "system" : "cron";
    const outcome = await applyTransition(
      repo,
      candidate,
      ["REINSTATED"],
      target,
      actorType,
      "cron-daily",
      { reason: "reinstate_resolve", expires_at: candidate.expiresAt },
      "resolve_reinstated",
    );
    outcomes.push(outcome);
    if (outcome.applied) {
      if (target === "ACTIVE") toActive++;
      else toExpired++;
    }
  }

  return {
    releasedReservations,
    expiredCount,
    reinstatedResolved: { toActive, toExpired },
    outcomes,
  };
}
