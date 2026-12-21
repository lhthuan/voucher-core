"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { FileUploadImport } from "@/components/file-upload-import";
import { CampaignSelect } from "@/components/campaign-select";
import { useCampaignChoices } from "@/lib/portal-choices";
import { exportToCsv, toDatetimeLocalValue, type ParsedRow } from "@/lib/portal-file-import";
import { formatDateTimeVN as fmtDateTime, toDateOnlyValue, endOfDayVNIso } from "@/lib/format-datetime";

interface BatchRow {
  id: string;
  erpBatchRef: string;
  checksum: string;
  totalCount: number;
  importedCount: number | null;
  reconcileStatus: string | null;
  createdAt: string;
}

interface Row {
  code: string;
  denomination: string;
  campaignCode: string;
  tier: string;
  sentAt: string;
  expiresAt: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerExtraJson: string;
}

interface SkippedEntry {
  code: string;
  reason: "DUPLICATE_IN_PAYLOAD" | "CODE_ALREADY_EXISTS" | "PREFIX_NOT_DECLARED" | "MISSING_REQUIRED_CUSTOMER_ID";
}

const SKIP_REASON_LABEL: Record<SkippedEntry["reason"], string> = {
  DUPLICATE_IN_PAYLOAD: "Trùng trong danh sách gửi lên",
  CODE_ALREADY_EXISTS: "Mã đã tồn tại trong hệ thống",
  PREFIX_NOT_DECLARED: "Mã không khớp đầu mã nào đã khai báo cho campaign",
  MISSING_REQUIRED_CUSTOMER_ID: "Thiếu mã KH bắt buộc (đầu mã này yêu cầu gắn khách hàng)",
};
interface ImportResult {
  batchId: string;
  erpBatchRef: string;
  checksum: string;
  totalCount: number;
  importedCount: number;
  skipped: SkippedEntry[];
  idempotentReplay: boolean;
}

function emptyRow(): Row {
  return {
    code: "",
    denomination: "",
    campaignCode: "",
    tier: "",
    sentAt: "",
    expiresAt: "",
    customerId: "",
    customerName: "",
    customerPhone: "",
    customerExtraJson: "",
  };
}

