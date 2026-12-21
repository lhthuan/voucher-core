"use client";

import type { CampaignChoice } from "@/lib/portal-choices";

const STATUS_LABELS: Record<string, string> = {
  draft: "Bản nháp",
  approved: "Đã duyệt",
  running: "Đang chạy",
  closed: "Đã đóng",
};

export function CampaignSelect({
  id, value, onChange, campaigns, loading, error, onRetry, required = false, emptyLabel = "— Chọn campaign —",
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  campaigns: CampaignChoice[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  required?: boolean;
  emptyLabel?: string;
}) {
  const missing = !!value && !loading && !error && !campaigns.some((campaign) => campaign.code === value);
  return (
    <>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} disabled={loading || !!error} required={required}>
        <option value="">{loading ? "Đang tải campaign..." : emptyLabel}</option>
        {missing && <option value={value} disabled>{value} — không tìm thấy trong danh sách</option>}
        {campaigns.map((campaign) => (
          <option key={campaign.id} value={campaign.code}>
            {campaign.name} — {campaign.code} ({STATUS_LABELS[campaign.status] ?? campaign.status})
          </option>
        ))}
      </select>
      {missing && <p className="hint">Campaign này không còn trong danh sách. Hãy chọn lại trước khi tiếp tục.</p>}
      {error && <p className="hint">Không tải được campaign: {error} <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>Thử lại</button></p>}
      {!loading && !error && campaigns.length === 0 && <p className="hint">Chưa có campaign nào để chọn.</p>}
    </>
  );
}
