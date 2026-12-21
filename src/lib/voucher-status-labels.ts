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
  IMPORTED: "Đã nhập hoặc tạo trong hệ thống, chưa kích hoạt qua luồng cấp mã. Mã có thể đã gắn khách từ ERP.",
  ALLOCATED: "Đã gắn cho khách trong hệ thống, chưa hoàn tất bước gửi hoặc kích hoạt.",
  DELIVERED: "Đã chuyển sang trạng thái đã gửi; chưa ở trạng thái sử dụng được.",
  ACTIVE: "Đã kích hoạt. Khi sử dụng, voucher vẫn cần đáp ứng hạn dùng và các điều kiện áp dụng.",
  RESERVED: "Đang được tạm giữ cho một giao dịch trong lúc thanh toán.",
  REDEEMED: "Đang được ghi nhận ở trạng thái đã sử dụng.",
  EXPIRED: "Đã được hệ thống chuyển sang trạng thái hết hạn.",
  VOIDED: "Đã bị thu hồi và không thể tiếp tục sử dụng.",
  REINSTATED: "Đã được hoàn lại sau giao dịch bị đảo; chờ hệ thống xác định còn hạn hay đã hết hạn.",
};
