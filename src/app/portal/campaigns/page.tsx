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
  voucherCount?: number;
}

function fmtVnd(n: number | null) {
  if (n === null) return "—";
  return n.toLocaleString("vi-VN") + "đ";
}

const PAGE_SIZE = 50;
const STATUS_LABELS: Record<string, string> = { draft: "Bản nháp", approved: "Đã duyệt", running: "Đang chạy", closed: "Đã đóng" };
const TYPE_LABELS: Record<string, string> = { birthday: "Sinh nhật", game: "Trò chơi", event: "Sự kiện", ctkm: "Khuyến mãi" };

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [status, setStatus] = useState("");
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset), include_voucher_counts: "true" });
        if (search.trim()) params.set("q", search.trim());
        if (status) params.set("status", status);
        const data = await adminFetch<{ campaigns: Campaign[] }>(`/api/v1/campaigns?${params.toString()}`, { signal: controller.signal });
        if (!controller.signal.aborted) setCampaigns(data.campaigns);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof ApiError ? err.message : "Không tải được danh sách campaign");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, [offset, status, search]);

  return (
    <div className="page">
      <div className="spread" style={{ marginBottom: 20 }}>
        <div>
          <h1>Quản lý campaign</h1>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Chọn một campaign để bổ sung mã, kiểm tra voucher, giao dịch và báo cáo.
          </p>
        </div>
        <div className="row">
          <button
            className="btn btn-secondary"
            disabled={loading || !!error || campaigns.length === 0}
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
                  { header: "voucher_count", value: (c) => c.voucherCount ?? "" },
                  { header: "starts_at", value: (c) => c.startsAt },
                  { header: "ends_at", value: (c) => c.endsAt },
                  { header: "created_by", value: (c) => c.createdBy },
                ],
                "campaigns.csv",
              )
            }
          >
            Xuất CSV (trang hiện tại)
          </button>
          <Link className="btn" href="/portal/campaigns/new">
            + Tạo campaign
          </Link>
        </div>
      </div>

      <div className="card">
        {error && <div className="alert alert-error">{error}</div>}
        <form className="filter-bar" onSubmit={(e) => { e.preventDefault(); setOffset(0); setSearch(searchInput); }}>
          <div className="field"><label>Tìm theo tên hoặc mã campaign</label><input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Nhập tên hoặc mã" /></div>
          <div className="field"><label>Trạng thái</label><select value={status} onChange={(e) => { setOffset(0); setStatus(e.target.value); }}><option value="">Tất cả</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
          <button type="submit" className="btn btn-secondary">Tìm campaign</button>
        </form>
        <p className="hint">Số voucher gồm tất cả mã đã gắn với campaign, kể cả mã chưa cấp hoặc đã sử dụng. Bấm vào số mã để xem danh sách.</p>
        {loading ? (
          <p className="muted">Đang tải...</p>
        ) : error ? (
          <p className="hint">Vui lòng tải lại trang để thử lại.</p>
        ) : campaigns.length === 0 ? (
          <div className="empty-state">Không tìm thấy campaign phù hợp.</div>
        ) : (
          <div style={{ overflowX: "auto" }}><table>
            <thead>
              <tr>
                <th>Mã campaign</th>
                <th>Tên</th>
                <th>Loại</th>
                <th>Trạng thái</th>
                <th>Quota</th>
                <th>Mệnh giá</th>
                <th>Voucher đã có</th>
                <th>Thời gian</th>
                <th>Tạo bởi</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map((c) => (
                <tr key={c.id}>
                  <td className="mono">{c.code}</td>
                  <td>
                    <Link href={`/portal/campaigns/${c.id}`}>{c.name}</Link>
                  </td>
                  <td>{TYPE_LABELS[c.type] ?? c.type}</td>
                  <td>
                    <span className={`badge badge-${c.status}`}>{STATUS_LABELS[c.status] ?? c.status}</span>
                  </td>
                  <td>{c.quotaTotal ?? "—"}</td>
                  <td>{fmtVnd(c.defaultDenomination)}</td>
                  <td>
                    {c.voucherCount === undefined ? "—" : (
                      <Link href={`/portal/vouchers?campaign_id=${encodeURIComponent(c.id)}`}>
                        {c.voucherCount === 0 ? "Chưa có mã" : `${c.voucherCount.toLocaleString("vi-VN")} mã`}
                      </Link>
                    )}
                  </td>
                  <td className="muted">
                    {fmtDate(c.startsAt)} → {fmtDate(c.endsAt)}
                  </td>
                  <td className="muted">{c.createdBy ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        <div className="pager">
          <span>{loading || error ? "" : `Hiển thị ${campaigns.length} campaign`}</span>
          <div className="row"><button type="button" className="btn btn-secondary btn-sm" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>← Trước</button><button type="button" className="btn btn-secondary btn-sm" disabled={loading || campaigns.length < PAGE_SIZE} onClick={() => setOffset(offset + PAGE_SIZE)}>Sau →</button></div>
        </div>
      </div>
    </div>
  );
}

