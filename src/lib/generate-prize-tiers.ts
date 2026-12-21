// Orchestrator thuần cho POST /api/v1/campaigns/:id/prize-tiers (ngoài SPEC
// gốc — quyết định 2026-07-30, case "Lucky Spin nhiều mệnh giá"): khai báo
// N loại giải thưởng {prefix mã, mệnh giá, số lượng} trong CÙNG 1 campaign,
// Core tự sinh mã ngẫu nhiên theo prefix cho từng loại, insert vào vouchers
// ở trạng thái IMPORTED (chưa gán cho khách nào — pool chờ /issue "rút" ra).
//
// Khác allocate-campaign.ts (mã suy tất định từ customerId) và
// issue-voucher.ts nhánh cũ (mã suy tất định từ phoneHash): ở đây mã PHẢI
// ngẫu nhiên vì được sinh trước, chưa biết ai sẽ nhận — nên cần kiểm tra
// trùng lặp thật (đối chiếu DB) trước khi insert.
//
// Mở rộng 2026-07-31 (phase 3, case "mở rộng phát hành voucher"): TRƯỚC ĐÂY
// chỉ campaign loại game/event mới khai báo được prize tiers — giờ phổ quát
// hoá cho MỌI loại campaign, vì đây là bước "khai báo mệnh giá/đầu mã" dùng
// chung cho cả 3 kiểu phát hành (direct/branch_pool/weighted_random), không
// riêng gì minigame. `requiresCustomerId` (bắt buộc gắn customer_id khi
// import Excel, xem import-batch.ts) và `oddsWeight` (chỉ có ý nghĩa với
// distribution_mode='weighted_random', xem weighted-tier-selection.ts) đi
// kèm — validate ở route layer (không phải ở đây) vì cần biết
// distribution_mode của campaign.
import { randomInt } from "node:crypto";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // bỏ ký tự dễ nhầm: I/O/0/1
const SUFFIX_LENGTH = 5;
const MAX_ATTEMPTS_PER_CODE = 20;

export interface PrizeTierRepo {
  getCampaign(campaignId: string): Promise<{ id: string; code: string; type: string } | null>;
  // Trả về tập mã đã tồn tại (toàn hệ thống) có tiền tố trùng — dùng để
  // tránh sinh trùng mã, không giới hạn theo campaign vì vouchers.code là
  // UNIQUE toàn cục.
  listExistingCodesWithPrefix(prefix: string): Promise<Set<string>>;
  // Tìm đầu mã trùng hoặc chồng lấn trong campaign, để mỗi mã chỉ thuộc
  // một nhóm. Việc chống trùng mã toàn hệ thống là kiểm tra riêng bên trên.
  findConflictingPrefix(campaignId: string, codePrefix: string): Promise<string | null>;
  insertPrizeTier(input: {
    campaignId: string;
    codePrefix: string;
    denomination: number;
    quantityTotal: number;
    requiresCustomerId: boolean;
    oddsWeight: number | null;
    minBasketValue: number | null;
  }): Promise<{ id: string }>;
  insertVouchersBatch(input: {
    campaignId: string;
    denomination: number;
    codes: string[];
    minBasketValue: number | null;
  }): Promise<number>;
}

export interface PrizeTierInput {
  codePrefix: string;
  denomination: number;
  quantity: number;
  requiresCustomerId?: boolean;
  oddsWeight?: number | null;
  // Giá trị bill tối thiểu RIÊNG cho mệnh giá này (quyết định 2026-07-31,
  // phản hồi user: min_basket_value nên khai theo TỪNG mệnh giá, không phải
  // 1 giá trị chung cho cả campaign) — chỉ LƯU để tra cứu/báo cáo, KHÔNG
  // thực thi ở validate/redeem (giữ nguyên quyết định cũ).
  minBasketValue?: number | null;
}

export interface GeneratePrizeTiersInput {
  campaignId: string;
  tiers: PrizeTierInput[];
}

export interface PrizeTierOutcome {
  codePrefix: string;
  denomination: number;
  requested: number;
  generated: number;
}

export type GeneratePrizeTiersError =
  | { code: "CAMPAIGN_NOT_FOUND"; message: string }
  | { code: "TIERS_REQUIRED"; message: string }
  | { code: "DUPLICATE_PREFIX"; message: string }
  | { code: "OVERLAPPING_PREFIX"; message: string }
  | { code: "CODE_GENERATION_FAILED"; message: string };

