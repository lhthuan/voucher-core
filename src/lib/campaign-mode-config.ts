// Cấu hình theo kiểu phát hành (distribution_mode) của 1 campaign — ngoài
// SPEC gốc, quyết định 2026-07-31 (case "mở rộng phát hành voucher").
// zod discriminated union thay vì bảng key-value: validate được "cả cụm
// cấu hình có nhất quán với mode đã khai không" trong 1 lần, và mọi rule
// mới sau này chỉ cần thêm field/variant ở đây, không cần migration DDL.
import { z } from "zod";

export const modeConfigSchema = z.discriminatedUnion("mode", [
  // Gửi ZNS/SMS trực tiếp cho khách đã định danh, dùng /delivery/dispatch +
  // reconciliation ERP như từ trước tới nay — hành vi mặc định, không có
  // cấu hình riêng nào (chưa cần).
  z.object({ mode: z.literal("direct") }),
  // Cấp lô voucher cho cụm chi nhánh theo AM, POS/app chi nhánh tự "rút" 1
  // mã (xem claim-branch-voucher.ts, phase 5).
  z.object({
    mode: z.literal("branch_pool"),
    // Mặc định false = cho phép rút vô danh cho khách vãng lai (quyết định
    // đã chốt với user 2026-07-31) — bật true nếu quy trình thực tế của
    // campaign này luôn cần xác định khách trước khi giao voucher.
    requireCustomerIdAtClaim: z.boolean().default(false),
  }),
  // Quay số theo tỷ lệ % giữa nhiều mệnh giá (mở rộng case Lucky Spin phần
  // 15) — chưa có field riêng ở đây, tỷ trọng nằm trên từng dòng
  // campaign_prize_tiers.odds_weight (phase 6), không phải cấu hình chung.
  z.object({ mode: z.literal("weighted_random") }),
]);

export type CampaignModeConfig = z.infer<typeof modeConfigSchema>;
export type DistributionMode = CampaignModeConfig["mode"];

export function defaultModeConfig(mode: DistributionMode): CampaignModeConfig {
  switch (mode) {
    case "direct":
      return { mode: "direct" };
    case "branch_pool":
      return { mode: "branch_pool", requireCustomerIdAtClaim: false };
    case "weighted_random":
      return { mode: "weighted_random" };
  }
}