function BatchesImportPageContent({ campaignFromLink }: { campaignFromLink: string }) {
  const choices = useCampaignChoices();
  const [defaultCampaignCode, setDefaultCampaignCode] = useState(campaignFromLink);
  const [erpBatchRef, setErpBatchRef] = useState("");
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [source, setSource] = useState<"manual" | "file">("manual");
  const [uploadKey, setUploadKey] = useState(0);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  function updateRow(i: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  function handleFileRows(parsed: ParsedRow[]) {
    const errors: string[] = [];
    const parsedRows = parsed.map((r, i) => {
      const sentAt = toDatetimeLocalValue(r.sent_at ?? "");
      const expiresAt = toDateOnlyValue(r.expires_at ?? "");
      if (r.sent_at?.trim() && !sentAt) errors.push(`Dòng dữ liệu ${i + 1}: ngày gửi không hợp lệ.`);
      if (r.expires_at?.trim() && !expiresAt) errors.push(`Dòng dữ liệu ${i + 1}: hạn dùng không hợp lệ.`);
      return {
        code: r.code ?? "",
        denomination: r.denomination ?? "",
        campaignCode: r.campaign_code ?? "",
        tier: r.tier ?? "",
        sentAt,
        expiresAt,
        customerId: r.customer_id ?? "",
        customerName: r.customer_name ?? "",
        customerPhone: r.customer_phone ?? "",
        customerExtraJson: r.customer_extra ?? "",
      };
    });
    if (errors.length) {
      setError(`Chưa dùng file. Hãy sửa dữ liệu:\n${errors.join("\n")}`);
      return false;
    }
    setError(null);
    setRows(parsedRows);
    setSource("file");
    return true;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);

    if (choices.loading || choices.error) {
      setError("Hãy tải danh sách campaign trước khi import.");
      return;
    }
    if (defaultCampaignCode && !choices.items.some((campaign) => campaign.code === defaultCampaignCode)) {
      setError("Campaign đã chọn không còn trong danh sách. Vui lòng chọn lại.");
      return;
    }

    const vouchers: Array<Record<string, unknown>> = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.code.trim()) {
        setError(`Dòng dữ liệu ${i + 1}: thiếu mã voucher. Chưa import lô.`);
        return;
      }
      if (!/^[1-9]\d*$/.test(r.denomination.trim()) || !Number.isSafeInteger(Number(r.denomination))) {
        setError(`Dòng dữ liệu ${i + 1}: mệnh giá phải là số nguyên dương, không có dấu phân cách. Chưa import lô.`);
        return;
      }
      const rowCampaignCode = r.campaignCode.trim();
      const defaultCode = defaultCampaignCode.trim();
      if (defaultCode && rowCampaignCode && rowCampaignCode !== defaultCode) {
        setError(`Dòng dữ liệu ${i + 1}: campaign ${rowCampaignCode} khác campaign của lô ${defaultCode}. Chưa import lô.`);
        return;
      }
      let customerExtra: unknown;
      if (r.customerExtraJson.trim()) {
        try {
          customerExtra = JSON.parse(r.customerExtraJson);
        } catch {
          setError(`Dòng ${i + 1}: "Thông tin thêm" không phải JSON hợp lệ`);
          return;
        }
      }
      vouchers.push({
        code: r.code.trim(),
        denomination: Number(r.denomination),
        ...(rowCampaignCode || defaultCode ? { campaign_code: rowCampaignCode || defaultCode } : {}),
        ...(r.tier.trim() ? { tier: r.tier.trim() } : {}),
        ...(r.sentAt ? { sent_at: new Date(r.sentAt).toISOString() } : {}),
        ...(r.expiresAt ? { expires_at: endOfDayVNIso(r.expiresAt) } : {}),
        ...(r.customerId.trim() ? { customer_id: r.customerId.trim() } : {}),
        ...(r.customerName.trim() ? { customer_name: r.customerName.trim() } : {}),
        ...(r.customerPhone.trim() ? { customer_phone: r.customerPhone.trim() } : {}),
        ...(customerExtra !== undefined ? { customer_extra: customerExtra } : {}),
      });
    }

    setSubmitting(true);
    try {
      const data = await adminFetch<ImportResult>("/api/v1/batches/import", {
        method: "POST",
        body: JSON.stringify({ erp_batch_ref: erpBatchRef.trim(), strict: true, allow_unclassified: true, vouchers }),
      });
      setResult(data);
      setRefreshToken((t) => t + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Import thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page">
      <h1>Import lô voucher (ERP)</h1>
      <p className="subtitle">
        Nhập mã có sẵn hoặc bổ sung mã cho campaign. Hệ thống kiểm tra cả file trước khi lưu: nếu có dòng sai, không mã nào được nhập.
      </p>
      {campaignFromLink && <p className="hint"><Link href="/portal/campaigns">← Quay về danh sách campaign</Link></p>}

      <form className="card" onSubmit={handleSubmit}>
        <h2>Thông tin lô</h2>
        {error && <div className="alert alert-error" style={{ whiteSpace: "pre-line" }}>{error}</div>}
        <div className="field" style={{ maxWidth: 480 }}>
          <label htmlFor="batch-campaign">Campaign áp dụng cho lô</label>
          <CampaignSelect id="batch-campaign" value={defaultCampaignCode} onChange={setDefaultCampaignCode} campaigns={choices.items} loading={choices.loading} error={choices.error} onRetry={choices.reload} emptyLabel="— Theo campaign trong file hoặc kho chung —" />
          <p className="hint">Chọn campaign để áp dụng cho các dòng chưa có campaign_code. Nếu file có campaign_code, mã đó phải khớp campaign đã chọn. Để trống nếu muốn dùng campaign riêng trong file hoặc nhập vào kho chung.</p>
        </div>
        <div className="field" style={{ maxWidth: 360 }}>
          <label>Lô mã theo ngày tạo trên ERP</label>
          <input value={erpBatchRef} onChange={(e) => setErpBatchRef(e.target.value)} placeholder="ERP-20261221-01" required />
          <p className="hint">Nhập mã để nhận diện nhóm voucher được tạo cùng ngày trên ERP. Ví dụ: ERP-20261221-01 cho lô tạo ngày 21/12/2026. Nếu một ngày có nhiều lô, dùng số cuối khác nhau: -01, -02... Mã lô đã import không được dùng lại.</p>
        </div>

        <h2 style={{ marginTop: 10 }}>Danh sách mã</h2>
        <p className="hint">Mỗi dòng cần mã voucher và mệnh giá. Nếu campaign đã khai báo đầu mã, mã và mệnh giá phải khớp một nhóm đã lưu.</p>
        <details className="hint" style={{ marginBottom: 12 }}>
          <summary style={{ cursor: "pointer" }}>Ý nghĩa các cột tùy chọn trong file</summary>
          <p><strong>campaign_code:</strong> campaign của mã; có thể bỏ trống nếu đã nhập campaign cho cả lô ở trên. <strong>customer_id:</strong> mã khách nếu voucher đã gắn khách hoặc nhóm yêu cầu.</p>
          <p><strong>sent_at:</strong> chỉ điền khi voucher đã được gửi trước đó; hệ thống sẽ ghi nhận mã ở trạng thái ACTIVE. <strong>expires_at:</strong> hạn dùng riêng nếu Core cần lưu; để trống nếu ERP quản lý hạn dùng.</p>
        </details>
        <FileUploadImport
          key={uploadKey}
          requiredColumns={["code", "denomination"]}
          templateHeaders={["code", "denomination", "campaign_code", "tier", "sent_at", "expires_at", "customer_id", "customer_name", "customer_phone", "customer_extra"]}
          templateSample={[["SNKHT7VIP-0001", "50000", "SNKHT7VIP", "vip", "", "", "", "", "", ""]]}
          templateFilename="mau-import-lo-voucher.csv"
          onUse={handleFileRows}
          onReset={() => { setRows([emptyRow()]); setSource("manual"); setError(null); setResult(null); }}
        />
        {source === "file" ? (
          <div className="alert alert-ok">
            Đã chọn {rows.length.toLocaleString("vi-VN")} dòng từ file. Nếu cần sửa, hãy sửa file và chọn lại.{" "}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setRows([emptyRow()]); setSource("manual"); setUploadKey((key) => key + 1); }}>Chuyển sang nhập thủ công</button>
          </div>
        ) : <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>Hoặc nhập từng mã bên dưới.</p>}
        {source === "manual" && (
        <div className="stack">
          {rows.map((row, i) => (
            <div key={i} className="card" style={{ background: "var(--bg)", marginBottom: 0, padding: 14 }}>
              <div className="row" style={{ alignItems: "flex-end", marginBottom: 10, flexWrap: "wrap" }}>
                <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                  <label>Mã voucher</label>
                  <input value={row.code} onChange={(e) => updateRow(i, { code: e.target.value })} required />
                </div>
                <div className="field" style={{ width: 140, marginBottom: 0 }}>
                  <label>Mệnh giá</label>
                  <input type="number" min={1} value={row.denomination} onChange={(e) => updateRow(i, { denomination: e.target.value })} required />
                </div>
                <div className="field" style={{ minWidth: 240, flex: 1, marginBottom: 0 }}>
                  <label htmlFor={`batch-row-campaign-${i}`}>Campaign của mã này</label>
                  <CampaignSelect id={`batch-row-campaign-${i}`} value={row.campaignCode} onChange={(value) => updateRow(i, { campaignCode: value })} campaigns={choices.items} loading={choices.loading} error={choices.error} onRetry={choices.reload} emptyLabel="— Theo campaign của lô / kho chung —" />
                </div>
                <div className="field" style={{ width: 110, marginBottom: 0 }}>
                  <label>Tier</label>
                  <input value={row.tier} onChange={(e) => updateRow(i, { tier: e.target.value })} />
                </div>
                <div className="field" style={{ width: 200, marginBottom: 0 }}>
                  <label>Gửi lúc (nếu đã gửi)</label>
                  <input type="datetime-local" value={row.sentAt} onChange={(e) => updateRow(i, { sentAt: e.target.value })} />
                </div>
                <div className="field" style={{ width: 160, marginBottom: 0 }}>
                  <label>Hết hạn (tuỳ chọn, đến hết ngày)</label>
                  <input type="date" value={row.expiresAt} onChange={(e) => updateRow(i, { expiresAt: e.target.value })} />
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setRows((rs) => rs.filter((_, idx) => idx !== i))}
                  disabled={rows.length === 1}
                >
                  Xoá
                </button>
              </div>
              <div className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
                <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                  <label>Mã khách hàng (tuỳ chọn)</label>
                  <input value={row.customerId} onChange={(e) => updateRow(i, { customerId: e.target.value })} />
                </div>
                <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                  <label>Tên khách hàng (tuỳ chọn)</label>
                  <input value={row.customerName} onChange={(e) => updateRow(i, { customerName: e.target.value })} />
                </div>
                <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                  <label>SĐT khách (tuỳ chọn)</label>
                  <input value={row.customerPhone} onChange={(e) => updateRow(i, { customerPhone: e.target.value })} />
                </div>
                <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                  <label>Thông tin thêm (tuỳ chọn, JSON)</label>
                  <input
                    value={row.customerExtraJson}
                    onChange={(e) => updateRow(i, { customerExtraJson: e.target.value })}
                    placeholder='{"address":"..."}'
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
        )}
        <div className="row" style={{ marginTop: 14 }}>
          {source === "manual" && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRows((rs) => [...rs, emptyRow()])}>
            + Thêm mã
          </button>}
          <button className="btn" type="submit" disabled={submitting || choices.loading || !!choices.error || (!!defaultCampaignCode && !choices.items.some((campaign) => campaign.code === defaultCampaignCode))}>
            {submitting ? "Đang import..." : "Import lô"}
          </button>
        </div>
      </form>

      {result && (
        <div className="card">
          <h2>Kết quả lần nhập gần nhất: {result.erpBatchRef}</h2>
          {result.idempotentReplay && (
            <div className="alert alert-ok">Lô này đã import trước đó (idempotent) — không tạo trùng.</div>
          )}
          <div className="field-row">
            <div>
              <div className="muted" style={{ fontSize: 12 }}>Tổng số mã gửi lên</div>
              <div>{result.totalCount}</div>
            </div>
            <div>
              <div className="muted" style={{ fontSize: 12 }}>Đã import thành công</div>
              <div>{result.importedCount}</div>
            </div>
          </div>
          {result.skipped.length > 0 && (
            <>
              <h2 style={{ marginTop: 16 }}>Bị bỏ qua ({result.skipped.length})</h2>
              <table>
                <thead>
                  <tr>
                    <th>Mã</th>
                    <th>Lý do</th>
                  </tr>
                </thead>
                <tbody>
                  {result.skipped.map((s, i) => (
                    <tr key={i}>
                      <td className="mono">{s.code}</td>
                      <td className="muted">{SKIP_REASON_LABEL[s.reason] ?? s.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}

      <BatchHistoryList refreshToken={refreshToken} />
    </div>
  );
}

function BatchesImportPageRoute() {
  const campaignFromLink = useSearchParams().get("campaign_code") ?? "";
  return <BatchesImportPageContent key={campaignFromLink} campaignFromLink={campaignFromLink} />;
}

export default function BatchesImportPage() {
  return <Suspense fallback={<div className="page">Đang tải trang nhập mã...</div>}><BatchesImportPageRoute /></Suspense>;
}

const PAGE_SIZE = 20;

function BatchHistoryList({ refreshToken }: { refreshToken: number }) {
  const [rows, setRows] = useState<BatchRow[]>([]);
  const [offset, setOffset] = useState(0);
  const [reconcileStatus, setReconcileStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (reconcileStatus) params.set("reconcile_status", reconcileStatus);
    setLoading(true);
    setError(null);
    adminFetch<{ batches: BatchRow[] }>(`/api/v1/batches?${params.toString()}`)
      .then((data) => setRows(data.batches))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được lịch sử lô"))
      .finally(() => setLoading(false));
  }, [offset, reconcileStatus, refreshToken]);

  return (
    <div className="card">
      <div className="card-header">
        <h2 style={{ margin: 0 }}>Lịch sử lô import</h2>
        <button
          className="btn btn-secondary btn-sm"
          disabled={rows.length === 0}
          onClick={() =>
            exportToCsv(
              rows,
              [
                { header: "erp_batch_ref", value: (r) => r.erpBatchRef },
                { header: "total_count", value: (r) => r.totalCount },
                { header: "imported_count", value: (r) => r.importedCount },
                { header: "reconcile_status", value: (r) => r.reconcileStatus },
                { header: "created_at", value: (r) => r.createdAt },
              ],
              "lich-su-lo-import.csv",
            )
          }
        >
          Xuất CSV
        </button>
      </div>
      <div className="filter-bar">
        <div className="field">
          <label>Trạng thái đối soát</label>
          <select
            value={reconcileStatus}
            onChange={(e) => {
              setOffset(0);
              setReconcileStatus(e.target.value);
            }}
          >
            <option value="">Tất cả</option>
            <option value="pending">pending</option>
            <option value="matched">matched</option>
            <option value="mismatch">mismatch</option>
          </select>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {loading ? (
        <p className="muted">Đang tải...</p>
      ) : rows.length === 0 ? (
        <div className="empty-state">Chưa có lô nào.</div>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Lô mã theo ngày tạo trên ERP</th>
                <th>Tổng mã</th>
                <th>Đã import</th>
                <th>Đối soát</th>
                <th>Tạo lúc</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td className="mono">{b.erpBatchRef}</td>
                  <td>{b.totalCount}</td>
                  <td>{b.importedCount ?? 0}</td>
                  <td>
                    <span className={`badge ${b.reconcileStatus === "matched" ? "badge-active" : b.reconcileStatus === "mismatch" ? "badge-voided" : "badge-draft"}`}>
                      {b.reconcileStatus ?? "pending"}
                    </span>
                  </td>
                  <td className="muted">{fmtDateTime(b.createdAt)}</td>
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
