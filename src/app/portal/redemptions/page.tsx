"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { exportToCsv } from "@/lib/portal-file-import";
import { formatDateTimeVN as fmt } from "@/lib/format-datetime";

interface RedemptionRow {
  id: string;
  voucherCode: string | null;
  invoiceId: string;
  storeId: string;
  channel: string;
  basketTotal: number;
  eligibleTotal: number;
  appliedAmount: number;
  reversedAt: string | null;
  createdAt: string;
}

const PAGE_SIZE = 20;

function vnd(n: number) {
  return n.toLocaleString("vi-VN") + "đ";
}

function RedemptionsPageContent() {
  const searchParams = useSearchParams();
  const campaignId = searchParams.get("campaign_id") ?? "";
  const [campaign, setCampaign] = useState<{ name: string; code: string } | null>(null);
  const [rows, setRows] = useState<RedemptionRow[]>([]);
  const [offset, setOffset] = useState(0);
  const [storeId, setStoreId] = useState("");
  const [channel, setChannel] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!campaignId) return;
    let active = true;
    adminFetch<{ name: string; code: string }>(`/api/v1/campaigns/${encodeURIComponent(campaignId)}`)
      .then((data) => { if (active) setCampaign(data); })
      .catch(() => { if (active) setCampaign(null); });
    return () => { active = false; };
  }, [campaignId]);

  useEffect(() => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (campaignId) params.set("campaign_id", campaignId);
    if (storeId.trim()) params.set("store_id", storeId.trim());
    if (channel.trim()) params.set("channel", channel.trim());
    setLoading(true);
    setError(null);
    adminFetch<{ redemptions: RedemptionRow[] }>(`/api/v1/redemptions?${params.toString()}`)
      .then((data) => setRows(data.redemptions))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách"))
      .finally(() => setLoading(false));
  }, [offset, storeId, channel, campaignId]);

  return (
    <div className="page">
      <h1>Giao dịch đã dùng voucher</h1>
      <p className="subtitle">Xem các lần sử dụng được ghi nhận qua hệ thống hoặc đối soát ERP; lọc theo chi nhánh và kênh.</p>
      {campaignId && (
        <div className="alert alert-ok">
          Đang xem giao dịch của campaign {campaign ? <strong>{campaign.code} — {campaign.name}</strong> : <strong>{campaignId}</strong>}.{" "}
          <Link href="/portal/redemptions">Xem tất cả campaign</Link>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2 style={{ margin: 0 }}>Danh sách giao dịch</h2>
          <button
            className="btn btn-secondary btn-sm"
            disabled={rows.length === 0}
            onClick={() =>
              exportToCsv(
                rows,
                [
                  { header: "voucher_code", value: (r) => r.voucherCode },
                  { header: "invoice_id", value: (r) => r.invoiceId },
                  { header: "store_id", value: (r) => r.storeId },
                  { header: "channel", value: (r) => r.channel },
                  { header: "basket_total", value: (r) => r.basketTotal },
                  { header: "eligible_total", value: (r) => r.eligibleTotal },
                  { header: "applied_amount", value: (r) => r.appliedAmount },
                  { header: "reversed_at", value: (r) => r.reversedAt },
                  { header: "created_at", value: (r) => r.createdAt },
                ],
                "redemptions.csv",
              )
            }
          >
            Xuất CSV (trang hiện tại)
          </button>
        </div>
        <div className="filter-bar">
          <div className="field">
            <label>Chi nhánh (store_id)</label>
            <input
              value={storeId}
              onChange={(e) => {
                setOffset(0);
                setStoreId(e.target.value);
              }}
              placeholder="vd S01"
            />
          </div>
          <div className="field">
            <label>Kênh</label>
            <input
              value={channel}
              onChange={(e) => {
                setOffset(0);
                setChannel(e.target.value);
              }}
              placeholder="pos / app / web"
            />
          </div>
        </div>

        {error && <div className="alert alert-error">{error}</div>}
        {loading ? (
          <p className="muted">Đang tải...</p>
        ) : rows.length === 0 ? (
          <div className="empty-state">Không có giao dịch nào khớp bộ lọc.</div>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>Mã voucher</th>
                  <th>Hóa đơn</th>
                  <th>Chi nhánh</th>
                  <th>Kênh</th>
                  <th>Giá trị đơn</th>
                  <th>Voucher đã áp dụng</th>
                  <th>Trạng thái</th>
                  <th>Thời gian</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.voucherCode ?? "—"}</td>
                    <td className="mono">{r.invoiceId}</td>
                    <td>{r.storeId}</td>
                    <td>{r.channel}</td>
                    <td>{vnd(r.basketTotal)}</td>
                    <td>{vnd(r.appliedAmount)}</td>
                    <td>
                      {r.reversedAt ? (
                        <span className="badge badge-reinstated">ĐÃ ĐỔI TRẢ</span>
                      ) : (
                        <span className="badge badge-redeemed">REDEEMED</span>
                      )}
                    </td>
                    <td className="muted">{fmt(r.createdAt)}</td>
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
    </div>
  );
}

export default function RedemptionsPage() {
  return <Suspense fallback={<div className="page">Đang tải giao dịch...</div>}><RedemptionsPageContent /></Suspense>;
}
