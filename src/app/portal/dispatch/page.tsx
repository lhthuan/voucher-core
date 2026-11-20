"use client";

import { useState, type FormEvent } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { formatDateTimeVN, endOfDayVNIso } from "@/lib/format-datetime";

interface Row {
  code: string;
  phone: string;
  channel: "zns" | "sms";
  expiresAt: string;
}

type Outcome =
  | { code: string; ok: true; status: string; sentAt: string; expiresAt: string | null; providerMessageId: string }
  | { code: string; ok: false; error: { code: string; message: string } };

function emptyRow(): Row {
  return { code: "", phone: "", channel: "zns", expiresAt: "" };
}

export default function DispatchPage() {
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [results, setResults] = useState<Outcome[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function updateRow(i: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setResults(null);
    try {
      const data = await adminFetch<{ results: Outcome[] }>("/api/v1/delivery/dispatch", {
        method: "POST",
        body: JSON.stringify({
          recipients: rows.map((r) => ({
            code: r.code.trim(),
            phone: r.phone.trim(),
            channel: r.channel,
            ...(r.expiresAt ? { expires_at: endOfDayVNIso(r.expiresAt) } : {}),
          })),
        }),
      });
      setResults(data.results);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gửi thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page">
      <h1>Gửi voucher (ZNS/SMS)</h1>
      <p className="subtitle">
        Gửi thủ công cho voucher đang IMPORTED/ALLOCATED/DELIVERED — tiến trạng thái lên ACTIVE. Campaign phải cấu
        hình template tương ứng kênh gửi (xem trang chi tiết campaign). HSD tự tính 7 ngày nếu campaign loại birthday
        và voucher chưa có HSD, ngược lại bắt buộc nhập HSD.
      </p>

      <form className="card" onSubmit={handleSubmit}>
        <h2>Danh sách người nhận</h2>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="stack">
          {rows.map((row, i) => (
            <div key={i} className="row" style={{ alignItems: "flex-end" }}>
              <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                <label>Mã voucher</label>
                <input value={row.code} onChange={(e) => updateRow(i, { code: e.target.value })} required />
              </div>
              <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                <label>SĐT khách</label>
                <input value={row.phone} onChange={(e) => updateRow(i, { phone: e.target.value })} required />
              </div>
              <div className="field" style={{ width: 110, marginBottom: 0 }}>
                <label>Kênh</label>
                <select value={row.channel} onChange={(e) => updateRow(i, { channel: e.target.value as "zns" | "sms" })}>
                  <option value="zns">ZNS</option>
                  <option value="sms">SMS</option>
                </select>
              </div>
              <div className="field" style={{ width: 200, marginBottom: 0 }}>
                <label>HSD (nếu voucher chưa có, đến hết ngày)</label>
                <input type="date" value={row.expiresAt} onChange={(e) => updateRow(i, { expiresAt: e.target.value })} />
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setRows((rs) => rs.filter((_, idx) => idx !== i))}
                disabled={rows.length === 1}
              >
                Xoá
              </button>
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRows((rs) => [...rs, emptyRow()])}>
            + Thêm dòng
          </button>
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? "Đang gửi..." : "Gửi"}
          </button>
        </div>
      </form>

      {results && (
        <div className="card">
          <h2>Kết quả</h2>
          <table>
            <thead>
              <tr>
                <th>Mã</th>
                <th>Kết quả</th>
                <th>Chi tiết</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r, i) => (
                <tr key={i}>
                  <td className="mono">{r.code}</td>
                  <td>
                    <span className={`badge ${r.ok ? "badge-active" : "badge-voided"}`}>{r.ok ? "OK" : r.error.code}</span>
                  </td>
                  <td className="muted">
                    {r.ok
                      ? `Đã gửi ${r.providerMessageId} — HSD ${formatDateTimeVN(r.expiresAt)}`
                      : r.error.message}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
