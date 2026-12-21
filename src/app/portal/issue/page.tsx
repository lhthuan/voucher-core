"use client";

import { useState, type CSSProperties, type FormEvent } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { formatDateTimeVN } from "@/lib/format-datetime";
import { useCampaignChoices } from "@/lib/portal-choices";
import { CampaignSelect } from "@/components/campaign-select";

interface IssueOutput {
  code: string;
  denomination: number;
  expiresAt: string;
  status: string;
  alreadyIssued: boolean;
  remainingPlaysToday?: number | null;
  remainingMessage?: string | null;
}

interface IssueFormValues {
  campaignCode: string;
  phone: string;
  customerName: string;
  customerExtraJson: string;
  externalRef: string;
  denomination: string;
}

type BuiltRequest = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

// Dùng chung cho CẢ preview (hiển thị live bên phải) LẪN lúc submit thật —
// tránh 2 chỗ tự suy ra request body rồi lệch nhau.
function buildRequestBody(v: IssueFormValues): BuiltRequest {
  let customerExtra: unknown;
  if (v.customerExtraJson.trim()) {
    try {
      customerExtra = JSON.parse(v.customerExtraJson);
    } catch {
      return { ok: false, error: 'Thông tin thêm không phải JSON hợp lệ — vd {"date_of_birth":"1995-01-01","gender":"male"}' };
    }
  }
  return {
    ok: true,
    body: {
      campaign_code: v.campaignCode.trim(),
      phone: v.phone.trim(),
      customer_name: v.customerName.trim(),
      ...(customerExtra !== undefined ? { customer_extra: customerExtra } : {}),
      ...(v.externalRef.trim() ? { external_ref: v.externalRef.trim() } : {}),
      ...(v.denomination.trim() ? { denomination: Number(v.denomination) } : {}),
    },
  };
}

const jsonBoxStyle: CSSProperties = {
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  background: "var(--bg)",
  padding: 10,
  borderRadius: 6,
  margin: 0,
  fontSize: 13,
};

