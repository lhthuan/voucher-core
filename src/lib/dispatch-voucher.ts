// Orchestrator thuần cho POST /api/v1/delivery/dispatch (mục 5.2 SPEC —
// trước đây chưa có nội dung cụ thể). Gửi ZNS/SMS rồi tiến trạng thái từ vị
// trí hiện tại (IMPORTED/ALLOCATED/DELIVERED) lên ACTIVE, set sent_at +
// expires_at.
//
// Caller PHẢI truyền lại số điện thoại ở mỗi lần dispatch (không chỉ đọc từ
// DB) — dùng để gửi ZNS/SMS VÀ đối chiếu với customer_phone đã lưu (nếu có)
// như 1 lớp an toàn chống gửi nhầm số, không phải vì Core thiếu SĐT (từ
// 2026-08-01 Core lưu SĐT thật, xem CLAUDE.md).
import { validateTransition, type VoucherStatus } from "./voucher-state-machine";
import type { NotificationSender } from "./notification-sender";

export interface VoucherRecord {
  id: string;
  code: string;
  status: VoucherStatus;
  customerPhone: string | null;
  customerName: string | null;
  expiresAt: Date | null;
  denomination: number;
  campaignType: string | null; // null nếu voucher không gắn campaign
  // Mã template Zalo THẬT của campaign (quyết định 2026-07-14) — không phải
  // id nội bộ. null nếu campaign chưa cấu hình hoặc voucher không gắn campaign.
  znsTemplateId: string | null;
  smsTemplateId: string | null;
}

export interface DispatchRepo {
  findVoucherByCodeForUpdate(code: string): Promise<VoucherRecord | null>;
  updateVoucherDispatched(
    voucherId: string,
    input: { sentAt: Date; expiresAt: Date | null },
  ): Promise<void>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorType: "system";
    actorId: string;
    payload: unknown;
  }): Promise<void>;
}

export interface DispatchRecipient {
  code: string;
  phone: string;
  channel: "zns" | "sms";
  expiresAt?: Date | null;
  // Ghi đè/bổ sung dữ liệu điền vào template (vd tên khách, mã đơn hàng) —
  // mặc định luôn có `code`; caller truyền thêm field template cần.
  templateData?: Record<string, string>;
}

export type DispatchOutcome =
  | {
      code: string;
      ok: true;
      status: "ACTIVE";
      sentAt: Date;
      expiresAt: Date | null;
      providerMessageId: string;
    }
  | { code: string; ok: false; error: { code: string; message: string } };

// Chuỗi tiến trạng thái ACTIVATE — dùng chung ý tưởng với import-batch.ts
// (auto-activate khi ZNS đã gửi trước import), nhưng ở đây bắt đầu từ vị trí
// hiện tại của voucher thay vì luôn từ IMPORTED.
const ACTIVATE_CHAIN: ReadonlyArray<[VoucherStatus, VoucherStatus]> = [
  ["IMPORTED", "ALLOCATED"],
  ["ALLOCATED", "DELIVERED"],
  ["DELIVERED", "ACTIVE"],
];

// Chỉ campaign loại 'birthday' mới tự tính HSD 7 ngày kể từ ngày gửi (mục 3
// SPEC). Loại khác (game/event/ctkm — bao gồm chương trình giới thiệu, tạm
// xếp vào 'ctkm') bắt buộc caller truyền expires_at, không tự đoán.
const BIRTHDAY_HSD_DAYS = 7;

