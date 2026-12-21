"use client";
// Component hiển thị báo cáo campaign (GET /api/v1/reports/campaign/:id) —
// tách ra dùng chung (quyết định 2026-08-01) cho cả trang chi tiết campaign
// (/portal/campaigns/:id) VÀ trang báo cáo mới (/portal/reports, chọn
// campaign cần xem từ danh sách). Dữ liệu LUÔN tính real-time từ DB mỗi lần
// gọi API (campaign-report.ts không cache) — hiển thị lại là tự động
// "uptodate", không cần cơ chế refresh riêng ngoài việc gọi lại API.
import { exportToCsv } from "@/lib/portal-file-import";
import { VOUCHER_STATUSES, VOUCHER_STATUS_DESCRIPTIONS } from "@/lib/voucher-status-labels";

export interface CampaignReport {
  totalIssued: number;
  statusCounts: Record<string, number>;
  redeemedCount: number;
  redemptionRate: number;
  revenue: number;
  totalApplied: number;
  aov: number;
  byStore: Array<{ storeId: string; redeemedCount: number; revenue: number }>;
  byTier: Array<{ tier: string; redeemedCount: number; revenue: number; aov: number }>;
  byDay: Array<{ date: string; redeemedCount: number; revenue: number }>;
  byIndustry: Array<{ category: string; lineRevenue: number; occurrences: number }>;
}

function fmtVnd(n: number | null | undefined) {
  if (n === null || n === undefined) return "—";
  return Math.round(n).toLocaleString("vi-VN") + "đ";
}

const STATUS_NAMES: Record<string, string> = {
  IMPORTED: "Đã nhập / tạo",
  ALLOCATED: "Đã gắn cho khách",
  DELIVERED: "Đã gửi",
  ACTIVE: "Đã kích hoạt",
  RESERVED: "Đang giữ chỗ",
  REDEEMED: "Đã sử dụng",
  EXPIRED: "Đã hết hạn",
  VOIDED: "Đã thu hồi",
  REINSTATED: "Đã hoàn lại",
};

