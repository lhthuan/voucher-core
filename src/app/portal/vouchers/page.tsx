"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { adminFetch, ApiError, getUser } from "@/lib/admin-portal-client";
import { exportToCsv } from "@/lib/portal-file-import";
import { VOUCHER_STATUSES as STATUSES, VOUCHER_STATUS_DESCRIPTIONS as STATUS_DESCRIPTIONS } from "@/lib/voucher-status-labels";
import { formatDateTimeVN as fmt } from "@/lib/format-datetime";

interface VoucherEvent {
  fromStatus: string | null;
  toStatus: string;
  actorType: string;
  actorId: string | null;
  createdAt: string;
}

interface VoucherDetail {
  id: string;
  code: string;
  campaignId: string | null;
  denomination: number;
  status: string;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerExtra: Record<string, unknown> | null;
  tier: string | null;
  sentAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  events: VoucherEvent[];
}

interface VoucherListRow {
  id: string;
  code: string;
  campaignId: string | null;
  campaignName: string | null;
  campaignCode: string | null;
  denomination: number;
  status: string;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerExtra: Record<string, unknown> | null;
  tier: string | null;
  sentAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

const PAGE_SIZE = 20;

function fmtExtra(extra: Record<string, unknown> | null) {
  if (!extra || Object.keys(extra).length === 0) return "—";
  return Object.entries(extra)
    .map(([k, v]) => `${k}: ${v}`)
    .join(", ");
}

function VoucherLookupPageContent() {
  const searchParams = useSearchParams();
  const campaignId = searchParams.get("campaign_id") ?? "";
  const user = getUser();
  const [code, setCode] = useState("");
  const [voucher, setVoucher] = useState<VoucherDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [showVoid, setShowVoid] = useState(false);
  const [reason, setReason] = useState("");
  const [approvedByEmail, setApprovedByEmail] = useState("");
  const [voiding, setVoiding] = useState(false);

  async function searchCode(target: string) {
    setError(null);
    setNotice(null);
    setLoading(true);
    setVoucher(null);
    try {
      const data = await adminFetch<VoucherDetail>(`/api/v1/vouchers/${encodeURIComponent(target)}`);
      setVoucher(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không tìm thấy voucher");
    } finally {
      setLoading(false);
    }
  }

  async function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    await searchCode(code.trim());
  }

  function handlePickFromList(c: string) {
    setCode(c);
    searchCode(c);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleVoid(e: FormEvent) {
    e.preventDefault();
    if (!voucher) return;
    setVoiding(true);
    setError(null);
    try {
      const data = await adminFetch<{
        results: Array<{ code: string; ok: boolean; error?: { message: string } }>;
      }>("/api/v1/vouchers/void", {
        method: "POST",
        body: JSON.stringify({ entries: [{ code: voucher.code, reason, approved_by_email: approvedByEmail }] }),
      });
      const outcome = data.results[0];
      if (!outcome.ok) {
        setError(outcome.error?.message ?? "Void thất bại");
      } else {
        setNotice(`Đã thu hồi voucher ${voucher.code}.`);
        setShowVoid(false);
        const refreshed = await adminFetch<VoucherDetail>(`/api/v1/vouchers/${voucher.code}`);
        setVoucher(refreshed);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Void thất bại");
    } finally {
      setVoiding(false);
    }
  }

  return (
    <div className="page">
      <h1>Tra cứu voucher</h1>
      <p className="subtitle">Tìm theo mã voucher, xem lịch sử chuyển trạng thái</p>
      {campaignId && (
        <div className="alert alert-ok">
          Danh sách bên dưới đang lọc theo campaign đã chọn. Ô tra cứu theo mã phía trên danh sách vẫn tìm trên toàn hệ thống.{" "}
          <Link href="/portal/vouchers">Xem voucher của tất cả campaign</Link>
        </div>
      )}

      <div className="card">
        <form onSubmit={handleSearch} className="row">
          <input
            style={{ flex: 1, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 6 }}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="vd DEMO-BDAY-0001"
            required
          />
          <button className="btn" type="submit" disabled={loading}>
            {loading ? "Đang tìm..." : "Tra cứu"}
          </button>
        </form>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-ok">{notice}</div>}

      {voucher && (
        <>
          <div className="card">
            <div className="card-header">
              <h2 style={{ margin: 0 }}>
                <span className="mono">{voucher.code}</span>{" "}
                <span className={`badge badge-${voucher.status.toLowerCase()}`}>{voucher.status}</span>
              </h2>
              {voucher.status !== "VOIDED" && (
                <button className="btn btn-danger btn-sm" onClick={() => setShowVoid((v) => !v)}>
                  Thu hồi (void)
                </button>
              )}
            </div>

            <div className="field-row">
              <div>
                <div className="muted" style={{ fontSize: 12 }}>Mệnh giá</div>
                <div>{voucher.denomination.toLocaleString("vi-VN")}đ</div>
              </div>
              <div>
                <div className="muted" style={{ fontSize: 12 }}>Khách hàng</div>
                <div>{voucher.customerName ?? voucher.customerId ?? "—"}</div>
              </div>
            </div>
            <div className="field-row">
              <div>
                <div className="muted" style={{ fontSize: 12 }}>SĐT</div>
                <div className="mono">{voucher.customerPhone ?? "—"}</div>
              </div>
              <div>
                <div className="muted" style={{ fontSize: 12 }}>Thông tin thêm</div>
                <div>{fmtExtra(voucher.customerExtra)}</div>
              </div>
            </div>
            <div className="field-row">
              <div>
                <div className="muted" style={{ fontSize: 12 }}>Gửi lúc</div>
                <div>{fmt(voucher.sentAt)}</div>
              </div>
              <div>
                <div className="muted" style={{ fontSize: 12 }}>Hết hạn</div>
                <div>{fmt(voucher.expiresAt)}</div>
              </div>
            </div>

            {showVoid && (
              <form onSubmit={handleVoid} className="card" style={{ background: "var(--bg)", marginTop: 12, marginBottom: 0 }}>
                <div className="field">
                  <label>Lý do</label>
                  <input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Phát hiện gian lận..." />
                </div>
                <div className="field">
                  <label>Email người duyệt (phải là tài khoản admin khác bạn)</label>
                  <input
                    required
                    type="email"
                    value={approvedByEmail}
                    onChange={(e) => setApprovedByEmail(e.target.value)}
                    placeholder="admin@trungson.vn"
                  />
                  <p className="hint">Bạn đang đăng nhập: {user?.email}</p>
                </div>
                <button className="btn btn-danger" type="submit" disabled={voiding}>
                  {voiding ? "Đang xử lý..." : "Xác nhận thu hồi"}
                </button>
              </form>
            )}
          </div>

          <div className="card">
            <h2>Lịch sử</h2>
            <table>
              <thead>
                <tr>
                  <th>Từ</th>
                  <th>Đến</th>
                  <th>Actor</th>
                  <th>Thời gian</th>
                </tr>
              </thead>
              <tbody>
                {voucher.events.map((e, i) => (
                  <tr key={i}>
                    <td>{e.fromStatus ?? "—"}</td>
                    <td>
                      <span className={`badge badge-${e.toStatus.toLowerCase()}`}>{e.toStatus}</span>
                    </td>
                    <td className="mono">
                      {e.actorType}
                      {e.actorId ? `:${e.actorId}` : ""}
                    </td>
                    <td className="muted">{fmt(e.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <VoucherBrowseList key={campaignId} campaignId={campaignId} onPick={handlePickFromList} />
    </div>
  );
}

export default function VoucherLookupPage() {
  return <Suspense fallback={<div className="page">Đang tải danh sách voucher...</div>}><VoucherLookupPageContent /></Suspense>;
}

function VoucherBrowseList({ onPick, campaignId }: { onPick: (code: string) => void; campaignId: string }) {
  const [rows, setRows] = useState<VoucherListRow[]>([]);
  const [count, setCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState("");
  const [codePrefix, setCodePrefix] = useState("");
  const [phone, setPhone] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [campaignName, setCampaignName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (campaignId) params.set("campaign_id", campaignId);
    if (status) params.set("status", status);
    if (codePrefix.trim()) params.set("code", codePrefix.trim());
    if (phone.trim()) params.set("phone", phone.trim());
    if (customerName.trim()) params.set("customer_name", customerName.trim());
    if (campaignName.trim()) params.set("campaign_name", campaignName.trim());
    setLoading(true);
    setError(null);
    adminFetch<{ vouchers: VoucherListRow[]; count: number }>(`/api/v1/vouchers?${params.toString()}`)
      .then((data) => {
        setRows(data.vouchers);
        setCount(data.count);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách"))
      .finally(() => setLoading(false));
  }, [offset, status, codePrefix, phone, customerName, campaignName, campaignId]);

  return (
    <div className="card">
      <div className="card-header">
        <h2 style={{ margin: 0 }}>Danh sách voucher</h2>
        <button
          className="btn btn-secondary btn-sm"
          disabled={rows.length === 0}
          onClick={() =>
            exportToCsv(
              rows,
              [
                { header: "code", value: (v) => v.code },
                { header: "status", value: (v) => v.status },
                { header: "campaign_code", value: (v) => v.campaignCode },
                { header: "campaign_name", value: (v) => v.campaignName },
                { header: "customer_id", value: (v) => v.customerId },
                { header: "customer_name", value: (v) => v.customerName },
                { header: "customer_phone", value: (v) => v.customerPhone },
                { header: "customer_extra", value: (v) => (v.customerExtra ? JSON.stringify(v.customerExtra) : "") },
                { header: "denomination", value: (v) => v.denomination },
                { header: "tier", value: (v) => v.tier },
                { header: "expires_at", value: (v) => v.expiresAt },
                { header: "created_at", value: (v) => v.createdAt },
              ],
              "vouchers.csv",
            )
          }
        >
          Xuất CSV (trang hiện tại)
        </button>
      </div>
      <div className="filter-bar">
        <div className="field">
          <label>Trạng thái</label>
          <select
            value={status}
            onChange={(e) => {
              setOffset(0);
              setStatus(e.target.value);
            }}
          >
            <option value="">Tất cả</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>Mã bắt đầu bằng</label>
          <input
            value={codePrefix}
            onChange={(e) => {
              setOffset(0);
              setCodePrefix(e.target.value);
            }}
            placeholder="vd DEMO-"
          />
        </div>
        <div className="field">
          <label>Tên/mã chiến dịch</label>
          <input
            value={campaignName}
            onChange={(e) => {
              setOffset(0);
              setCampaignName(e.target.value);
            }}
            placeholder="vd Lucky Spin"
          />
        </div>
        <div className="field">
          <label>SĐT khách hàng</label>
          <input
            value={phone}
            onChange={(e) => {
              setOffset(0);
              setPhone(e.target.value);
            }}
            placeholder="vd 0909xxxxxx"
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
      <details className="hint" style={{ marginBottom: 12 }}>
        <summary style={{ cursor: "pointer" }}>Ý nghĩa các trạng thái voucher</summary>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
          {STATUSES.map((s) => (
            <li key={s}>
              <span className="mono">{s}</span> — {STATUS_DESCRIPTIONS[s]}
            </li>
          ))}
        </ul>
      </details>

      {error && <div className="alert alert-error">{error}</div>}
      {loading ? (
        <p className="muted">Đang tải...</p>
      ) : rows.length === 0 ? (
        <div className="empty-state">Không có voucher nào khớp bộ lọc.</div>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Mã</th>
                <th>Trạng thái</th>
                <th>Khách hàng</th>
                <th>SĐT</th>
                <th>Mệnh giá</th>
                <th>Hết hạn</th>
                <th>Chiến dịch</th>
                <th>Tạo lúc</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.id} className="clickable" onClick={() => onPick(v.code)}>
                  <td className="mono">{v.code}</td>
                  <td>
                    <span className={`badge badge-${v.status.toLowerCase()}`}>{v.status}</span>
                  </td>
                  <td>{v.customerName ?? v.customerId ?? "—"}</td>
                  <td className="mono">{v.customerPhone ?? "—"}</td>
                  <td>{v.denomination.toLocaleString("vi-VN")}đ</td>
                  <td className="muted">{fmt(v.expiresAt)}</td>
                  <td className="muted">{v.campaignName ?? v.campaignCode ?? "—"}</td>
                  <td className="muted">{fmt(v.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pager">
            <span>
              Hiển thị {offset + 1}–{offset + rows.length}{count === PAGE_SIZE ? "+" : ""}
            </span>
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
