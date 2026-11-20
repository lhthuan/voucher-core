// Orchestrator thuần cho POST /api/v1/campaigns/:id/allocate (mục 5.2
// SPEC: "gán voucher cho danh sách khách (segment từ CRM: hạng thẻ, RFM).
// Kiểm tra quota + max_per_customer"). Trước case này SPEC chỉ định nghĩa
// tên endpoint, chưa có nội dung. Nguồn segment: user tự upload qua
// POST /api/v1/customer-segments/import (quyết định 2026-07-15, mục 8 SPEC
// — Core KHÔNG gọi CRM realtime).
//
// Khác voucher import từ ERP (mã đã có sẵn, Core chỉ ghi nhận): ở đây Core
// TỰ SINH mã cho từng khách khớp segment, bắt đầu ở IMPORTED rồi tiến ngay
// lên ALLOCATED (mục 3 SPEC: actor "Admin / rule engine") — CHƯA dispatch
// (gửi ZNS/SMS + set sent_at/expires_at vẫn là bước riêng qua
// /delivery/dispatch, giống mọi voucher khác).
import { validateTransition } from "./voucher-state-machine";

export interface CampaignInfo {
  id: string;
  code: string;
  status: string;
  quotaTotal: number | null;
  maxPerCustomer: number;
  defaultDenomination: number | null;
}

export interface SegmentCustomer {
  customerId: string;
  customerPhone: string;
  customerName: string | null;
  tier: string | null;
}

export interface AllocateRepo {
  getCampaign(campaignId: string): Promise<CampaignInfo | null>;
  findMatchingCustomers(filter: SegmentFilter): Promise<SegmentCustomer[]>;
  countAllocatedForCampaign(campaignId: string): Promise<number>;
  countAllocatedForCustomer(campaignId: string, customerId: string): Promise<number>;
  // Phải insert với status ban đầu = IMPORTED — caller (allocateCampaign)
  // sẽ tự ghi event + updateVoucherStatus lên ALLOCATED ngay sau đó.
  insertVoucher(input: {
    code: string;
    campaignId: string;
    denomination: number;
    customerId: string;
    customerName: string | null;
    customerPhone: string;
    tier: string | null;
  }): Promise<{ id: string; code: string }>;
  updateVoucherStatus(voucherId: string, status: "ALLOCATED"): Promise<void>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: "IMPORTED";
    toStatus: "ALLOCATED";
    actorType: "admin";
    actorId: string;
    payload: unknown;
  }): Promise<void>;
}

export interface SegmentFilter {
  tier?: string[];
  rfmSegment?: string[];
}

export interface AllocateInput {
  campaignId: string;
  segmentFilter: SegmentFilter;
  actorId: string;
}

export type AllocateOutcome =
  | { customerId: string; ok: true; code: string }
  | { customerId: string; ok: false; error: { code: string; message: string } };

export type AllocateError =
  | { code: "CAMPAIGN_NOT_FOUND"; message: string }
  | { code: "CAMPAIGN_NOT_APPROVED"; message: string }
  | { code: "DEFAULT_DENOMINATION_NOT_CONFIGURED"; message: string }
  | { code: "SEGMENT_FILTER_REQUIRED"; message: string };

export type AllocateResult =
  | { ok: true; data: { outcomes: AllocateOutcome[]; allocatedCount: number } }
  | { ok: false; error: AllocateError };

function isFilterEmpty(filter: SegmentFilter): boolean {
  return (!filter.tier || filter.tier.length === 0) && (!filter.rfmSegment || filter.rfmSegment.length === 0);
}

export async function allocateCampaign(repo: AllocateRepo, input: AllocateInput): Promise<AllocateResult> {
  if (isFilterEmpty(input.segmentFilter)) {
    return {
      ok: false,
      error: {
        code: "SEGMENT_FILTER_REQUIRED",
        message: "Phải chỉ định ít nhất 1 tiêu chí segment (tier hoặc rfm_segment) — không cấp phát cho toàn bộ khách hàng",
      },
    };
  }

  const campaign = await repo.getCampaign(input.campaignId);
  if (!campaign) {
    return { ok: false, error: { code: "CAMPAIGN_NOT_FOUND", message: `Không tìm thấy campaign ${input.campaignId}` } };
  }

  if (campaign.status !== "approved" && campaign.status !== "running") {
    return {
      ok: false,
      error: {
        code: "CAMPAIGN_NOT_APPROVED",
        message: `Campaign phải ở trạng thái approved/running mới cấp phát được (đang ${campaign.status})`,
      },
    };
  }

  if (!campaign.defaultDenomination) {
    return {
      ok: false,
      error: {
        code: "DEFAULT_DENOMINATION_NOT_CONFIGURED",
        message: "Campaign chưa cấu hình default_denomination (xem PATCH /api/v1/campaigns/:id)",
      },
    };
  }

  const customers = await repo.findMatchingCustomers(input.segmentFilter);
  let allocatedSoFar = await repo.countAllocatedForCampaign(campaign.id);
  const outcomes: AllocateOutcome[] = [];

  for (const customer of customers) {
    if (campaign.quotaTotal !== null && allocatedSoFar >= campaign.quotaTotal) {
      outcomes.push({
        customerId: customer.customerId,
        ok: false,
        error: { code: "QUOTA_EXCEEDED", message: `Campaign ${campaign.code} đã hết quota (${campaign.quotaTotal})` },
      });
      continue;
    }

    const existingCount = await repo.countAllocatedForCustomer(campaign.id, customer.customerId);
    if (existingCount >= campaign.maxPerCustomer) {
      outcomes.push({
        customerId: customer.customerId,
        ok: false,
        error: {
          code: "MAX_PER_CUSTOMER_REACHED",
          message: `Khách ${customer.customerId} đã đạt giới hạn ${campaign.maxPerCustomer} voucher/chiến dịch`,
        },
      });
      continue;
    }

    const code = existingCount === 0 ? `${campaign.code}-${customer.customerId}` : `${campaign.code}-${customer.customerId}-${existingCount + 1}`;

    const transitionCheck = validateTransition({ from: "IMPORTED", to: "ALLOCATED", actorType: "admin" });
    if (!transitionCheck.ok) {
      throw new Error("Đồ thị state machine không còn cho phép IMPORTED→ALLOCATED (actor admin)");
    }

    const voucher = await repo.insertVoucher({
      code,
      campaignId: campaign.id,
      denomination: campaign.defaultDenomination,
      customerId: customer.customerId,
      customerName: customer.customerName,
      customerPhone: customer.customerPhone,
      tier: customer.tier,
    });

    await repo.insertVoucherEvent({
      voucherId: voucher.id,
      fromStatus: "IMPORTED",
      toStatus: "ALLOCATED",
      actorType: "admin",
      actorId: input.actorId,
      payload: { reason: "campaign_allocate", segment_filter: input.segmentFilter },
    });
    await repo.updateVoucherStatus(voucher.id, "ALLOCATED");

    allocatedSoFar++;
    outcomes.push({ customerId: customer.customerId, ok: true, code });
  }

  return { ok: true, data: { outcomes, allocatedCount: outcomes.filter((o) => o.ok).length } };
}