export async function dispatchVouchers(
  repo: DispatchRepo,
  sender: NotificationSender,
  normalizePhoneFn: (phone: string) => string,
  recipients: readonly DispatchRecipient[],
  now: Date,
): Promise<DispatchOutcome[]> {
  const results: DispatchOutcome[] = [];

  for (const r of recipients) {
    const voucher = await repo.findVoucherByCodeForUpdate(r.code);
    if (!voucher) {
      results.push({
        code: r.code,
        ok: false,
        error: { code: "VOUCHER_NOT_FOUND", message: `Không tìm thấy voucher ${r.code}` },
      });
      continue;
    }

    if (voucher.status === "ACTIVE") {
      results.push({
        code: r.code,
        ok: false,
        error: { code: "ALREADY_DISPATCHED", message: `Voucher ${r.code} đã ở trạng thái ACTIVE` },
      });
      continue;
    }

    const startIndex = ACTIVATE_CHAIN.findIndex(([from]) => from === voucher.status);
    if (startIndex === -1) {
      results.push({
        code: r.code,
        ok: false,
        error: {
          code: "INVALID_TRANSITION",
          message: `Voucher ${r.code} đang ở trạng thái ${voucher.status}, không thể dispatch`,
        },
      });
      continue;
    }

    if (voucher.customerPhone) {
      const providedPhone = normalizePhoneFn(r.phone);
      if (providedPhone !== voucher.customerPhone) {
        results.push({
          code: r.code,
          ok: false,
          error: {
            code: "PHONE_MISMATCH",
            message: `SĐT truyền vào không khớp SĐT đã đăng ký cho voucher ${r.code}`,
          },
        });
        continue;
      }
    }

    let expiresAt = voucher.expiresAt ?? r.expiresAt ?? null;
    if (!expiresAt && voucher.campaignType === "birthday") {
      expiresAt = new Date(now.getTime() + BIRTHDAY_HSD_DAYS * 24 * 60 * 60 * 1000);
    }
    if (!expiresAt) {
      results.push({
        code: r.code,
        ok: false,
        error: {
          code: "EXPIRES_AT_REQUIRED",
          message: `Voucher ${r.code} chưa có HSD — cần truyền expires_at (chỉ tự tính 7 ngày cho campaign loại birthday)`,
        },
      });
      continue;
    }

    const templateId = r.channel === "zns" ? voucher.znsTemplateId : voucher.smsTemplateId;
    if (!templateId) {
      results.push({
        code: r.code,
        ok: false,
        error: {
          code: "TEMPLATE_NOT_CONFIGURED",
          message: `Campaign của voucher ${r.code} chưa cấu hình template cho kênh ${r.channel} (xem PATCH /api/v1/campaigns/:id)`,
        },
      });
      continue;
    }

    const sendResult = await sender.send({
      phone: r.phone,
      channel: r.channel,
      templateId,
      params: {
        code: r.code,
        denomination: String(voucher.denomination),
        ...(voucher.customerName ? { customer_name: voucher.customerName } : {}),
        ...r.templateData,
      },
    });
    if (!sendResult.success) {
      results.push({
        code: r.code,
        ok: false,
        error: {
          code: "SEND_FAILED",
          message: `Gửi ${r.channel.toUpperCase()} thất bại cho voucher ${r.code}${sendResult.error ? `: ${sendResult.error}` : ""}`,
        },
      });
      continue;
    }

    for (let i = startIndex; i < ACTIVATE_CHAIN.length; i++) {
      const [from, to] = ACTIVATE_CHAIN[i];
      if (!validateTransition({ from, to, actorType: "system" }).ok) {
        throw new Error(`Đồ thị state machine không còn cho phép ${from}→${to} (actor system)`);
      }
      await repo.insertVoucherEvent({
        voucherId: voucher.id,
        fromStatus: from,
        toStatus: to,
        actorType: "system",
        actorId: "delivery-dispatch",
        payload: { channel: r.channel, provider_message_id: sendResult.providerMessageId },
      });
    }

    await repo.updateVoucherDispatched(voucher.id, { sentAt: now, expiresAt });

    results.push({
      code: r.code,
      ok: true,
      status: "ACTIVE",
      sentAt: now,
      expiresAt,
      providerMessageId: sendResult.providerMessageId,
    });
  }

  return results;
}
