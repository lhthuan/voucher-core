"use client";
// Nhãn/mô tả trạng thái voucher dùng chung cho portal — tách ra từ
// /portal/vouchers (quyết định 2026-08-01) để trang báo cáo campaign
// (/portal/reports) tái dùng đúng 1 nguồn, tránh 2 nơi tự định nghĩa lệch
// nhau. Ý nghĩa khớp đồ thị chuyển trạng thái mục 3 SPEC.
export const VOUCHER_STATUSES = [
  "IMPORTED",
  "ALLOCATED",
  "DELIVERED",
  "ACTIVE",
  "RESERVED",
  "REDEEMED",
  "EXPIRED",
  "VOIDED",
  "REINSTATED",
] as const;

export const VOUCHER_STATUS_DESCRIPTIONS: Record<string, string> = {
  IMPORTED: "Vừa nạp từ ERP/tự sinh, còn trong pool, CHƯA cấp phát cho ai.",
  ALLOCATED: "Đã cấp phát cho 1 khách/lô chi nhánh cụ thể, CHƯA gửi ZNS/SMS.",
  DELIVERED: "Đã gửi ZNS/SMS cho khách, đang chờ đến ngày kích hoạt hoặc xác nhận.",
  ACTIVE: "Đang còn hiệu lực — khách dùng được tại POS/app/web ngay bây giờ.",
  RESERVED: "Đang bị 1 giao dịch POS tạm khoá giữ chỗ (chờ redeem hoặc hết hạn giữ chỗ ~2-5 phút).",
  REDEEMED: "Đã dùng thành công tại POS/app/web.",
  EXPIRED: "Đã hết hạn sử dụng (HSD) mà chưa được dùng.",
  VOIDED: "Bị admin thu hồi thủ công (gian lận, huỷ chương trình...) — không dùng được nữa.",
  REINSTATED: "Đơn hàng dùng voucher này bị đổi trả — chờ cron tự chuyển lại ACTIVE (còn HSD) hoặc EXPIRED (hết HSD).",
};
