// State machine vòng đời voucher — theo mục 3 của docs/VOUCHER_CORE_SPEC.md
// Module thuần: không truy cập DB/thời gian hệ thống, chỉ trả kết quả cho
// caller tự ghi voucher_events + update vouchers.status trong transaction.

export const VOUCHER_STATUSES = [
  "IMPORTED",
  "ALLOCATED",
  "DELIVERED",
  "ACTIVE",
  "RESERVED",
  "REDEEMED",
  "REINSTATED",
  "EXPIRED",
  "VOIDED",
] as const;

export type VoucherStatus = (typeof VOUCHER_STATUSES)[number];

// Khớp cột voucher_events.actor_type (mục 4 SPEC): system/pos/admin/game/cron
export const ACTOR_TYPES = ["system", "pos", "admin", "game", "cron"] as const;

export type ActorType = (typeof ACTOR_TYPES)[number];

// Đồ thị chuyển trạng thái hợp lệ (mục 3 SPEC):
// IMPORTED → ALLOCATED → DELIVERED → ACTIVE → RESERVED → REDEEMED
// RESERVED → ACTIVE (timeout/hủy thanh toán)
// REDEEMED → REINSTATED (đổi trả) → ACTIVE hoặc EXPIRED tùy HSD
// ACTIVE/DELIVERED → EXPIRED (cron); bất kỳ trạng thái (trừ VOIDED) → VOIDED (có phê duyệt)
//
// Cạnh ACTIVE → REDEEMED (ngoài SPEC gốc, quyết định 2026-07-13, case đối
// soát ERP): khi voucher được dùng tại 1 hệ thống POS không gọi qua
// /reserve+/redeem của Core (vd chương trình giới thiệu, đối tác ngoài),
// ERP xuất báo cáo "đã dùng" sau đó — Core phải ghi nhận lại dù chưa từng
// RESERVED. Actor CHỈ "system" (job đối soát), KHÔNG cho phép "pos" đi
// đường này — POS trực tiếp vẫn bắt buộc qua RESERVED như cũ.
export const VALID_TRANSITIONS: Record<VoucherStatus, readonly VoucherStatus[]> = {
  IMPORTED: ["ALLOCATED", "VOIDED"],
  ALLOCATED: ["DELIVERED", "VOIDED"],
  DELIVERED: ["ACTIVE", "EXPIRED", "VOIDED"],
  ACTIVE: ["RESERVED", "EXPIRED", "VOIDED", "REDEEMED"],
  RESERVED: ["REDEEMED", "ACTIVE", "VOIDED"],
  REDEEMED: ["REINSTATED", "VOIDED"],
  REINSTATED: ["ACTIVE", "EXPIRED", "VOIDED"],
  EXPIRED: ["VOIDED"],
  VOIDED: [],
};

// Cột "Ai kích hoạt" của mục 3 SPEC, ánh xạ theo trạng thái ĐÍCH.
// Lưu ý: REDEEMED có 2 actor hợp lệ tùy ĐƯỜNG đi tới (RESERVED→REDEEMED do
// pos; ACTIVE→REDEEMED do system/đối soát) — validateTransition() chỉ kiểm
// tra actor có nằm trong danh sách cho phép của trạng thái ĐÍCH, không tự
// phân biệt theo cạnh nguồn, nên caller (route/orchestrator) phải tự đảm
// bảo gọi đúng actor cho đúng luồng (pos không được đi tắt qua ACTIVE).
export const ACTORS_BY_STATUS: Record<VoucherStatus, readonly ActorType[]> = {
  IMPORTED: ["system"], // Job import
  ALLOCATED: ["admin", "system"], // Admin / rule engine
  DELIVERED: ["system"], // Callback kênh gửi
  ACTIVE: ["system"], // Tự động
  RESERVED: ["pos"], // API POS
  REDEEMED: ["pos", "system"], // API POS (qua reserve) / đối soát ERP (system)
  REINSTATED: ["pos", "admin"], // API POS / Admin
  EXPIRED: ["cron"], // Cron
  VOIDED: ["admin"], // Thu hồi thủ công, qua phê duyệt maker-checker
};

export interface TransitionInput {
  from: VoucherStatus;
  to: VoucherStatus;
  actorType: ActorType;
}

export type TransitionError =
  | { code: "INVALID_TRANSITION"; message: string }
  | { code: "ACTOR_NOT_ALLOWED"; message: string };

export type TransitionResult =
  | { ok: true }
  | { ok: false; error: TransitionError };

export function canTransition(from: VoucherStatus, to: VoucherStatus): boolean {
  return VALID_TRANSITIONS[from].includes(to);
}

export function isActorAllowed(to: VoucherStatus, actorType: ActorType): boolean {
  return ACTORS_BY_STATUS[to].includes(actorType);
}

// Kiểm tra một lượt chuyển trạng thái có hợp lệ không (đồ thị + actor được
// phép). Không ném lỗi — trả TransitionResult để caller quyết định cách xử
// lý (vd: map sang envelope { success, error } của API).
export function validateTransition(input: TransitionInput): TransitionResult {
  const { from, to, actorType } = input;

  if (!canTransition(from, to)) {
    return {
      ok: false,
      error: {
        code: "INVALID_TRANSITION",
        message: `Không thể chuyển từ ${from} sang ${to}`,
      },
    };
  }

  if (!isActorAllowed(to, actorType)) {
    return {
      ok: false,
      error: {
        code: "ACTOR_NOT_ALLOWED",
        message: `Actor '${actorType}' không được phép chuyển voucher sang ${to}`,
      },
    };
  }

  return { ok: true };
}

// REDEEMED → REINSTATED → ACTIVE hoặc EXPIRED tùy HSD (mục 3 SPEC): sau khi
// đổi trả, nếu voucher còn trong hạn gốc thì về ACTIVE, ngược lại EXPIRED.
export function nextStatusAfterReinstate(
  expiresAt: Date | null,
  now: Date,
): "ACTIVE" | "EXPIRED" {
  if (!expiresAt) return "ACTIVE";
  return expiresAt.getTime() > now.getTime() ? "ACTIVE" : "EXPIRED";
}
