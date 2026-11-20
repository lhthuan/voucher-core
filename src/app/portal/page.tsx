"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminFetch, ApiError, getUser } from "@/lib/admin-portal-client";
import { formatDateVN as fmtDate } from "@/lib/format-datetime";

interface Campaign {
  id: string;
  code: string;
  name: string;
  type: string;
  status: string;
  quotaTotal: number | null;
  startsAt: string;
  endsAt: string;
  createdAt: string;
}

export default function DashboardPage() {
  const user = getUser();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminFetch<{ campaigns: Campaign[] }>("/api/v1/campaigns?limit=200")
      .then((data) => setCampaigns(data.campaigns))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được dữ liệu tổng quan"))
      .finally(() => setLoading(false));
  }, []);

  const running = campaigns.filter((c) => c.status === "running").length;
  const draft = campaigns.filter((c) => c.status === "draft").length;
  const approved = campaigns.filter((c) => c.status === "approved").length;
  const closed = campaigns.filter((c) => c.status === "closed").length;
  const recent = [...campaigns]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 8);

  return (
    <div className="page">
      <h1>Chào {user?.name?.split(" ").pop() ?? ""} 👋</h1>
      <p className="subtitle">Tổng quan hoạt động Voucher Core — Trung Sơn Pharma</p>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Tổng chiến dịch</div>
          <div className="kpi-value">{loading ? "—" : campaigns.length}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Đang chạy</div>
          <div className="kpi-value" style={{ color: "var(--ok)" }}>{loading ? "—" : running}</div>
          <div className="kpi-sub">running</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Chờ duyệt</div>
          <div className="kpi-value" style={{ color: "var(--warn)" }}>{loading ? "—" : draft}</div>
          <div className="kpi-sub">draft — cần role admin duyệt</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Đã duyệt, chưa chạy</div>
          <div className="kpi-value">{loading ? "—" : approved}</div>
          <div className="kpi-sub">approved</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Đã đóng</div>
          <div className="kpi-value muted">{loading ? "—" : closed}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 style={{ margin: 0 }}>Lối tắt</h2>
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
          <Link className="btn" href="/portal/campaigns">+ Tạo campaign</Link>
          <Link className="btn btn-secondary" href="/portal/vouchers">Tra cứu voucher</Link>
          <Link className="btn btn-secondary" href="/portal/batches">Import lô ERP</Link>
          <Link className="btn btn-secondary" href="/portal/dispatch">Gửi ZNS/SMS</Link>
          {user?.role === "admin" && (
            <Link className="btn btn-secondary" href="/portal/system/api-clients">Quản lý tích hợp API</Link>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 style={{ margin: 0 }}>Chiến dịch gần đây</h2>
          <Link href="/portal/campaigns" className="hint">Xem tất cả →</Link>
        </div>
        {loading ? (
          <p className="muted">Đang tải...</p>
        ) : recent.length === 0 ? (
          <div className="empty-state">Chưa có chiến dịch nào.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Tên</th>
                <th>Loại</th>
                <th>Trạng thái</th>
                <th>Tạo lúc</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((c) => (
                <tr key={c.id} className="clickable" onClick={() => (window.location.href = `/portal/campaigns/${c.id}`)}>
                  <td className="mono">{c.code}</td>
                  <td>
                    <Link href={`/portal/campaigns/${c.id}`}>{c.name}</Link>
                  </td>
                  <td>{c.type}</td>
                  <td>
                    <span className={`badge badge-${c.status}`}>{c.status}</span>
                  </td>
                  <td className="muted">{fmtDate(c.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
