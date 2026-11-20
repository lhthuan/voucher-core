// Game Rule — lớp kiểm tra luật chơi đứng TRƯỚC campaign trong
// POST /api/v1/issue (ngoài SPEC gốc, quyết định 2026-08-01). Module thuần:
// nhận cấu hình rule + dữ liệu đếm đã fetch (không tự query DB) để test được
// không cần Postgres thật, cùng khuôn với các orchestrator khác trong dự án.
//
// 1 Game Rule dùng chung được cho NHIỀU campaign — khi 1 campaign gắn rule,
// rule GHI ĐÈ HOÀN TOÀN max_per_customer của đúng campaign đó + velocity-limit
// hardcode toàn hệ thống (xem issue-voucher.ts). Không tự đếm/lưu bộ đếm
// riêng — số lượt THẬT luôn tính trực tiếp từ bảng vouchers (route layer),
// cùng nguyên tắc đã áp dụng cho campaign_prize_tiers (tránh lệch số).
import { isValidVnPhone } from "./phone-format";

export interface GameRuleConfig {
  id: string;
  active: boolean;
  startsAt: Date;
  endsAt: Date;
  // NULL = không giới hạn.
  maxPlaysPerCustomerPerDay: number | null;
  maxPlaysPerCustomerTotal: number | null;
  // Key cố định, value do admin tự nhập — xem DEFAULT_MESSAGES bên dưới cho
  // danh sách key + message mặc định khi admin chưa cấu hình.
  messages: Record<string, string>;
}

export type GameRuleCheckResult =
  | { ok: true; remainingToday: number | null; remainingMessage: string | null }
  | {
      ok: false;
      error: {
        code: "GAME_RULE_INACTIVE" | "INVALID_PHONE_FORMAT" | "DAILY_LIMIT_EXCEEDED" | "TOTAL_LIMIT_EXCEEDED";
        message: string;
      };
    };

const DEFAULT_MESSAGES: Record<string, string> = {
  game_rule_inactive: "Chương trình hiện không hoạt động",
  invalid_phone_format: "Số điện thoại không hợp lệ",
  daily_limit_exceeded: "Đã hết số lượt chơi trong ngày",
  total_limit_exceeded: "Đã hết số lượt chơi trong chương trình",
  daily_remaining_message: "Số lần chơi của bạn còn lại trong ngày là {remaining} lượt",
};

function messageFor(rule: GameRuleConfig, key: string): string {
  return rule.messages[key]?.trim() || DEFAULT_MESSAGES[key];
}

// Quy đổi "hôm nay" theo giờ LỊCH VN (reset 0h Asia/Ho_Chi_Minh) — khác cửa
// sổ rolling 24h của velocity-limit cũ, vì đây là luật chơi công bố cho
// khách (game T&C thường ghi "reset lúc 0h"), không phải chống spam kỹ thuật.
export function startOfDayVN(now: Date): Date {
  const dateStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return new Date(`${dateStr}T00:00:00+07:00`);
}

export function checkGameRule(
  rule: GameRuleConfig,
  phone: string,
  now: Date,
  playsToday: number,
  playsTotal: number,
): GameRuleCheckResult {
  const isWithinEffectivePeriod = now.getTime() >= rule.startsAt.getTime() && now.getTime() <= rule.endsAt.getTime();
  if (!rule.active || !isWithinEffectivePeriod) {
    return { ok: false, error: { code: "GAME_RULE_INACTIVE", message: messageFor(rule, "game_rule_inactive") } };
  }

  if (!isValidVnPhone(phone)) {
    return { ok: false, error: { code: "INVALID_PHONE_FORMAT", message: messageFor(rule, "invalid_phone_format") } };
  }

  if (rule.maxPlaysPerCustomerPerDay !== null && playsToday >= rule.maxPlaysPerCustomerPerDay) {
    return { ok: false, error: { code: "DAILY_LIMIT_EXCEEDED", message: messageFor(rule, "daily_limit_exceeded") } };
  }

  if (rule.maxPlaysPerCustomerTotal !== null && playsTotal >= rule.maxPlaysPerCustomerTotal) {
    return { ok: false, error: { code: "TOTAL_LIMIT_EXCEEDED", message: messageFor(rule, "total_limit_exceeded") } };
  }

  const remainingToday = rule.maxPlaysPerCustomerPerDay !== null ? rule.maxPlaysPerCustomerPerDay - playsToday - 1 : null;
  const remainingMessage =
    remainingToday !== null
      ? messageFor(rule, "daily_remaining_message").replace("{remaining}", String(remainingToday))
      : null;

  return { ok: true, remainingToday, remainingMessage };
}
