"use client";
// Trang báo cáo campaign — chọn 1 campaign bất kỳ từ danh sách rồi xem báo
// cáo quá trình cấp phát + redeem (quyết định 2026-08-01, user yêu cầu "thêm
// report để chọn campaign cần report"). Trước đây báo cáo CHỈ xem được bằng
// cách vào thẳng trang chi tiết 1 campaign (/portal/campaigns/:id) — không có
// nơi nào để chọn nhanh giữa nhiều campaign chỉ để xem báo cáo. Dữ liệu LUÔN
// tính real-time từ DB (campaign-report.ts không cache) nên tự động uptodate
// mỗi lần chọn/refresh, không cần cơ chế polling riêng.
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { CampaignReportView, type CampaignReport } from "@/components/campaign-report-view";
import { useCampaignChoices } from "@/lib/portal-choices";

function ReportsPageInner() {
  const searchParams = useSearchParams();
  const preselectedId = searchParams.get("campaign_id");

  const choices = useCampaignChoices();
  const campaigns = choices.items;
  const loadingList = choices.loading;
  const listError = choices.error;
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(preselectedId ?? "");

  const [report, setReport] = useState<CampaignReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedId) {
      setReport(null);
      setLoadingReport(false);
      setReportError(null);
      return;
    }
    const controller = new AbortController();
    setLoadingReport(true);
    setReportError(null);
    setReport(null);
    adminFetch<{ report: CampaignReport }>(`/api/v1/reports/campaign/${selectedId}`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setReport(data.report); })
      .catch((err) => { if (!controller.signal.aborted) setReportError(err instanceof ApiError ? err.message : "Không tải được báo cáo"); })
      .finally(() => { if (!controller.signal.aborted) setLoadingReport(false); });
    return () => controller.abort();
  }, [selectedId]);

  const filteredCampaigns = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return campaigns;
    return campaigns.filter((c) => c.id === selectedId || c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q));
  }, [campaigns, search, selectedId]);

  const selectedCampaign = campaigns.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="page">
      <h1>Báo cáo campaign</h1>
      <p className="subtitle">Chọn 1 campaign để xem quá trình cấp phát/redeem real-time — dữ liệu tính lại mỗi lần xem, luôn cập nhật.</p>

      <div className="card">
        <div className="field-row">
          <div className="field" style={{ flex: 1 }}>
            <label>Tìm campaign (theo tên hoặc code)</label>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="vd Lucky Spin, SNKHT7VIP..." />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label>Campaign cần xem báo cáo</label>
            <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)} disabled={loadingList || !!listError}>
              <option value="">— Chọn campaign —</option>
              {filteredCampaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name} ({c.status})
                </option>
              ))}
            </select>
          </div>
        </div>
        {listError && <div className="alert alert-error">{listError} <button type="button" className="btn btn-secondary btn-sm" onClick={choices.reload}>Thử lại</button></div>}
        {loadingList && <p className="muted">Đang tải danh sách campaign...</p>}
      </div>

      {selectedCampaign && (
        <div className="spread" style={{ margin: "8px 0 16px" }}>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            <span className="mono">{selectedCampaign.code}</span> — <strong>{selectedCampaign.name}</strong> · loại{" "}
            {selectedCampaign.type} ·{" "}
            <span className={`badge badge-${selectedCampaign.status}`}>{selectedCampaign.status}</span>
          </p>
          <a href={`/portal/campaigns/${selectedCampaign.id}`} className="btn btn-secondary btn-sm">
            Mở trang quản lý campaign
          </a>
        </div>
      )}

      {reportError && <div className="alert alert-error">{reportError}</div>}
      {loadingReport && <p className="muted">Đang tải báo cáo...</p>}
      {!selectedId && !loadingList && <div className="empty-state">Chọn 1 campaign ở trên để xem báo cáo.</div>}
      {report && selectedCampaign && (
        <CampaignReportView report={report} filenamePrefix={`bao-cao-${selectedCampaign.code}`} />
      )}
    </div>
  );
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<div className="page"><p className="muted">Đang tải...</p></div>}>
      <ReportsPageInner />
    </Suspense>
  );
}
