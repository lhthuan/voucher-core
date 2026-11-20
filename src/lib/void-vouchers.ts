// Orchestrator thuần cho POST /api/v1/vouchers/void — mục 3 SPEC (VOIDED:
// "Thu hồi thủ công, phải qua phê duyệt maker–checker", actor admin, bất kỳ
// trạng thái nào → VOIDED). Trước case này CHƯA có endpoint nào thực thi
// hành động admin quan trọng nhất trong state machine.
// Maker-checker rút gọn (như POST /campaigns): bắt buộc `approvedBy` khác
// `actorId` (người yêu cầu) — không cho tự duyệt chính mình.
import { validateTransition, type VoucherStatus } from "./voucher-state-machine";

export interface VoucherRecord {
  id: string;
  code: string;
  status: VoucherStatus;
}

export interface VoidRepo {
  findVoucherByCodeForUpdate(code: string): Promise<VoucherRecord | null>;
  updateVoucherStatus(voucherId: string, status: "VOIDED"): Promise<void>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: "VOIDED";
    actorType: "admin";
    actorId: string;
    payload: unknown;
  }): Promise<void>;
}

export interface VoidInput {
  code: string;
  reason: string;
  actorId: string; // người yêu cầu (maker)
  approvedBy: string; // người duyệt (checker) — phải khác actorId
}

export type VoidOutcome =
  | { code: string; ok: true; alreadyVoided: boolean }
  | { code: string; ok: false; error: { code: string; message: string } };

export async function voidVouchers(
  repo: VoidRepo,
  entries: readonly VoidInput[],
): Promise<VoidOutcome[]> {
  const results: VoidOutcome[] = [];

  for (const entry of entries) {
    if (entry.actorId === entry.approvedBy) {
      results.push({
        code: entry.code,
        ok: false,
        error: {
          code: "SELF_APPROVAL_NOT_ALLOWED",
          message: "Người duyệt (approved_by) phải khác người yêu cầu (actor_id) — maker-checker",
        },
      });
      continue;
    }

    const voucher = await repo.findVoucherByCodeForUpdate(entry.code);
    if (!voucher) {
      results.push({
        code: entry.code,
        ok: false,
        error: { code: "VOUCHER_NOT_FOUND", message: `Không tìm thấy voucher ${entry.code}` },
      });
      continue;
    }

    if (voucher.status === "VOIDED") {
      results.push({ code: entry.code, ok: true, alreadyVoided: true });
      continue;
    }

    const transitionCheck = validateTransition({ from: voucher.status, to: "VOIDED", actorType: "admin" });
    if (!transitionCheck.ok) {
      results.push({ code: entry.code, ok: false, error: transitionCheck.error });
      continue;
    }

    const fromStatus = voucher.status;
    await repo.updateVoucherStatus(voucher.id, "VOIDED");
    await repo.insertVoucherEvent({
      voucherId: voucher.id,
      fromStatus,
      toStatus: "VOIDED",
      actorType: "admin",
      actorId: entry.actorId,
      payload: { reason: entry.reason, approved_by: entry.approvedBy },
    });

    results.push({ code: entry.code, ok: true, alreadyVoided: false });
  }

  return results;
}
