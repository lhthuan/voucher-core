"use client";

import { Fragment, useEffect, useState } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { exportToCsv } from "@/lib/portal-file-import";
import { formatDateTimeVN as fmt } from "@/lib/format-datetime";

interface AuditRow {
  id: number;
  userId: string;
  userEmail: string | null;
  action: string;
  target: string | null;
  detail: unknown;
  createdAt: string;
}

const PAGE_SIZE = 25;

export default function AuditLogPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [offset, setOffset] = useState(0);
  const [action, setAction] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (action.trim()) params.set("action", action.trim());
    setLoading(true);
    setError(null);
    adminFetch<{ auditLog: AuditRow[] }>(`/api/v1/admin-audit-log?${params.toString()}`)
      .then((data) => setRows(data.auditLog))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được nhật ký"))
      .finally(() => setLoading(false));
  }, [offset, action]);

  return (
    <div className="page">
      <h1>Nhật ký quản trị</h1>
      <p className="subtitle">Xem các hành động quản trị được ghi nhận như đăng nhập, duyệt campaign, thu hồi voucher và tạo tích hợp.</p>

      <div className="card">
        <div className="card-header">
          <h2 style={{ margin: 0 }}>Danh sách</h2>
          <button
            className="btn btn-secondary btn-sm"
            disabled={rows.length === 0}
            onClick={() =>
              exportToCsv(
                rows,
                [
                  { header: "created_at", value: (r) => r.createdAt },
                  { header: "user_email", value: (r) => r.userEmail ?? r.userId },
                  { header: "action", value: (r) => r.action },
                  { header: "target", value: (r) => r.target },
                  { header: "detail", value: (r) => JSON.stringify(r.detail) },
                ],
                "audit-log.csv",
              )
            }
          >
            Xuất CSV (trang hiện tại)
          </button>
        </div>
        <div className="filter-bar">
          <div className="field">
            <label>Hành động</label>
            <input
              value={action}
              onChange={(e) => {
                setOffset(0);
                setAction(e.target.value);
              }}
              placeholder="vd void_voucher, login"
            />
          </div>
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {loading ? (
          <p className="muted">Đang tải...</p>
        ) : rows.length === 0 ? (
          <div className="empty-state">Không có bản ghi nào khớp bộ lọc.</div>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Người thực hiện</th>
                  <th>Hành động</th>
                  <th>Đối tượng</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <Fragment key={r.id}>
                    <tr className="clickable" onClick={() => setExpanded(expanded === r.id ? null : r.id)}>
                      <td className="muted">{fmt(r.createdAt)}</td>
                      <td>{r.userEmail ?? <span className="mono">{r.userId}</span>}</td>
                      <td>
                        <span className="badge badge-imported">{r.action}</span>
                      </td>
                      <td className="mono">{r.target ?? "—"}</td>
                      <td className="muted">{expanded === r.id ? "▲" : "▼"}</td>
                    </tr>
                    {expanded === r.id && (
                      <tr>
                        <td colSpan={5}>
                          <pre className="mono" style={{ whiteSpace: "pre-wrap", background: "var(--bg)", padding: 10, borderRadius: 6, margin: 0 }}>
                            {JSON.stringify(r.detail, null, 2)}
                          </pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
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
    </div>
  );
}
