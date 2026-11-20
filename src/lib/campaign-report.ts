// Tổng hợp báo cáo campaign — ngoài SPEC gốc (mục 5.5 chỉ định nghĩa API,
// chưa có nội dung cụ thể). Module thuần: nhận dữ liệu thô đã fetch (không
// tự query DB) để test được không cần Postgres thật.
import type { VoucherStatus } from "./voucher-state-machine";

export interface VoucherStatusRow {
  status: VoucherStatus;
  tier: string | null;
}

export interface BasketDetailLine {
  category: string;
  lineTotal: number;
  eligible: boolean;
}

export interface RedemptionReportRow {
  storeId: string;
  basketTotal: number;
  appliedAmount: number;
  createdAt: Date;
  tier: string | null;
  basketDetail: BasketDetailLine[] | null;
}

export interface StoreBreakdown {
  storeId: string;
  redeemedCount: number;
  revenue: number;
  appliedAmount: number;
}

export interface TierBreakdown {
  tier: string;
  redeemedCount: number;
  revenue: number;
  aov: number;
}

export interface DayBreakdown {
  date: string; // YYYY-MM-DD theo giờ Asia/Ho_Chi_Minh
  redeemedCount: number;
  revenue: number;
}

export interface IndustryBreakdown {
  category: string;
  lineRevenue: number;
  occurrences: number;
}

export interface CampaignReport {
  totalIssued: number;
  statusCounts: Partial<Record<VoucherStatus, number>>;
  redeemedCount: number;
  redemptionRate: number; // 0..1
  revenue: number; // tổng basket_total của các giao dịch đã redeem
  totalApplied: number; // tổng applied_amount (chi phí voucher)
  aov: number; // revenue / redeemedCount
  byStore: StoreBreakdown[];
  byTier: TierBreakdown[];
  byDay: DayBreakdown[];
  byIndustry: IndustryBreakdown[]; // tính trên TẤT CẢ dòng giỏ hàng (kể cả phần bị loại trừ)
}

function formatDateVN(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function sortDesc<T>(items: T[], key: (item: T) => number): T[] {
  return [...items].sort((a, b) => key(b) - key(a));
}

export function buildCampaignReport(
  vouchers: readonly VoucherStatusRow[],
  redemptions: readonly RedemptionReportRow[],
): CampaignReport {
  const totalIssued = vouchers.length;
  const statusCounts: Partial<Record<VoucherStatus, number>> = {};
  for (const v of vouchers) {
    statusCounts[v.status] = (statusCounts[v.status] ?? 0) + 1;
  }

  const redeemedCount = redemptions.length;
  const redemptionRate = totalIssued > 0 ? redeemedCount / totalIssued : 0;
  const revenue = redemptions.reduce((sum, r) => sum + r.basketTotal, 0);
  const totalApplied = redemptions.reduce((sum, r) => sum + r.appliedAmount, 0);
  const aov = redeemedCount > 0 ? revenue / redeemedCount : 0;

  const storeMap = new Map<string, StoreBreakdown>();
  const tierMap = new Map<string, TierBreakdown>();
  const dayMap = new Map<string, DayBreakdown>();
  const industryMap = new Map<string, IndustryBreakdown>();

  for (const r of redemptions) {
    const store = storeMap.get(r.storeId) ?? {
      storeId: r.storeId,
      redeemedCount: 0,
      revenue: 0,
      appliedAmount: 0,
    };
    store.redeemedCount += 1;
    store.revenue += r.basketTotal;
    store.appliedAmount += r.appliedAmount;
    storeMap.set(r.storeId, store);

    const tierKey = r.tier ?? "unknown";
    const tier = tierMap.get(tierKey) ?? { tier: tierKey, redeemedCount: 0, revenue: 0, aov: 0 };
    tier.redeemedCount += 1;
    tier.revenue += r.basketTotal;
    tierMap.set(tierKey, tier);

    const dayKey = formatDateVN(r.createdAt);
    const day = dayMap.get(dayKey) ?? { date: dayKey, redeemedCount: 0, revenue: 0 };
    day.redeemedCount += 1;
    day.revenue += r.basketTotal;
    dayMap.set(dayKey, day);

    for (const line of r.basketDetail ?? []) {
      const industry = industryMap.get(line.category) ?? {
        category: line.category,
        lineRevenue: 0,
        occurrences: 0,
      };
      industry.lineRevenue += line.lineTotal;
      industry.occurrences += 1;
      industryMap.set(line.category, industry);
    }
  }

  for (const t of tierMap.values()) {
    t.aov = t.redeemedCount > 0 ? t.revenue / t.redeemedCount : 0;
  }

  return {
    totalIssued,
    statusCounts,
    redeemedCount,
    redemptionRate,
    revenue,
    totalApplied,
    aov,
    byStore: sortDesc([...storeMap.values()], (s) => s.revenue),
    byTier: sortDesc([...tierMap.values()], (t) => t.revenue),
    byDay: [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    byIndustry: sortDesc([...industryMap.values()], (i) => i.lineRevenue),
  };
}
