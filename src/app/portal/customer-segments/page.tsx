"use client";

import { useEffect, useState, type FormEvent } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { FileUploadImport } from "@/components/file-upload-import";
import { exportToCsv, type ParsedRow } from "@/lib/portal-file-import";
import { formatDateTimeVN as fmtDateTime } from "@/lib/format-datetime";

interface Row {
  customerId: string;
  customerPhone: string;
  customerName: string;
  customerExtraJson: string;
  tier: string;
  rfmSegment: string;
}

interface SegmentListRow {
  customerId: string;
  customerName: string | null;
  customerPhone: string | null;
  customerExtra: Record<string, unknown> | null;
  tier: string | null;
  rfmSegment: string | null;
  syncedAt: string;
}

const PAGE_SIZE = 20;

function emptyRow(): Row {
  return { customerId: "", customerPhone: "", customerName: "", customerExtraJson: "", tier: "", rfmSegment: "" };
}

function fmtExtra(extra: Record<string, unknown> | null) {
  if (!extra || Object.keys(extra).length === 0) return "—";
  return Object.entries(extra)
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
}

export default function CustomerSegmentsPage() {
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [synced, setSynced] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  function handleFileRows(parsed: ParsedRow[]) {
    setRows(
      parsed.map((r) => ({
        customerId: r.customer_id ?? "",
        customerPhone: r.customer_phone ?? "",
        customerName: r.customer_name ?? "",
        customerExtraJson: r.customer_extra ?? "",
        tier: r.tier ?? "",
        rfmSegment: r.rfm_segment ?? "",
      })),
    );
  }

  function updateRow(i: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSynced(null);

    const customers: Array<Record<string, unknown>> = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      let customerExtra: unknown;
      if (r.customerExtraJson.trim()) {
        try {
          customerExtra = JSON.parse(r.customerExtraJson);
        } catch {
          setError(`Dòng ${i + 1}: "Thông tin thêm" không phải JSON hợp lệ`);
          return;
        }
      }
      customers.push({
        customer_id: r.customerId.trim(),
        customer_phone: r.customerPhone.trim(),
        customer_name: r.customerName.trim(),
        ...(customerExtra !== undefined ? { customer_extra: customerExtra } : {}),
        ...(r.tier.trim() ? { tier: r.tier.trim() } : {}),
        ...(r.rfmSegment.trim() ? { rfm_segment: r.rfmSegment.trim() } : {}),
      });
    }

    setSubmitting(true);
    try {
      const data = await adminFetch<{ syncedCount: number }>("/api/v1/customer-segments/import", {
        method: "POST",
        body: JSON.stringify({ customers }),
      });
      setSynced(data.syncedCount);
      setRows([emptyRow()]);
      setRefreshToken((t) => t + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Upload thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page">
      <h1>Segment khách hàng (CRM)</h1>
      <p className="subtitle">
        Upload danh sách khách hàng kèm tier/rfm_segment từ CRM — dữ liệu này dùng làm điều kiện lọc khi cấp phát
        voucher hàng loạt ở trang chi tiết campaign (Allocate), ĐỒNG THỜI là hồ sơ khách hàng chính cho mục đích chăm
        sóc khách hàng (CSKH — tra cứu/xuất tên, SĐT thật). Core không tự gọi ngược CRM, chỉ lưu lại dữ liệu bạn đẩy
        lên đây. Upsert theo mã khách hàng — chạy lại với cùng mã sẽ cập nhật đè.
      </p>
      <p className="subtitle">
        <strong>SĐT và tên LUÔN bắt buộc</strong> (quyết định 2026-08-01). Thuộc tính khác (địa chỉ, ngày sinh, giới
        tính...) tuỳ chọn — nhập dạng JSON tự do ở cột/ô &quot;Thông tin thêm&quot;.
      </p>

      <form className="card" onSubmit={handleSubmit}>
        <h2>Danh sách khách hàng</h2>
        {error && <div className="alert alert-error">{error}</div>}
        {synced !== null && <div className="alert alert-ok">Đã đồng bộ {synced} khách hàng.</div>}
        <FileUploadImport
          requiredColumns={["customer_id", "customer_phone", "customer_name"]}
          templateHeaders={["customer_id", "customer_phone", "customer_name", "customer_extra", "tier", "rfm_segment"]}
          templateSample={[["KH1001", "0900000001", "Nguyen Van A", '{"address":"123 Nguyễn Văn Cừ, Cần Thơ"}', "vip", "champions"]]}
          templateFilename="mau-import-segment-crm.csv"
          onUse={handleFileRows}
        />
        <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>...hoặc thêm nhanh từng dòng bên dưới</p>
        <div className="stack">
          {rows.map((row, i) => (
            <div key={i} className="row" style={{ alignItems: "flex-end" }}>
              <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                <label>Mã khách hàng</label>
                <input value={row.customerId} onChange={(e) => updateRow(i, { customerId: e.target.value })} required />
              </div>
              <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                <label>SĐT (bắt buộc)</label>
                <input value={row.customerPhone} onChange={(e) => updateRow(i, { customerPhone: e.target.value })} required />
              </div>
              <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                <label>Tên (bắt buộc)</label>
                <input value={row.customerName} onChange={(e) => updateRow(i, { customerName: e.target.value })} required />
              </div>
              <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                <label>Thông tin thêm (tuỳ chọn, JSON)</label>
                <input
                  value={row.customerExtraJson}
                  onChange={(e) => updateRow(i, { customerExtraJson: e.target.value })}
                  placeholder='{"address":"..."}'
                />
              </div>
              <div className="field" style={{ width: 110, marginBottom: 0 }}>
                <label>Tier</label>
                <input value={row.tier} onChange={(e) => updateRow(i, { tier: e.target.value })} placeholder="vip" />
              </div>
              <div className="field" style={{ width: 130, marginBottom: 0 }}>
                <label>RFM segment</label>
                <input value={row.rfmSegment} onChange={(e) => updateRow(i, { rfmSegment: e.target.value })} />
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
            {submitting ? "Đang upload..." : "Đồng bộ"}
          </button>
        </div>
      </form>

      <SegmentBrowseList refreshToken={refreshToken} />
    </div>
  );
}

function SegmentBrowseList({ refreshToken }: { refreshToken: number }) {
  const [rows, setRows] = useState<SegmentListRow[]>([]);
  const [offset, setOffset] = useState(0);
  const [tier, setTier] = useState("");
  const [phone, setPhone] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (tier.trim()) params.set("tier", tier.trim());
    if (phone.trim()) params.set("phone", phone.trim());
    if (customerName.trim()) params.set("customer_name", customerName.trim());
    setLoading(true);
    setError(null);
    adminFetch<{ customerSegments: SegmentListRow[] }>(`/api/v1/customer-segments?${params.toString()}`)
      .then((data) => setRows(data.customerSegments))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách"))
      .finally(() => setLoading(false));
  }, [offset, tier, phone, customerName, refreshToken]);

  return (
    <div className="card">
      <div className="card-header">
        <h2 style={{ margin: 0 }}>Danh sách đã đồng bộ</h2>
        <button
          className="btn btn-secondary btn-sm"
          disabled={rows.length === 0}
          onClick={() =>
            exportToCsv(
              rows,
              [
                { header: "customer_id", value: (r) => r.customerId },
                { header: "customer_name", value: (r) => r.customerName },
                { header: "customer_phone", value: (r) => r.customerPhone },
                { header: "customer_extra", value: (r) => (r.customerExtra ? JSON.stringify(r.customerExtra) : "") },
                { header: "tier", value: (r) => r.tier },
                { header: "rfm_segment", value: (r) => r.rfmSegment },
                { header: "synced_at", value: (r) => r.syncedAt },
              ],
              "customer-segments.csv",
            )
          }
        >
          Xuất CSV
        </button>
      </div>
      <div className="filter-bar">
        <div className="field">
          <label>Tier</label>
          <input
            value={tier}
            onChange={(e) => {
              setOffset(0);
              setTier(e.target.value);
            }}
            placeholder="vd vip"
          />
        </div>
        <div className="field">
          <label>SĐT</label>
          <input
            value={phone}
            onChange={(e) => {
              setOffset(0);
              setPhone(e.target.value);
            }}
            placeholder="vd 0900000001"
          />
        </div>
        <div className="field">
          <label>Tên khách hàng</label>
          <input
            value={customerName}
            onChange={(e) => {
              setOffset(0);
              setCustomerName(e.target.value);
            }}
            placeholder="vd nguyễn văn a"
          />
        </div>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {loading ? (
        <p className="muted">Đang tải...</p>
      ) : rows.length === 0 ? (
        <div className="empty-state">Chưa có khách hàng nào được đồng bộ.</div>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Mã KH</th>
                <th>Tên</th>
                <th>SĐT</th>
                <th>Thông tin thêm</th>
                <th>Tier</th>
                <th>RFM segment</th>
                <th>Đồng bộ lúc</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.customerId}>
                  <td className="mono">{r.customerId}</td>
                  <td>{r.customerName ?? "—"}</td>
                  <td className="mono">{r.customerPhone ?? "—"}</td>
                  <td>{fmtExtra(r.customerExtra)}</td>
                  <td>{r.tier ?? "—"}</td>
                  <td>{r.rfmSegment ?? "—"}</td>
                  <td className="muted">{fmtDateTime(r.syncedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pager">
            <span>Hiển thị {offset + 1}–{offset + rows.length}</span>
            <div className="row">
              <button className="btn btn-secondary btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                ← Trước
              </button>
              <button className="btn btn-secondary btn-sm" disabled={rows.length < PAGE_SIZE} onClick={() => setOffset(offset + PAGE_SIZE)}>
                Sau →
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
