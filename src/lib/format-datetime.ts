// Định dạng ngày giờ dùng chung cho toàn bộ admin portal — quyết định
// 2026-08-02 (thay cho ~14 hàm fmt/fmtDate/fmtDateTime cục bộ trùng lặp
// từng trang): LUÔN hệ 24 giờ (hour12: false, tránh nhầm AM/PM), hiển thị
// theo giờ Asia/Ho_Chi_Minh (múi giờ mặc định của trình duyệt người dùng
// VN — Date/toLocaleString tự quy đổi từ UTC lưu trong DB).

const DATETIME_OPTIONS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
};

const DATE_OPTIONS: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit" };

export function formatDateTimeVN(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("vi-VN", DATETIME_OPTIONS);
}

export function formatDateVN(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("vi-VN", DATE_OPTIONS);
}

// Rút phần "YYYY-MM-DD" (giờ local trình duyệt) từ 1 giá trị ISO/raw bất kỳ
// để đổ vào <input type="date">.
export function toDateOnlyValue(raw: string | null | undefined): string {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Ghép chuỗi "YYYY-MM-DD" (từ <input type="date">, hoặc từ 1 ô ngày-only
// trong file import) thành mốc ĐẦU NGÀY / CUỐI NGÀY theo giờ Việt Nam
// (UTC+7) — quyết định 2026-08-02: chọn ngày bắt đầu/kết thúc (trên GUI lẫn
// file import) LUÔN hiểu bắt đầu = 00:00:00, kết thúc = 23:59:59, không bắt
// người dùng tự chọn giờ (nguồn gốc: hạn dùng voucher/campaign/game rule bị
// hiểu nhầm là đầu ngày thay vì cuối ngày).
export function startOfDayVNIso(dateOnly: string): string {
  return new Date(`${dateOnly}T00:00:00+07:00`).toISOString();
}

export function endOfDayVNIso(dateOnly: string): string {
  return new Date(`${dateOnly}T23:59:59+07:00`).toISOString();
}
