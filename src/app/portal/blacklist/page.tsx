"use client";

import { useEffect, useState, type FormEvent } from "react";
import { adminFetch, ApiError, getUser } from "@/lib/admin-portal-client";
import { exportToCsv } from "@/lib/portal-file-import";
import { formatDateTimeVN as fmtDateTime } from "@/lib/format-datetime";

interface BlacklistEntry {
  phone: string;
  reason: string | null;
  createdBy: string | null;
  createdAt: string;
}

export default function BlacklistPage() {
  const user = getUser();
  const [refreshToken, setRefreshToken] = useState(0);

  if (user?.role !== "admin") {
    return (
      <div className="page">
        <h1>Blacklist SĐT</h1>
        <div className="alert alert-error">Chỉ tài khoản role admin mới được quản lý blacklist.</div>
      </div>
    );
  }

  return (
    <div className="page">
      <h1>Blacklist SĐT</h1>
      <p className="subtitle">
        Chặn SĐT khỏi <span className="mono">POST /api/v1/issue</span> (chống gom hàng/mua đi bán lại — mục 6.4
        SPEC). Danh sách bên dưới liệt kê đầy đủ SĐT đang bị chặn.
      </p>

      <CheckForm />

      <div className="field-row">
        <AddForm onDone={() => setRefreshToken((t) => t + 1)} />
        <RemoveForm onDone={() => setRefreshToken((t) => t + 1)} />
      </div>

      <BlacklistList refreshToken={refreshToken} />
    </div>
  );
}

const PAGE_SIZE = 20;

function BlacklistList({ refreshToken }: { refreshToken: number }) {
  const [rows, setRows] = useState<BlacklistEntry[]>([]);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    setLoading(true);
    setError(null);
    adminFetch<{ entries: BlacklistEntry[] }>(`/api/v1/blacklist?${params.toString()}`)
      .then((data) => setRows(data.entries))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách"))
      .finally(() => setLoading(false));
  }, [offset, refreshToken]);

  return (
    <div className="card">
      <div className="card-header">
        <h2 style={{ margin: 0 }}>Danh sách đang bị chặn</h2>
        <button
          className="btn btn-secondary btn-sm"
          disabled={rows.length === 0}
          onClick={() =>
            exportToCsv(
              rows,
              [
                { header: "phone", value: (r) => r.phone },
                { header: "reason", value: (r) => r.reason },
                { header: "created_by", value: (r) => r.createdBy },
                { header: "created_at", value: (r) => r.createdAt },
              ],
              "blacklist.csv",
            )
          }
        >
          Xuất CSV (trang hiện tại)
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {loading ? (
        <p className="muted">Đang tải...</p>
      ) : rows.length === 0 ? (
        <div className="empty-state">Chưa có SĐT nào bị chặn.</div>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>SĐT</th>
                <th>Lý do</th>
                <th>Chặn bởi</th>
                <th>Thời gian</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.phone}>
                  <td className="mono">{e.phone}</td>
                  <td className="muted">{e.reason ?? "—"}</td>
                  <td className="muted">{e.createdBy ?? "—"}</td>
                  <td className="muted">{fmtDateTime(e.createdAt)}</td>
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

interface CheckResult {
  blacklisted: boolean;
  reason?: string | null;
  createdBy?: string | null;
  createdAt?: string | null;
}

function CheckForm() {
  const [phone, setPhone] = useState("");
  const [result, setResult] = useState<CheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setChecking(true);
    setError(null);
    setResult(null);
    try {
      const data = await adminFetch<CheckResult>(`/api/v1/blacklist/check?phone=${encodeURIComponent(phone.trim())}`);
      setResult(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Kiểm tra thất bại");
    } finally {
      setChecking(false);
    }
  }

  return (
    <form className="card" onSubmit={handleSubmit}>
      <h2>Kiểm tra 1 SĐT</h2>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="row">
        <input
          style={{ flex: 1, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 6 }}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="09xxxxxxxx"
          required
        />
        <button className="btn btn-secondary" type="submit" disabled={checking}>
          {checking ? "Đang kiểm tra..." : "Kiểm tra"}
        </button>
      </div>
      {result && (
        <div className={`alert ${result.blacklisted ? "alert-error" : "alert-ok"}`} style={{ marginTop: 12, marginBottom: 0 }}>
          {result.blacklisted
            ? `SĐT này ĐANG bị chặn — lý do: ${result.reason ?? "—"} (thêm bởi ${result.createdBy ?? "—"} lúc ${fmtDateTime(result.createdAt)})`
            : "SĐT này KHÔNG nằm trong blacklist."}
        </div>
      )}
    </form>
  );
}

function AddForm({ onDone }: { onDone: () => void }) {
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch("/api/v1/blacklist", { method: "POST", body: JSON.stringify({ phone, reason }) });
      setNotice(`Đã chặn ${phone}.`);
      onDone();
      setPhone("");
      setReason("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Chặn thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="card" onSubmit={handleSubmit} style={{ flex: 1 }}>
      <h2>Chặn SĐT</h2>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-ok">{notice}</div>}
      <div className="field">
        <label>Số điện thoại</label>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09xxxxxxxx" required />
      </div>
      <div className="field">
        <label>Lý do</label>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Nghi gom mã / mua đi bán lại" required />
      </div>
      <button className="btn btn-danger" type="submit" disabled={submitting}>
        {submitting ? "Đang xử lý..." : "Chặn SĐT"}
      </button>
    </form>
  );
}

function RemoveForm({ onDone }: { onDone: () => void }) {
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch("/api/v1/blacklist", { method: "DELETE", body: JSON.stringify({ phone }) });
      setNotice(`Đã gỡ chặn ${phone}.`);
      onDone();
      setPhone("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gỡ chặn thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="card" onSubmit={handleSubmit} style={{ flex: 1 }}>
      <h2>Gỡ chặn SĐT</h2>
      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-ok">{notice}</div>}
      <div className="field">
        <label>Số điện thoại</label>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09xxxxxxxx" required />
      </div>
      <button className="btn btn-secondary" type="submit" disabled={submitting}>
        {submitting ? "Đang xử lý..." : "Gỡ chặn"}
      </button>
    </form>
  );
}
