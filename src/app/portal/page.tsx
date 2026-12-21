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

const STATUS_LABELS: Record<string, string> = { draft: "Bản nháp", approved: "Đã duyệt", running: "Đang chạy", closed: "Đã đóng" };
const TYPE_LABELS: Record<string, string> = { birthday: "Sinh nhật", game: "Trò chơi", event: "Sự kiện", ctkm: "Khuyến mãi" };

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
  const countReady = !loading && !error;
  const recent = [...campaigns]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 8);

  return (
    <div className="page">
      <h1>Xin chào{user?.name ? `, ${user.name}` : ""}</h1>
      <p className="subtitle">Chọn công việc bạn muốn thực hiện. Mỗi campaign có thể được thiết lập, theo dõi và bổ sung mã trong suốt quá trình vận hành.</p>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="workflow-grid">
        <section className="workflow-card">
          <span className="workflow-number">01</span>
          <h2>Chuẩn bị campaign</h2>
          <p>Tạo chương trình, chọn cách phát hành, khai báo mệnh giá và thiết lập quy tắc áp dụng.</p>
          <Link className="btn" href="/portal/campaigns/new">Tạo campaign mới</Link>
          <div className="workflow-links"><Link href="/portal/batches">Nhập mã ERP</Link><Link href="/portal/rule-sets">Quy tắc loại trừ</Link><Link href="/portal/game-rules">Luật chơi</Link><Link href="/portal/customer-segments">Nhóm khách CRM</Link></div>
        </section>
        <section className="workflow-card">
          <span className="workflow-number">02</span>
          <h2>Vận hành campaign</h2>
          <p>Bổ sung mã từ ERP, tra cứu voucher, theo dõi giao dịch và đối soát trong khi chương trình chạy.</p>
          <Link className="btn" href="/portal/campaigns">Quản lý campaign</Link>
          <div className="workflow-links"><Link href="/portal/batches">Nhập mã ERP</Link><Link href="/portal/vouchers">Tra cứu voucher</Link><Link href="/portal/redemptions">Giao dịch sử dụng</Link><Link href="/portal/reports">Báo cáo</Link></div>
        </section>
        <section className="workflow-card">
          <span className="workflow-number">03</span>
          <h2>Hệ thống &amp; kết nối</h2>
          <p>Tra cứu tài liệu, kiểm thử tích hợp và quản lý kết nối hoặc tài khoản theo quyền được cấp.</p>
          <Link className="btn btn-secondary" href="/portal/docs/api">Xem tài liệu API</Link>
          <div className="workflow-links"><Link href="/portal/issue">Kiểm thử cấp mã</Link>{user?.role === "admin" && <><Link href="/portal/system/api-clients">Kết nối API</Link><Link href="/portal/system/audit-log">Nhật ký quản trị</Link></>}</div>
        </section>
      </div>

      <div className="spread" style={{ margin: "8px 0 12px" }}>
        <h2 style={{ margin: 0 }}>Tình hình campaign</h2>
        <span className="hint">Tính trên tối đa 200 campaign gần nhất</span>
      </div>
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Tổng chiến dịch</div>
          <div className="kpi-value">{countReady ? campaigns.length : "—"}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Đang chạy</div>
          <div className="kpi-value" style={{ color: "var(--ok)" }}>{countReady ? running : "—"}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Bản nháp</div>
          <div className="kpi-value" style={{ color: "var(--warn)" }}>{countReady ? draft : "—"}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Đã duyệt, chưa chạy</div>
          <div className="kpi-value">{countReady ? approved : "—"}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Đã đóng</div>
          <div className="kpi-value muted">{countReady ? closed : "—"}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 style={{ margin: 0 }}>Chiến dịch gần đây</h2>
          <Link href="/portal/campaigns" className="hint">Xem tất cả →</Link>
        </div>
        {loading ? (
          <p className="muted">Đang tải...</p>
        ) : error ? (
          <p className="hint">Không thể hiển thị campaign gần đây. Vui lòng tải lại trang để thử lại.</p>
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
                <tr key={c.id}>
                  <td className="mono">{c.code}</td>
                  <td>
                    <Link href={`/portal/campaigns/${c.id}`}>{c.name}</Link>
                  </td>
                  <td>{TYPE_LABELS[c.type] ?? c.type}</td>
                  <td>
                    <span className={`badge badge-${c.status}`}>{STATUS_LABELS[c.status] ?? c.status}</span>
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
