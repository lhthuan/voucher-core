// Chuẩn hoá SĐT khách hàng — trước 2026-08-01 file này (phone-hash.ts) còn
// hash SĐT theo NĐ13; đã BỎ HẲN nguyên tắc hash toàn hệ thống (quyết định
// 2026-08-01, theo yêu cầu trực tiếp của user — lưu SĐT/tên/địa chỉ THẬT để
// phục vụ chăm sóc khách hàng, xem CLAUDE.md). Chỉ còn giữ normalizePhone():
// vẫn cần chuẩn hoá về 1 dạng duy nhất (0xxxxxxxxx) để so khớp/chống trùng
// (blacklist, velocity limit, idempotent issue...) hoạt động đúng bất kể
// khách nhập SĐT dạng +84/84/0 hay có khoảng trắng/gạch ngang.
export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("84") && digits.length === 11) {
    return "0" + digits.slice(2);
  }
  return digits;
}

// Kiểm tra SĐT VN hợp lệ ở mức CƠ BẢN — bộ lọc dữ liệu rác cho Game Rule
// (quyết định 2026-08-01, xem game-rule-check.ts): đúng 10 chữ số, bắt đầu
// bằng "0" (đúng khung số di động VN sau đợt đổi số 2018). CỐ Ý không kiểm
// tra thêm đầu số nhà mạng cụ thể (03/05/07/08/09...) vì danh sách này có
// thể mở rộng theo thời gian — chỉ chặn lỗi rõ ràng "thiếu/thừa số".
export function isValidVnPhone(normalizedPhone: string): boolean {
  return /^0\d{9}$/.test(normalizedPhone);
}
