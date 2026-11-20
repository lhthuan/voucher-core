"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { exportToCsv } from "@/lib/portal-file-import";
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
  defaultDenomination: number | null;
  createdBy: string | null;
  approvedBy: string | null;
}

function fmtVnd(n: number | null) {
  if (n === null) return "—";
  return n.toLocaleString("vi-VN") + "đ";
}

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await adminFetch<{ campaigns: Campaign[] }>("/api/v1/campaigns?limit=100");
      setCampaigns(data.campaigns);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không tải được danh sách campaign");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="page">
      <div className="spread" style={{ marginBottom: 20 }}>
        <div>
          <h1>Campaigns</h1>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Quản lý chiến dịch voucher
          </p>
        </div>
        <div className="row">
          <button
            className="btn btn-secondary"
            disabled={campaigns.length === 0}
            onClick={() =>
              exportToCsv(
                campaigns,
                [
                  { header: "code", value: (c) => c.code },
                  { header: "name", value: (c) => c.name },
                  { header: "type", value: (c) => c.type },
                  { header: "status", value: (c) => c.status },
                  { header: "quota_total", value: (c) => c.quotaTotal },
                  { header: "default_denomination", value: (c) => c.defaultDenomination },
                  { header: "starts_at", value: (c) => c.startsAt },
                  { header: "ends_at", value: (c) => c.endsAt },
                  { header: "created_by", value: (c) => c.createdBy },
                ],
                "campaigns.csv",
              )
            }
          >
            Xuất CSV
          </button>
          <Link className="btn" href="/portal/campaigns/new">
            + Tạo campaign
          </Link>
        </div>
      </div>

      <div className="card">
        {error && <div className="alert alert-error">{error}</div>}
        {loading ? (
          <p className="muted">Đang tải...</p>
        ) : campaigns.length === 0 ? (
          <div className="empty-state">Chưa có campaign nào. Tạo campaign đầu tiên ở trên.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Tên</th>
                <th>Loại</th>
                <th>Trạng thái</th>
                <th>Quota</th>
                <th>Mệnh giá</th>
                <th>Thời gian</th>
                <th>Tạo bởi</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map((c) => (
                <tr key={c.id} className="clickable" onClick={() => (window.location.href = `/portal/campaigns/${c.id}`)}>
                  <td className="mono">{c.code}</td>
                  <td>
                    <Link href={`/portal/campaigns/${c.id}`}>{c.name}</Link>
                  </td>
                  <td>{c.type}</td>
                  <td>
                    <span className={`badge badge-${c.status}`}>{c.status}</span>
                  </td>
                  <td>{c.quotaTotal ?? "—"}</td>
                  <td>{fmtVnd(c.defaultDenomination)}</td>
                  <td className="muted">
                    {fmtDate(c.startsAt)} → {fmtDate(c.endsAt)}
                  </td>
                  <td className="muted">{c.createdBy ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

