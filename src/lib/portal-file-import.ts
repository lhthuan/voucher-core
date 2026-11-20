"use client";
// Tiện ích nhập liệu hàng loạt cho admin portal — ngoài SPEC gốc (quyết
// định 2026-07-16, phần "nâng cấp biểu mẫu import" của nâng cấp portal
// thương mại). Chạy hoàn toàn phía trình duyệt: đọc file → parse thành mảng
// object → caller tự map sang đúng body JSON của API đã có (KHÔNG có endpoint
// upload file mới, KHÔNG gửi file thô lên server).
//
// Hỗ trợ .csv (tự viết parser, không cần dependency) và .xlsx/.xls (dùng
// `read-excel-file` — chọn thay vì gói `xlsx`/SheetJS vì bản mới nhất trên
// npm registry công khai (0.18.5) có lỗ hổng ReDoS/prototype-pollution đã
// biết (SheetJS chuyển bản vá sang CDN riêng, không còn publish lên npm) —
// `read-excel-file` được bảo trì tích cực, không có CVE đã biết tại thời
// điểm chọn, không tăng thêm cảnh báo nào trong `npm audit`).
import { readSheet } from "read-excel-file/browser";

export interface ParsedRow {
  [column: string]: string;
}

// Parser CSV tối giản theo RFC4180: xử lý field trong dấu ngoặc kép (chứa
// dấu phẩy/xuống dòng), dấu ngoặc kép lặp đôi ("") nghĩa là 1 dấu " trong
// field. Đủ dùng cho file export từ Excel/Google Sheets thông thường.
function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== "") rows.push(row);
  }
  return rows;
}

function cellToString(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function rowsToObjects(matrix: string[][]): ParsedRow[] {
  if (matrix.length === 0) return [];
  const headers = matrix[0].map((h) => h.trim());
  return matrix
    .slice(1)
    .filter((r) => r.some((cell) => cell !== ""))
    .map((r) => {
      const obj: ParsedRow = {};
      headers.forEach((h, i) => {
        if (h) obj[h] = (r[i] ?? "").trim();
      });
      return obj;
    });
}

export interface ParsedSpreadsheet {
  headers: string[];
  rows: ParsedRow[];
}

// Đọc 1 file .csv hoặc .xlsx/.xls, trả về danh sách object (key = tên cột ở
// dòng đầu). Ném lỗi có message tiếng Việt nếu định dạng không nhận ra.
export async function parseSpreadsheetFile(file: File): Promise<ParsedSpreadsheet> {
  const name = file.name.toLowerCase();

  let matrix: string[][];
  if (name.endsWith(".csv")) {
    const text = await file.text();
    matrix = parseCsvText(text);
  } else if (name.endsWith(".xlsx") || name.endsWith(".xls")) {
    const sheetRows = await readSheet(file);
    matrix = sheetRows.map((r) => r.map(cellToString));
  } else {
    throw new Error("Chỉ hỗ trợ file .csv hoặc .xlsx/.xls");
  }

  const rows = rowsToObjects(matrix);
  return { headers: matrix[0]?.map((h) => h.trim()) ?? [], rows };
}

// Chuẩn hoá 1 chuỗi ngày/giờ bất kỳ (vd từ ô Excel) về đúng khuôn
// "YYYY-MM-DDTHH:mm" mà `<input type="datetime-local">` hiểu được — không
// làm thì input hiển thị trống dù state JS vẫn đúng giá trị (submit vẫn
// đúng, chỉ xấu về mặt hiển thị).
export function toDatetimeLocalValue(raw: string): string {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function triggerCsvDownload(rows: string[][], filename: string): void {
  const escape = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  // BOM (U+FEFF) để Excel tự nhận UTF-8 đúng, không lỗi dấu tiếng Việt khi mở file.
  const bom = String.fromCharCode(0xfeff);
  const content = bom + rows.map((r) => r.map(escape).join(",")).join("\r\n");
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// Sinh + tải về 1 file CSV mẫu (dòng đầu = tên cột, dòng sau = ví dụ) để
// người dùng điền theo đúng khuôn, không cần đoán tên cột.
export function downloadCsvTemplate(headers: string[], sampleRows: string[][], filename: string): void {
  triggerCsvDownload([headers, ...sampleRows], filename);
}

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => string | number | null | undefined;
}

// Xuất 1 mảng dữ liệu bất kỳ đang hiển thị trên bảng ra file CSV — thuần
// phía trình duyệt, không gọi API mới (dùng đúng dữ liệu trang đã fetch
// sẵn, không phải toàn bộ dữ liệu trong DB nếu đang phân trang — đã ghi rõ
// trong nhãn nút ở từng trang).
export function exportToCsv<T>(rows: readonly T[], columns: readonly CsvColumn<T>[], filename: string): void {
  const table = [
    columns.map((c) => c.header),
    ...rows.map((row) => columns.map((c) => String(c.value(row) ?? ""))),
  ];
  triggerCsvDownload(table, filename);
}
