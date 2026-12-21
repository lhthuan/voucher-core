"use client";

import { useState, type FormEvent } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { formatDateTimeVN } from "@/lib/format-datetime";
import { useBranchChoices, useCampaignChoices } from "@/lib/portal-choices";
import { CampaignSelect } from "@/components/campaign-select";

interface ClaimOutput {
  code: string;
  denomination: number;
  expiresAt: string;
  status: string;
  alreadyClaimed: boolean;
}

export default function BranchClaimTestPage() {
  const campaigns = useCampaignChoices();
  const branches = useBranchChoices();
  const eligibleCampaigns = campaigns.items.filter((campaign) => campaign.distributionMode === "branch_pool");
  const [campaignCode, setCampaignCode] = useState("");
  const [branchCode, setBranchCode] = useState("");
  const [externalRef, setExternalRef] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [result, setResult] = useState<ClaimOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const data = await adminFetch<ClaimOutput>("/api/v1/branches/claim", {
        method: "POST",
        body: JSON.stringify({
          campaign_code: campaignCode.trim(),
          branch_code: branchCode.trim(),
          external_ref: externalRef.trim(),
          ...(customerPhone.trim() ? { customer_phone: customerPhone.trim() } : {}),
        }),
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Rút mã thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page">
      <h1>Kiểm thử cấp mã tại chi nhánh</h1>
      <p className="subtitle">
        Gọi thử <span className="mono">POST /api/v1/branches/claim</span> — mô phỏng POS chi nhánh rút 1 mã còn trống
        từ lô đã cấp cho chi nhánh đó. Campaign phải <span className="mono">distribution_mode=&apos;branch_pool&apos;</span>{" "}
        và đã có lô cấp cho chi nhánh này (xem trang chi tiết campaign). <span className="mono">external_ref</span>{" "}
        bắt buộc — dùng làm mã hoá đơn/giao dịch, gọi lại đúng mã này sẽ trả về đúng mã voucher cũ (idempotent), không
        rút thêm.
      </p>
      <div className="alert alert-error">Đây là yêu cầu thật trên môi trường đang kết nối; thao tác có thể lấy và kích hoạt một mã trong lô chi nhánh.</div>

      <form className="card" onSubmit={handleSubmit} style={{ maxWidth: 480 }}>
        <h2>Yêu cầu rút mã</h2>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="field">
          <label htmlFor="claim-campaign">Chọn campaign</label>
          <CampaignSelect id="claim-campaign" value={campaignCode} onChange={setCampaignCode} campaigns={eligibleCampaigns} loading={campaigns.loading} error={campaigns.error} onRetry={campaigns.reload} required />
          <p className="hint">Chỉ hiển thị campaign phát hành theo cụm chi nhánh.</p>
        </div>
        <div className="field">
          <label htmlFor="claim-branch">Chọn chi nhánh</label>
          <select id="claim-branch" value={branchCode} onChange={(e) => setBranchCode(e.target.value)} disabled={branches.loading || !!branches.error} required>
            <option value="">{branches.loading ? "Đang tải chi nhánh..." : "— Chọn chi nhánh —"}</option>
            {branchCode && !branches.loading && !branches.items.some((branch) => branch.code === branchCode) && <option value={branchCode} disabled>Chi nhánh không còn hoạt động</option>}
            {branches.items.map((branch) => <option key={branch.id} value={branch.code}>{branch.name} — {branch.code}</option>)}
          </select>
          {branches.error && <p className="hint">Không tải được chi nhánh: {branches.error} <button type="button" className="btn btn-secondary btn-sm" onClick={branches.reload}>Thử lại</button></p>}
          {!branches.loading && !branches.error && branches.items.length === 0 && <p className="hint">Chưa có chi nhánh đang hoạt động.</p>}
        </div>
        <div className="field">
          <label>External ref (bắt buộc — mã hoá đơn/giao dịch)</label>
          <input value={externalRef} onChange={(e) => setExternalRef(e.target.value)} placeholder="vd HD-2026-0001" required />
        </div>
        <div className="field">
          <label>SĐT khách (tuỳ chọn, trừ khi campaign bắt buộc)</label>
          <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="để trống nếu khách vãng lai" />
        </div>
        <button className="btn" type="submit" disabled={submitting || campaigns.loading || !!campaigns.error || branches.loading || !!branches.error || (!!campaignCode && !eligibleCampaigns.some((campaign) => campaign.code === campaignCode)) || (!!branchCode && !branches.items.some((branch) => branch.code === branchCode))}>
          {submitting ? "Đang rút mã..." : "Rút mã"}
        </button>
      </form>

      {result && (
        <div className="card" style={{ maxWidth: 480 }}>
          <div className="card-header">
            <h2 style={{ margin: 0 }}>
              <span className="mono">{result.code}</span>{" "}
              <span className="badge badge-active">{result.status}</span>
            </h2>
          </div>
          {result.alreadyClaimed && (
            <div className="alert alert-ok">External ref này đã rút mã trước đó — trả về đúng mã cũ (idempotent).</div>
          )}
          <div className="field-row">
            <div>
              <div className="muted" style={{ fontSize: 12 }}>Mệnh giá</div>
              <div>{result.denomination.toLocaleString("vi-VN")}đ</div>
            </div>
            <div>
              <div className="muted" style={{ fontSize: 12 }}>Hết hạn</div>
              <div>{formatDateTimeVN(result.expiresAt)}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
