import { describe, expect, it } from "vitest";
import { buildCampaignReport, type RedemptionReportRow, type VoucherStatusRow } from "./campaign-report";

describe("buildCampaignReport", () => {
  it("campaign chưa có redemption nào → mọi chỉ số tài chính = 0, không lỗi chia 0", () => {
    const vouchers: VoucherStatusRow[] = [
      { status: "ACTIVE", tier: "vip" },
      { status: "ACTIVE", tier: "vip" },
    ];
    const report = buildCampaignReport(vouchers, []);
    expect(report.totalIssued).toBe(2);
    expect(report.redeemedCount).toBe(0);
    expect(report.redemptionRate).toBe(0);
    expect(report.revenue).toBe(0);
    expect(report.aov).toBe(0);
    expect(report.byStore).toHaveLength(0);
  });

  it("tính đúng redemption rate và status counts", () => {
    const vouchers: VoucherStatusRow[] = [
      { status: "REDEEMED", tier: "vip" },
      { status: "ACTIVE", tier: "vip" },
      { status: "EXPIRED", tier: "vvip" },
      { status: "REDEEMED", tier: "vvip" },
    ];
    const redemptions: RedemptionReportRow[] = [
      { storeId: "CT01", basketTotal: 100_000, appliedAmount: 50_000, createdAt: new Date(), tier: "vip", basketDetail: null },
      { storeId: "CT02", basketTotal: 200_000, appliedAmount: 50_000, createdAt: new Date(), tier: "vvip", basketDetail: null },
    ];
    const report = buildCampaignReport(vouchers, redemptions);
    expect(report.totalIssued).toBe(4);
    expect(report.redeemedCount).toBe(2);
    expect(report.redemptionRate).toBe(0.5);
    expect(report.statusCounts).toEqual({ REDEEMED: 2, ACTIVE: 1, EXPIRED: 1 });
    expect(report.revenue).toBe(300_000);
    expect(report.totalApplied).toBe(100_000);
    expect(report.aov).toBe(150_000);
  });

  it("phân bố theo chi nhánh (byStore), sắp xếp giảm dần theo revenue", () => {
    const vouchers: VoucherStatusRow[] = [];
    const redemptions: RedemptionReportRow[] = [
      { storeId: "CT01", basketTotal: 100_000, appliedAmount: 30_000, createdAt: new Date(), tier: null, basketDetail: null },
      { storeId: "CT02", basketTotal: 500_000, appliedAmount: 50_000, createdAt: new Date(), tier: null, basketDetail: null },
      { storeId: "CT01", basketTotal: 200_000, appliedAmount: 30_000, createdAt: new Date(), tier: null, basketDetail: null },
    ];
    const report = buildCampaignReport(vouchers, redemptions);
    expect(report.byStore).toEqual([
      { storeId: "CT02", redeemedCount: 1, revenue: 500_000, appliedAmount: 50_000 },
      { storeId: "CT01", redeemedCount: 2, revenue: 300_000, appliedAmount: 60_000 },
    ]);
  });

  it("phân bố theo nhóm KH (byTier) kèm AOV riêng từng nhóm", () => {
    const vouchers: VoucherStatusRow[] = [];
    const redemptions: RedemptionReportRow[] = [
      { storeId: "CT01", basketTotal: 100_000, appliedAmount: 30_000, createdAt: new Date(), tier: "vip", basketDetail: null },
      { storeId: "CT01", basketTotal: 300_000, appliedAmount: 30_000, createdAt: new Date(), tier: "vip", basketDetail: null },
      { storeId: "CT01", basketTotal: 1_000_000, appliedAmount: 50_000, createdAt: new Date(), tier: "vvip", basketDetail: null },
    ];
    const report = buildCampaignReport(vouchers, redemptions);
    const vip = report.byTier.find((t) => t.tier === "vip")!;
    const vvip = report.byTier.find((t) => t.tier === "vvip")!;
    expect(vip).toEqual({ tier: "vip", redeemedCount: 2, revenue: 400_000, aov: 200_000 });
    expect(vvip).toEqual({ tier: "vvip", redeemedCount: 1, revenue: 1_000_000, aov: 1_000_000 });
  });

  it("voucher không có tier → gom vào nhóm 'unknown'", () => {
    const redemptions: RedemptionReportRow[] = [
      { storeId: "CT01", basketTotal: 100_000, appliedAmount: 30_000, createdAt: new Date(), tier: null, basketDetail: null },
    ];
    const report = buildCampaignReport([], redemptions);
    expect(report.byTier).toEqual([{ tier: "unknown", redeemedCount: 1, revenue: 100_000, aov: 100_000 }]);
  });

  it("phân bố theo ngày (byDay) theo giờ Asia/Ho_Chi_Minh, sắp xếp tăng dần", () => {
    const redemptions: RedemptionReportRow[] = [
      // 2026-07-14T18:00:00Z = 2026-07-15 01:00 giờ VN (UTC+7) → khác ngày với dòng dưới
      { storeId: "CT01", basketTotal: 100_000, appliedAmount: 10_000, createdAt: new Date("2026-07-14T18:00:00Z"), tier: null, basketDetail: null },
      { storeId: "CT01", basketTotal: 50_000, appliedAmount: 10_000, createdAt: new Date("2026-07-14T01:00:00Z"), tier: null, basketDetail: null },
    ];
    const report = buildCampaignReport([], redemptions);
    expect(report.byDay).toEqual([
      { date: "2026-07-14", redeemedCount: 1, revenue: 50_000 },
      { date: "2026-07-15", redeemedCount: 1, revenue: 100_000 },
    ]);
  });

  it("phân bố theo ngành hàng (byIndustry) tính trên mọi dòng giỏ hàng, kể cả phần bị loại trừ", () => {
    const redemptions: RedemptionReportRow[] = [
      {
        storeId: "CT01",
        basketTotal: 150_000,
        appliedAmount: 40_000,
        createdAt: new Date(),
        tier: null,
        basketDetail: [
          { category: "THUOC", lineTotal: 100_000, eligible: false },
          { category: "MY_PHAM", lineTotal: 50_000, eligible: true },
        ],
      },
      {
        storeId: "CT01",
        basketTotal: 80_000,
        appliedAmount: 40_000,
        createdAt: new Date(),
        tier: null,
        basketDetail: [{ category: "MY_PHAM", lineTotal: 80_000, eligible: true }],
      },
    ];
    const report = buildCampaignReport([], redemptions);
    expect(report.byIndustry).toEqual([
      { category: "MY_PHAM", lineRevenue: 130_000, occurrences: 2 },
      { category: "THUOC", lineRevenue: 100_000, occurrences: 1 },
    ]);
  });
});