export type GeneratePrizeTiersResult =
  | { ok: true; data: { outcomes: PrizeTierOutcome[] } }
  | { ok: false; error: GeneratePrizeTiersError };

function randomSuffix(): string {
  let out = "";
  for (let i = 0; i < SUFFIX_LENGTH; i++) {
    out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

export async function generatePrizeTiers(
  repo: PrizeTierRepo,
  input: GeneratePrizeTiersInput,
): Promise<GeneratePrizeTiersResult> {
  if (input.tiers.length === 0) {
    return { ok: false, error: { code: "TIERS_REQUIRED", message: "Phải khai báo ít nhất 1 mệnh giá" } };
  }

  const prefixesSeen = new Set<string>();
  for (const tier of input.tiers) {
    if (prefixesSeen.has(tier.codePrefix)) {
      return {
        ok: false,
        error: { code: "DUPLICATE_PREFIX", message: `Prefix '${tier.codePrefix}' bị khai báo trùng trong cùng 1 lần gọi` },
      };
    }
    const overlap = [...prefixesSeen].find((prefix) => prefix.startsWith(tier.codePrefix) || tier.codePrefix.startsWith(prefix));
    if (overlap) {
      return { ok: false, error: { code: "OVERLAPPING_PREFIX", message: `Đầu mã '${tier.codePrefix}' chồng lấn với '${overlap}'. Hãy chọn các đầu mã phân biệt.` } };
    }
    prefixesSeen.add(tier.codePrefix);
  }

  const campaign = await repo.getCampaign(input.campaignId);
  if (!campaign) {
    return { ok: false, error: { code: "CAMPAIGN_NOT_FOUND", message: `Không tìm thấy campaign ${input.campaignId}` } };
  }

  // Kiểm tra và chuẩn bị toàn bộ trước khi ghi: lỗi ở dòng sau không được
  // để lại các dòng trước dù transaction nhận kết quả lỗi thay vì exception.
  const prepared: Array<{ tier: PrizeTierInput; codes: string[] }> = [];
  for (const tier of input.tiers) {
    const conflict = await repo.findConflictingPrefix(campaign.id, tier.codePrefix);
    if (conflict) {
      return {
        ok: false,
        error: conflict === tier.codePrefix
          ? { code: "DUPLICATE_PREFIX", message: `Đầu mã '${tier.codePrefix}' đã được khai báo trước đó cho campaign này` }
          : { code: "OVERLAPPING_PREFIX", message: `Đầu mã '${tier.codePrefix}' chồng lấn với '${conflict}' đã khai báo. Hãy chọn đầu mã khác.` },
      };
    }

    const existing = await repo.listExistingCodesWithPrefix(tier.codePrefix);
    const newCodes = new Set<string>();

    for (let i = 0; i < tier.quantity; i++) {
      let code: string | null = null;
      for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_CODE; attempt++) {
        const candidate = `${tier.codePrefix}${randomSuffix()}`;
        if (!existing.has(candidate) && !newCodes.has(candidate)) {
          code = candidate;
          break;
        }
      }
      if (!code) {
        return {
          ok: false,
          error: {
            code: "CODE_GENERATION_FAILED",
            message: `Không sinh được mã duy nhất cho prefix '${tier.codePrefix}' sau ${MAX_ATTEMPTS_PER_CODE} lần thử (đã sinh ${newCodes.size}/${tier.quantity}) — không gian mã quá hẹp so với số lượng yêu cầu`,
          },
        };
      }
      newCodes.add(code);
    }

    prepared.push({ tier, codes: [...newCodes] });
  }

  const outcomes: PrizeTierOutcome[] = [];
  for (const { tier, codes } of prepared) {
    await repo.insertPrizeTier({
      campaignId: campaign.id,
      codePrefix: tier.codePrefix,
      denomination: tier.denomination,
      quantityTotal: tier.quantity,
      requiresCustomerId: tier.requiresCustomerId ?? false,
      oddsWeight: tier.oddsWeight ?? null,
      minBasketValue: tier.minBasketValue ?? null,
    });
    const generated = await repo.insertVouchersBatch({
      campaignId: campaign.id,
      denomination: tier.denomination,
      codes,
      minBasketValue: tier.minBasketValue ?? null,
    });

    outcomes.push({ codePrefix: tier.codePrefix, denomination: tier.denomination, requested: tier.quantity, generated });
  }

  return { ok: true, data: { outcomes } };
}