export function CampaignReportView({ report, filenamePrefix }: { report: CampaignReport; filenamePrefix: string }) {
  return (
    <div className="stack">
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Tổng mã trong campaign</div>
          <div className="kpi-value">{report.totalIssued}</div>
          <div className="kpi-sub">Bao gồm cả mã chưa cấp</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Tỷ lệ sử dụng</div>
          <div className="kpi-value">{(report.redemptionRate * 100).toFixed(1)}%</div>
          <div className="kpi-sub">{report.redeemedCount} lượt sử dụng / {report.totalIssued} mã</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Giá trị đơn có dùng voucher</div>
          <div className="kpi-value">{fmtVnd(report.revenue)}</div>
          <div className="kpi-sub">Trung bình mỗi lượt: {fmtVnd(report.aov)}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Tổng tiền voucher đã áp dụng</div>
          <div className="kpi-value">{fmtVnd(report.totalApplied)}</div>
        </div>
      </div>
      <p className="hint">
        Các chỉ số sử dụng và giá trị đơn tính trên những giao dịch được ghi nhận, bao gồm cả giao dịch đã đảo do đổi trả;
        tỷ lệ lấy số lượt sử dụng chia cho tổng số mã trong campaign.
      </p>

      <div className="card">
        <h2>Voucher đang ở trạng thái nào?</h2>
        <p className="hint">
          Mỗi số là số mã đang ở trạng thái đó tại thời điểm mở báo cáo, không phải số lượt đã từng đi qua trạng thái.
          Các chỉ số sử dụng phía trên tính theo giao dịch được ghi nhận và có thể khác số mã đang ở trạng thái đã sử dụng.
        </p>
        <table>
          <thead>
            <tr>
              <th>Trạng thái</th>
              <th>Số lượng</th>
              <th>Ý nghĩa</th>
            </tr>
          </thead>
          <tbody>
            {VOUCHER_STATUSES.map((s) => (
              <tr key={s}>
                <td>
                  <strong>{STATUS_NAMES[s]}</strong><br />
                  <span className={`badge badge-${s.toLowerCase()}`}>{s}</span>
                </td>
                <td>{report.statusCounts[s] ?? 0}</td>
                <td className="muted">{VOUCHER_STATUS_DESCRIPTIONS[s]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {report.byStore.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h2 style={{ margin: 0 }}>Theo chi nhánh</h2>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() =>
                exportToCsv(
                  report.byStore,
                  [
                    { header: "store_id", value: (s) => s.storeId },
                    { header: "redeemed_count", value: (s) => s.redeemedCount },
                    { header: "revenue", value: (s) => s.revenue },
                  ],
                  `${filenamePrefix}-theo-chi-nhanh.csv`,
                )
              }
            >
              Xuất CSV
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>Chi nhánh</th>
                <th>Số lượt</th>
                <th>Doanh thu</th>
              </tr>
            </thead>
            <tbody>
              {report.byStore.map((s) => (
                <tr key={s.storeId}>
                  <td>{s.storeId}</td>
                  <td>{s.redeemedCount}</td>
                  <td>{fmtVnd(s.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {report.byTier.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h2 style={{ margin: 0 }}>Theo nhóm khách hàng</h2>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() =>
                exportToCsv(
                  report.byTier,
                  [
                    { header: "tier", value: (t) => t.tier },
                    { header: "redeemed_count", value: (t) => t.redeemedCount },
                    { header: "revenue", value: (t) => t.revenue },
                    { header: "aov", value: (t) => t.aov },
                  ],
                  `${filenamePrefix}-theo-nhom-khach-hang.csv`,
                )
              }
            >
              Xuất CSV
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>Tier</th>
                <th>Số lượt</th>
                <th>Doanh thu</th>
                <th>AOV</th>
              </tr>
            </thead>
            <tbody>
              {report.byTier.map((t) => (
                <tr key={t.tier}>
                  <td>{t.tier}</td>
                  <td>{t.redeemedCount}</td>
                  <td>{fmtVnd(t.revenue)}</td>
                  <td>{fmtVnd(t.aov)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {report.byDay.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h2 style={{ margin: 0 }}>Theo ngày (giờ Asia/Ho_Chi_Minh)</h2>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() =>
                exportToCsv(
                  report.byDay,
                  [
                    { header: "date", value: (d) => d.date },
                    { header: "redeemed_count", value: (d) => d.redeemedCount },
                    { header: "revenue", value: (d) => d.revenue },
                  ],
                  `${filenamePrefix}-theo-ngay.csv`,
                )
              }
            >
              Xuất CSV
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>Ngày</th>
                <th>Số lượt</th>
                <th>Doanh thu</th>
              </tr>
            </thead>
            <tbody>
              {report.byDay.map((d) => (
                <tr key={d.date}>
                  <td className="mono">{d.date}</td>
                  <td>{d.redeemedCount}</td>
                  <td>{fmtVnd(d.revenue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {report.byIndustry.length > 0 && (
        <div className="card">
          <div className="card-header">
            <h2 style={{ margin: 0 }}>Theo ngành hàng (mọi dòng giỏ hàng, kể cả phần bị loại trừ)</h2>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() =>
                exportToCsv(
                  report.byIndustry,
                  [
                    { header: "category", value: (i) => i.category },
                    { header: "line_revenue", value: (i) => i.lineRevenue },
                    { header: "occurrences", value: (i) => i.occurrences },
                  ],
                  `${filenamePrefix}-theo-nganh-hang.csv`,
                )
              }
            >
              Xuất CSV
            </button>
          </div>
          <table>
            <thead>
              <tr>
                <th>Ngành hàng</th>
                <th>Doanh thu dòng</th>
                <th>Số lần xuất hiện</th>
              </tr>
            </thead>
            <tbody>
              {report.byIndustry.map((i) => (
                <tr key={i.category}>
                  <td>{i.category}</td>
                  <td>{fmtVnd(i.lineRevenue)}</td>
                  <td>{i.occurrences}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