export default function IssueTestPage() {
  const choices = useCampaignChoices();
  const [campaignCode, setCampaignCode] = useState("");
  const [phone, setPhone] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerExtraJson, setCustomerExtraJson] = useState("");
  const [externalRef, setExternalRef] = useState("");
  const [denomination, setDenomination] = useState("");
  const [result, setResult] = useState<IssueOutput | null>(null);
  const [responseEnvelope, setResponseEnvelope] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const formValues: IssueFormValues = { campaignCode, phone, customerName, customerExtraJson, externalRef, denomination };
  const requestPreview = buildRequestBody(formValues);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    setResponseEnvelope(null);

    const built = buildRequestBody(formValues);
    if (!built.ok) {
      setError(built.error);
      return;
    }

    setSubmitting(true);
    try {
      const data = await adminFetch<IssueOutput>("/api/v1/issue", {
        method: "POST",
        body: JSON.stringify(built.body),
      });
      setResult(data);
      setResponseEnvelope({ success: true, data, error: null });
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "UNKNOWN_ERROR";
      const message = err instanceof ApiError ? err.message : "Issue thất bại";
      setError(message);
      setResponseEnvelope({ success: false, data: null, error: { code, message } });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page">
      <h1>Kiểm thử cấp voucher</h1>
      <p className="subtitle">
        Gửi yêu cầu cấp mã qua API /issue cho campaign loại trò chơi, sự kiện hoặc khuyến mãi đã được duyệt hoặc đang chạy.
        Giới hạn lượt phụ thuộc cấu hình campaign và <a href="/portal/game-rules">luật chơi</a> nếu có.
      </p>
      <div className="alert alert-error">Đây là yêu cầu cấp mã thật trên môi trường đang kết nối; voucher có thể được tạo hoặc lấy từ kho và kích hoạt.</div>
      <p className="subtitle">
        <strong>SĐT và tên khách hàng LUÔN bắt buộc</strong> (quyết định 2026-08-01). Các thuộc tính khác (địa chỉ,
        ngày sinh, giới tính...) tuỳ chọn — gửi dưới dạng JSON tự do ở ô &quot;Thông tin thêm&quot; bên dưới, không có
        cấu trúc cố định. Xem gợi ý field campaign này muốn thu thập ở khối &quot;Cấu hình&quot; trang chi tiết
        campaign.
      </p>

      <div style={{ display: "flex", gap: 20, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 420px", maxWidth: 480 }}>
          <form className="card" onSubmit={handleSubmit}>
            <h2>Yêu cầu cấp mã</h2>
            {error && <div className="alert alert-error">{error}</div>}
            <div className="field">
              <label htmlFor="issue-campaign">Chọn campaign</label>
              <CampaignSelect id="issue-campaign" value={campaignCode} onChange={setCampaignCode} campaigns={choices.items} loading={choices.loading} error={choices.error} onRetry={choices.reload} required />
            </div>
            <div className="field">
              <label>SĐT người chơi (bắt buộc)</label>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} required />
            </div>
            <div className="field">
              <label>Tên khách hàng (bắt buộc)</label>
              <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} required />
            </div>
            <div className="field">
              <label>Thông tin thêm (tuỳ chọn — JSON tự do)</label>
              <textarea
                value={customerExtraJson}
                onChange={(e) => setCustomerExtraJson(e.target.value)}
                placeholder='{"date_of_birth":"1995-01-01","gender":"male","address":"..."}'
                rows={3}
                style={{ width: "100%", padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 6, fontFamily: "monospace" }}
              />
              <p className="hint">Để trống nếu không thu thập thêm gì — không có field nào là bắt buộc trong này.</p>
            </div>
            <div className="field">
              <label>External ref (bắt buộc nếu campaign có max_per_customer &gt; 1)</label>
              <input value={externalRef} onChange={(e) => setExternalRef(e.target.value)} placeholder="id lượt chơi / event" />
              <p className="hint">
                Nếu campaign cho phép &gt;1 mã/SĐT: mỗi lượt PHẢI có external_ref riêng, gọi lại đúng external_ref cũ
                sẽ trả về đúng mã cũ (idempotent) thay vì tính là lượt mới.
              </p>
            </div>
            <div className="field">
              <label>Mệnh giá (tuỳ chọn — rút mã từ pool prize-tiers)</label>
              <input
                type="number"
                min={1}
                value={denomination}
                onChange={(e) => setDenomination(e.target.value)}
                placeholder="vd 38000 — để trống nếu campaign chỉ có 1 mệnh giá mặc định"
              />
              <p className="hint">
                Dùng khi campaign đã khai báo nhiều mệnh giá qua &quot;Mệnh giá / đầu mã&quot; ở trang chi tiết
                campaign — rút đúng 1 mã còn trống thuộc mệnh giá này. <strong>Để trống bắt buộc</strong> nếu campaign
                dùng distribution_mode=&apos;weighted_random&apos; (Core tự chọn mệnh giá theo tỷ trọng, tự truyền
                mệnh giá sẽ bị từ chối).
              </p>
            </div>
            <button className="btn" type="submit" disabled={submitting || choices.loading || !!choices.error || (!!campaignCode && !choices.items.some((campaign) => campaign.code === campaignCode))}>
              {submitting ? "Đang gọi..." : "Cấp voucher"}
            </button>
          </form>

          {result && (
            <div className="card" style={{ marginTop: 20 }}>
              <div className="card-header">
                <h2 style={{ margin: 0 }}>
                  <span className="mono">{result.code}</span>{" "}
                  <span className="badge badge-active">{result.status}</span>
                </h2>
              </div>
              {result.alreadyIssued && (
                <div className="alert alert-ok">SĐT này đã nhận mã trước đó — trả về đúng mã cũ (idempotent).</div>
              )}
              {result.remainingMessage && <div className="alert alert-ok">{result.remainingMessage}</div>}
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

        <div style={{ flex: "1 1 420px", display: "flex", flexDirection: "column", gap: 20, minWidth: 320 }}>
          <div className="card">
            <h2>Tham số cần truyền vào</h2>
            <p className="hint">
              Body JSON thật sự sẽ gửi tới <span className="mono">POST /api/v1/issue</span> — tự cập nhật theo form
              bên trái, đúng những field campaign_code/phone/customer_name luôn có mặt, còn lại chỉ xuất hiện khi bạn
              điền. Ngoài body này, request thật còn cần header ký HMAC (client hệ thống) hoặc{" "}
              <span className="mono">Authorization: Bearer &lt;jwt&gt;</span> (gọi từ portal như trang này).
            </p>
            {requestPreview.ok ? (
              <pre className="mono" style={jsonBoxStyle}>{JSON.stringify(requestPreview.body, null, 2)}</pre>
            ) : (
              <div className="alert alert-error">{requestPreview.error}</div>
            )}
          </div>

          <div className="card">
            <h2>JSON trả về</h2>
            {responseEnvelope ? (
              <pre className="mono" style={jsonBoxStyle}>{JSON.stringify(responseEnvelope, null, 2)}</pre>
            ) : (
              <p className="muted">Bấm &quot;Cấp voucher&quot; ở form bên trái để xem nguyên văn response tại đây.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
