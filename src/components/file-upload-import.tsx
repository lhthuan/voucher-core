"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { downloadCsvTemplate, parseSpreadsheetFile, type ParsedRow } from "@/lib/portal-file-import";

interface FileUploadImportProps {
  requiredColumns: string[];
  templateHeaders: string[];
  templateSample: string[][];
  templateFilename: string;
  onUse: (rows: ParsedRow[]) => void | boolean;
  onReset?: () => void;
}

// Khối "tải file lên" dùng chung cho mọi trang import hàng loạt — đọc
// .csv/.xlsx phía trình duyệt (xem src/lib/portal-file-import.ts), xem trước
// bảng + cảnh báo thiếu cột trước khi caller dùng dữ liệu. Không tự submit —
// caller (từng trang) tự map ParsedRow → đúng field state của mình rồi vẫn
// đi qua nút "Import"/"Đồng bộ" sẵn có, không đổi luồng gọi API.
export function FileUploadImport({ requiredColumns, templateHeaders, templateSample, templateFilename, onUse, onReset }: FileUploadImportProps) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<ParsedRow[] | null>(null);
  const [missingColumns, setMissingColumns] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [used, setUsed] = useState(false);
  const selection = useRef(0);

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const selectionId = ++selection.current;
    onReset?.();
    setError(null);
    setRows(null);
    setUsed(false);
    setFileName(file.name);
    try {
      const parsed = await parseSpreadsheetFile(file);
      if (selection.current !== selectionId) return;
      setMissingColumns(requiredColumns.filter((c) => !parsed.headers.includes(c)));
      setRows(parsed.rows);
    } catch (err) {
      if (selection.current !== selectionId) return;
      setError(err instanceof Error ? err.message : "Đọc file thất bại");
    }
  }

  const previewCols = rows && rows.length > 0 ? Object.keys(rows[0]) : [];

  return (
    <div className="card" style={{ background: "var(--bg)", marginBottom: 20 }}>
      <div className="spread">
        <h3 style={{ margin: 0 }}>Tải file lên (.csv, .xlsx)</h3>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => downloadCsvTemplate(templateHeaders, templateSample, templateFilename)}
        >
          Tải file mẫu
        </button>
      </div>
      <input type="file" accept=".csv,.xlsx,.xls" onChange={handleFile} style={{ marginTop: 10 }} />
      {error && (
        <div className="alert alert-error" style={{ marginTop: 10, marginBottom: 0 }}>
          {error}
        </div>
      )}
      {rows && (
        <div style={{ marginTop: 12 }}>
          {missingColumns.length > 0 && (
            <div className="alert alert-error">Thiếu cột bắt buộc: {missingColumns.join(", ")} — tải lại file mẫu để xem đúng tên cột.</div>
          )}
          <p className="hint">
            {fileName} — {rows.length} dòng dữ liệu {used && "· đã dùng"}
          </p>
          {rows.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table>
                <thead>
                  <tr>
                    {previewCols.map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 5).map((r, i) => (
                    <tr key={i}>
                      {previewCols.map((h) => (
                        <td key={h}>{r[h] || "—"}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 5 && <p className="hint">...và {rows.length - 5} dòng khác</p>}
            </div>
          )}
          <button
            type="button"
            className="btn btn-sm"
            style={{ marginTop: 10 }}
            disabled={missingColumns.length > 0 || rows.length === 0}
            onClick={() => {
              setUsed(onUse(rows) !== false);
            }}
          >
            Dùng {rows.length} dòng này
          </button>
        </div>
      )}
    </div>
  );
}
