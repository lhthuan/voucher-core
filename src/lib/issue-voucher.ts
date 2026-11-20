// Orchestrator thuần cho POST /api/v1/issue (mục 5.4 SPEC): "game/event
// xin cấp voucher cho SĐT. Bắt buộc: signed request, rate limit theo
// client + theo SĐT, kiểm tra quota chiến dịch, velocity limit, blacklist."
//
// Khác allocate (cấp phát chủ động theo segment CRM, cần role admin) và
// batches/import (mã có sẵn từ ERP): /issue là API CÔNG KHAI có kiểm soát,
// đồng bộ 1 lần gọi = 1 mã dùng ngay — Core tự sinh mã, tự kích hoạt thẳng
// lên ACTIVE (actor "system", không qua bước /delivery/dispatch riêng) vì
// game/event platform tự hiển thị/giao mã cho người chơi ngay trong lượt
// chơi, không cần Core gửi ZNS/SMS hộ.
//
// Mở rộng 2026-07-30 (case "Lucky Spin nhiều mệnh giá"): nếu request kèm
// `denomination`, ĐÂY LÀ NHÁNH "RÚT TỪ POOL" — mã không sinh mới mà được
// "rút" ra từ pool đã khai báo sẵn qua POST /campaigns/:id/prize-tiers
// (xem generate-prize-tiers.ts). Nếu KHÔNG truyền `denomination` VÀ campaign
// KHÔNG phải weighted_random, hành vi giữ NGUYÊN như cũ (nhánh "tự sinh mã",
// 1 campaign = 1 mệnh giá) — không phá vỡ các tích hợp game/event đã dùng
// /issue từ trước.
//
// Mở rộng 2026-07-31 (phase 6, Mode 3 "quay số theo tỷ lệ %"): campaign
// `distribution_mode='weighted_random'` — KHÔNG cho truyền `denomination`
// (chặn game tự chọn giải, phá vỡ tỷ lệ đã cấu hình) — Core tự chọn 1 tier
// theo trọng số (xem weighted-tier-selection.ts) rồi rút mã từ pool tier đó,
// y hệt nhánh pool nhưng mệnh giá do Core quyết định thay vì caller.
//
// Mở rộng 2026-07-31 (phase 6, tổng quát hoá giới hạn mã/SĐT): trước đây
// hardcode tối đa 1 mã/SĐT/campaign (dựa vào findExistingVoucher). Giờ dùng
// campaign.maxPerCustomer:
// - maxPerCustomer=1 (mặc định, mọi campaign cũ): hành vi Y HỆT trước đây,
//   không đổi — findExistingVoucher vẫn là nguồn idempotent duy nhất.
// - maxPerCustomer>1: cần `externalRef` làm khoá idempotent THEO TỪNG LƯỢT
//   (`issue:{campaignId}:{phone}:{externalRef}`, ghi vào
//   voucher_events.idempotencyKey) — thiếu externalRef thì KHÔNG dedupe được
//   theo lượt, mỗi lần gọi tính là 1 lượt mới (rủi ro trừ trùng lượt khi
//   mạng lỗi, phải ghi rõ trong docs API cho bên gọi).
//
// Mở rộng 2026-08-01 (bỏ nguyên tắc hash SĐT toàn hệ thống, xem CLAUDE.md):
// nhánh "tự sinh mã" TRƯỚC ĐÂY suy mã tất định từ 12 ký tự đầu của phoneHash
// (`{campaign.code}-{phoneHash.slice(0,12)}`) — KHÔNG thể giữ cách này khi
// input là SĐT thô: đưa thẳng chữ số SĐT vào mã voucher sẽ làm mã (một thứ
// bị in ra/đọc to/lưu trong log POS) lộ SĐT khách còn RỘNG hơn cả việc lưu
// SĐT trong DB. Đổi sang mã NGẪU NHIÊN (giống generate-prize-tiers.ts) +
// kiểm tra trùng qua repo.codeExists() — an toàn vì idempotency KHÔNG phụ
// thuộc vào việc mã có tất định hay không: request lặp lại của CÙNG 1 SĐT
// đã được chặn sớm hơn bởi findExistingVoucher()/findVoucherByAttemptKey()
// phía trên, code-generation chỉ chạy cho SĐT hoàn toàn mới.
import { randomInt } from "node:crypto";
import { validateTransition, type VoucherStatus } from "./voucher-state-machine";
import type { RateLimiter } from "./rate-limiter";
import { pickWeightedTier, type TierState } from "./weighted-tier-selection";
import { checkGameRule, startOfDayVN, type GameRuleConfig } from "./game-rule-check";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // bỏ ký tự dễ nhầm: I/O/0/1 — khớp generate-prize-tiers.ts
const CODE_SUFFIX_LENGTH = 5;
const MAX_CODE_ATTEMPTS = 20;

export interface CampaignInfo {
  id: string;
  code: string;
  type: string;
  status: string;
  quotaTotal: number | null;
  defaultDenomination: number | null;
  defaultValidityDays: number | null;
  distributionMode: string;
  maxPerCustomer: number;
  // Game Rule gắn cho campaign này (quyết định 2026-08-01) — có giá trị =
  // GHI ĐÈ HOÀN TOÀN velocity-limit hardcode + maxPerCustomer, xem
  // game-rule-check.ts. null = hành vi cũ, không đổi gì.
  gameRuleId: string | null;
}

export interface ExistingVoucher {
  code: string;
  denomination: number;
  expiresAt: Date | null;
}

export interface ClaimedPoolVoucher {
  id: string;
  code: string;
  denomination: number;
}

export interface IssueRepo {
  getCampaignByCode(code: string): Promise<CampaignInfo | null>;
  isPhoneBlacklisted(phone: string): Promise<boolean>;
  findExistingVoucher(campaignId: string, phone: string): Promise<ExistingVoucher | null>;
  // Chỉ dùng khi maxPerCustomer>1 VÀ externalRef có mặt — tra theo khoá
  // idempotent riêng của LƯỢT này (không phải "bất kỳ mã nào của SĐT này").
  findVoucherByAttemptKey(key: string): Promise<ExistingVoucher | null>;
  // Chỉ dùng khi maxPerCustomer>1 — đếm SỐ MÃ đã cấp cho SĐT này trong
  // campaign, so với maxPerCustomer để quyết định còn được cấp tiếp không.
  countIssuedForCustomer(campaignId: string, phone: string): Promise<number>;
  countAllocatedForCampaign(campaignId: string): Promise<number>;
  // Game Rule (quyết định 2026-08-01) — chỉ gọi khi campaign.gameRuleId có
  // giá trị. Đếm số lượt tính TRÊN MỌI campaign đang gắn CÙNG game rule này
  // (1 rule dùng chung nhiều campaign) — route layer chịu trách nhiệm JOIN,
  // module thuần không biết campaign nào khác đang gắn rule.
  getGameRule(gameRuleId: string): Promise<GameRuleConfig | null>;
  countGameRulePlaysToday(gameRuleId: string, phone: string, dayStartUtc: Date): Promise<number>;
  countGameRulePlaysTotal(gameRuleId: string, phone: string): Promise<number>;
  // Chống trùng mã ngẫu nhiên (xem CODE_ALPHABET ở trên) — toàn hệ thống,
  // không giới hạn theo campaign vì vouchers.code UNIQUE toàn cục.
  codeExists(code: string): Promise<boolean>;
  insertVoucher(input: {
    code: string;
    campaignId: string;
    denomination: number;
    customerPhone: string;
    customerName: string;
    customerExtra: unknown | null;
    sentAt: Date;
    expiresAt: Date;
  }): Promise<{ id: string; code: string }>;
  // Nhánh rút từ pool theo ĐÚNG mệnh giá caller chỉ định (Lucky Spin gốc).
  // Route handler chịu trách nhiệm khoá dòng (SELECT...FOR UPDATE SKIP
  // LOCKED) để chống 2 request cùng rút trúng 1 mã.
  claimPoolVoucher(campaignId: string, denomination?: number): Promise<ClaimedPoolVoucher | null>;
  // Nhánh weighted_random: Core tự chọn tier (theo prefix, không phải
  // mệnh giá — 2 tier khác nhau có thể lỡ trùng mệnh giá, xem
  // generate-prize-tiers.ts) rồi rút mã từ ĐÚNG pool của tier đó.
  listWeightedTierStates(campaignId: string): Promise<TierState[]>;
  claimPoolVoucherByPrefix(campaignId: string, codePrefix: string): Promise<ClaimedPoolVoucher | null>;
  assignClaimedVoucher(
    voucherId: string,
    input: { campaignId?: string; customerPhone: string; customerName: string; customerExtra: unknown | null; sentAt: Date; expiresAt: Date },
  ): Promise<void>;
  updateVoucherStatus(voucherId: string, status: "ACTIVE"): Promise<void>;
  insertVoucherEvent(input: {
    voucherId: string;
    fromStatus: VoucherStatus;
    toStatus: VoucherStatus;
    actorType: "system";
    actorId: string;
    idempotencyKey: string | null;
    payload: unknown;
  }): Promise<void>;
}

export interface IssueInput {
  campaignCode: string;
  phone: string;
  // BẮT BUỘC (quyết định 2026-08-01 phần 2, theo yêu cầu user "cấp voucher
  // yêu cầu SĐT và tên là bắt buộc") — validate .min(1) ở route layer (zod),
  // interface này không tự enforce non-empty (đó là việc của caller/route).
  customerName: string;
  // Thuộc tính KHÔNG bắt buộc tuỳ ý (địa chỉ, ngày sinh, giới tính...) — JSON
  // tự do, KHÔNG validate theo cấu trúc cố định nào (xem campaigns.customerExtraFields
  // — chỉ là gợi ý tên field, không phải schema bắt buộc).
  customerExtra?: unknown | null;
  externalRef?: string;
  // Có mặt = rút mã từ pool prize-tiers theo đúng mệnh giá này. Vắng mặt =
  // hành vi cũ (tự sinh mã theo default_denomination), TRỪ KHI campaign là
  // weighted_random (khi đó Core tự chọn mệnh giá, xem trên).
  denomination?: number;
}

export interface IssueOutput {
  code: string;
  denomination: number;
  expiresAt: Date;
  status: "ACTIVE";
  alreadyIssued: boolean;
  // Chỉ có giá trị khi campaign gắn Game Rule VÀ rule có cấu hình giới hạn
  // ngày (quyết định 2026-08-01) — số lượt còn lại SAU lượt vừa cấp này.
  remainingPlaysToday?: number | null;
  remainingMessage?: string | null;
}

export type IssueError =
  | { code: "CAMPAIGN_NOT_FOUND"; message: string }
  | { code: "CAMPAIGN_TYPE_MISMATCH"; message: string }
  | { code: "CAMPAIGN_NOT_APPROVED"; message: string }
  | { code: "CONFIG_MISSING"; message: string }
  | { code: "DENOMINATION_NOT_ALLOWED"; message: string }
  | { code: "BLACKLISTED"; message: string }
  | { code: "VELOCITY_LIMIT_EXCEEDED"; message: string }
  | { code: "MAX_PER_CUSTOMER_REACHED"; message: string }
  | { code: "QUOTA_EXCEEDED"; message: string }
  | { code: "TIER_SOLD_OUT"; message: string }
  | { code: "ALL_TIERS_SOLD_OUT"; message: string }
  | { code: "CODE_GENERATION_FAILED"; message: string }
  | { code: "GAME_RULE_NOT_FOUND"; message: string }
  | { code: "GAME_RULE_INACTIVE"; message: string }
  | { code: "INVALID_PHONE_FORMAT"; message: string }
  | { code: "DAILY_LIMIT_EXCEEDED"; message: string }
  | { code: "TOTAL_LIMIT_EXCEEDED"; message: string };

export type IssueResult = { ok: true; data: IssueOutput } | { ok: false; error: IssueError };

// SPEC chỉ nói "velocity limit theo SĐT/ngày", không cho số cụ thể — 3
// mã/SĐT/ngày là số TẠM, cần xác nhận chính sách thật (giống HSD voucher
// thưởng referral).
const VELOCITY_LIMIT_PER_PHONE_PER_DAY = 3;
const VELOCITY_WINDOW_SECONDS = 24 * 60 * 60;

const ACTIVATE_CHAIN: ReadonlyArray<[VoucherStatus, VoucherStatus]> = [
  ["IMPORTED", "ALLOCATED"],
  ["ALLOCATED", "DELIVERED"],
  ["DELIVERED", "ACTIVE"],
];

// Số lần thử tối đa khi 1 tier vừa được chọn thì hết hàng ngay lúc claim
// (race với request khác) — chặn trên bằng số tier để không lặp vô hạn.
const MAX_WEIGHTED_CLAIM_ATTEMPTS = 10;

function attemptKeyOf(campaignId: string, phone: string, externalRef: string): string {
  return `issue:${campaignId}:${phone}:${externalRef}`;
}

function randomCodeSuffix(): string {
  let out = "";
  for (let i = 0; i < CODE_SUFFIX_LENGTH; i++) {
    out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

async function generateUniqueCode(repo: IssueRepo, campaignCode: string): Promise<string | null> {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    const candidate = `${campaignCode}-${randomCodeSuffix()}`;
    if (!(await repo.codeExists(candidate))) return candidate;
  }
  return null;
}

async function activateClaimedPoolVoucher(
  repo: IssueRepo,
  claimed: ClaimedPoolVoucher,
  input: {
    campaignId?: string;
    phone: string;
    customerName: string;
    customerExtra: unknown | null;
    expiresAt: Date;
    campaignCode: string;
    externalRef: string | undefined;
    attemptKey: string | null;
    reason: string;
  },
): Promise<void> {
  await repo.assignClaimedVoucher(claimed.id, {
    campaignId: input.campaignId,
    customerPhone: input.phone,
    customerName: input.customerName,
    customerExtra: input.customerExtra,
    sentAt: new Date(),
    expiresAt: input.expiresAt,
  });

  for (const [i, [from, to]] of ACTIVATE_CHAIN.entries()) {
    if (!validateTransition({ from, to, actorType: "system" }).ok) {
      throw new Error(`Đồ thị state machine không còn cho phép ${from}→${to} (actor system)`);
    }
    await repo.insertVoucherEvent({
      voucherId: claimed.id,
      fromStatus: from,
      toStatus: to,
      actorType: "system",
      actorId: "issue-api",
      idempotencyKey: i === 0 ? input.attemptKey : null,
      payload: { reason: input.reason, campaign_code: input.campaignCode, external_ref: input.externalRef },
    });
  }
  await repo.updateVoucherStatus(claimed.id, "ACTIVE");
}

export async function issueVoucher(
  repo: IssueRepo,
  rateLimiter: RateLimiter,
  input: IssueInput,
  now: Date,
): Promise<IssueResult> {
  const campaign = await repo.getCampaignByCode(input.campaignCode);
  if (!campaign) {
    return { ok: false, error: { code: "CAMPAIGN_NOT_FOUND", message: `Không tìm thấy campaign ${input.campaignCode}` } };
  }

  if (campaign.type !== "game" && campaign.type !== "event" && campaign.type !== "ctkm") {
    return {
      ok: false,
      error: {
        code: "CAMPAIGN_TYPE_MISMATCH",
        message: `Campaign ${campaign.code} không phải loại game/event/ctkm (đang '${campaign.type}')`,
      },
    };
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

  const isWeighted = campaign.distributionMode === "weighted_random";
  if (isWeighted && input.denomination !== undefined) {
    return {
      ok: false,
      error: {
        code: "DENOMINATION_NOT_ALLOWED",
        message: `Campaign ${campaign.code} dùng quay số theo tỷ trọng (weighted_random) — không được tự chỉ định mệnh giá`,
      },
    };
  }

  const usingPool = input.denomination !== undefined || isWeighted;

  const defaultValidityDays = campaign.defaultValidityDays || 1;
  const defaultDenomination = campaign.defaultDenomination || 100000;

  const maxPerCustomer = campaign.maxPerCustomer;
  const hasGameRule = campaign.gameRuleId !== null;
  // Campaign gắn Game Rule LUÔN cần idempotent theo TỪNG LƯỢT (external_ref)
  // giống hệt maxPerCustomer>1 — vì Game Rule mặc nhiên cho phép 1 SĐT nhận
  // NHIỀU mã theo thời gian (giới hạn ngày/tổng), không còn đúng giả định
  // "1 SĐT = tối đa 1 mã" của nhánh maxPerCustomer<=1 cũ.
  const usesAttemptKeyIdempotency = maxPerCustomer > 1 || hasGameRule;
  const attemptKey =
    usesAttemptKeyIdempotency && input.externalRef ? attemptKeyOf(campaign.id, input.phone, input.externalRef) : null;

  // Idempotent: maxPerCustomer=1 VÀ không gắn Game Rule (mặc định, mọi
  // campaign trước phase 6) — 1 SĐT chỉ trúng đúng 1 mã/campaign, hành vi Y
  // HỆT trước đây. Ngược lại — chỉ coi là "lượt đã xử lý" nếu tìm được đúng
  // attemptKey (không tra "bất kỳ mã nào của SĐT này", vì SĐT được phép có
  // NHIỀU mã hợp lệ).
  const existing =
    !usesAttemptKeyIdempotency
      ? await repo.findExistingVoucher(campaign.id, input.phone)
      : attemptKey
        ? await repo.findVoucherByAttemptKey(attemptKey)
        : null;
  if (existing) {
    return {
      ok: true,
      data: {
        code: existing.code,
        denomination: existing.denomination,
        expiresAt: existing.expiresAt ?? now,
        status: "ACTIVE",
        alreadyIssued: true,
      },
    };
  }

  if (await repo.isPhoneBlacklisted(input.phone)) {
    return { ok: false, error: { code: "BLACKLISTED", message: "Số điện thoại nằm trong danh sách chặn" } };
  }

  // Game Rule (quyết định 2026-08-01): GHI ĐÈ HOÀN TOÀN velocity-limit +
  // maxPerCustomer bên dưới cho campaign có gắn rule — chỉ 1 trong 2 nhánh
  // chạy, không cộng dồn.
  let remainingPlaysToday: number | null | undefined;
  let remainingMessage: string | null | undefined;

  if (hasGameRule) {
    const rule = await repo.getGameRule(campaign.gameRuleId!);
    if (!rule) {
      return {
        ok: false,
        error: { code: "GAME_RULE_NOT_FOUND", message: `Không tìm thấy Game Rule đã gắn cho campaign ${campaign.code}` },
      };
    }
    const dayStartUtc = startOfDayVN(now);
    const [playsToday, playsTotal] = await Promise.all([
      repo.countGameRulePlaysToday(rule.id, input.phone, dayStartUtc),
      repo.countGameRulePlaysTotal(rule.id, input.phone),
    ]);
    const ruleCheck = checkGameRule(rule, input.phone, now, playsToday, playsTotal);
    if (!ruleCheck.ok) {
      return { ok: false, error: ruleCheck.error };
    }
    remainingPlaysToday = ruleCheck.remainingToday;
    remainingMessage = ruleCheck.remainingMessage;
  } else {
    const velocity = await rateLimiter.check(
      `issue-velocity:${input.phone}`,
      VELOCITY_LIMIT_PER_PHONE_PER_DAY,
      VELOCITY_WINDOW_SECONDS,
    );
    if (!velocity.allowed) {
      return {
        ok: false,
        error: {
          code: "VELOCITY_LIMIT_EXCEEDED",
          message: `Vượt giới hạn ${VELOCITY_LIMIT_PER_PHONE_PER_DAY} lần cấp/ngày cho số điện thoại này`,
        },
      };
    }

    if (maxPerCustomer > 1) {
      const issuedCount = await repo.countIssuedForCustomer(campaign.id, input.phone);
      if (issuedCount >= maxPerCustomer) {
        return {
          ok: false,
          error: {
            code: "MAX_PER_CUSTOMER_REACHED",
            message: `Số điện thoại này đã đạt giới hạn ${maxPerCustomer} mã/campaign`,
          },
        };
      }
    }
  }

  const expiresAt = new Date(now.getTime() + defaultValidityDays * 24 * 60 * 60 * 1000);

  if (isWeighted) {
    let claimed: ClaimedPoolVoucher | null = null;
    const deadPrefixes = new Set<string>();
    for (let attempt = 0; attempt < MAX_WEIGHTED_CLAIM_ATTEMPTS; attempt++) {
      const tiers = (await repo.listWeightedTierStates(campaign.id)).filter((t) => !deadPrefixes.has(t.codePrefix));
      const picked = pickWeightedTier(tiers, Math.random);
      if (!picked) break;
      claimed = await repo.claimPoolVoucherByPrefix(campaign.id, picked.codePrefix);
      if (claimed) break;
      deadPrefixes.add(picked.codePrefix);
    }
    if (!claimed) {
      return {
        ok: false,
        error: { code: "ALL_TIERS_SOLD_OUT", message: `Campaign ${campaign.code} đã hết mã ở mọi mệnh giá` },
      };
    }

    await activateClaimedPoolVoucher(repo, claimed, {
      phone: input.phone,
      customerName: input.customerName,
      customerExtra: input.customerExtra ?? null,
      expiresAt,
      campaignCode: campaign.code,
      externalRef: input.externalRef,
      attemptKey,
      reason: "game_event_issue_weighted",
    });

    return {
      ok: true,
      data: {
        code: claimed.code,
        denomination: claimed.denomination,
        expiresAt,
        status: "ACTIVE",
        alreadyIssued: false,
        remainingPlaysToday,
        remainingMessage,
      },
    };
  }

  // 1. Ưu tiên rút mã có sẵn từ kho (IMPORTED)
  const claimed = await repo.claimPoolVoucher(campaign.id, input.denomination);
  if (claimed) {
    await activateClaimedPoolVoucher(repo, claimed, {
      campaignId: campaign.id,
      phone: input.phone,
      customerName: input.customerName,
      customerExtra: input.customerExtra ?? null,
      expiresAt,
      campaignCode: campaign.code,
      externalRef: input.externalRef,
      attemptKey,
      reason: "issue_pool_claimed",
    });

    return {
      ok: true,
      data: {
        code: claimed.code,
        denomination: claimed.denomination || defaultDenomination,
        expiresAt,
        status: "ACTIVE",
        alreadyIssued: false,
        remainingPlaysToday,
        remainingMessage,
      },
    };
  }

  // Nếu caller yêu cầu bắt buộc đúng mệnh giá mà kho đã hết
  if (input.denomination !== undefined) {
    return {
      ok: false,
      error: {
        code: "TIER_SOLD_OUT",
        message: `Đã hết mã mệnh giá ${input.denomination} cho campaign ${campaign.code}`,
      },
    };
  }

  // 2. Fallback: Nếu kho pool không có mã, tự sinh mã mới
  const allocatedSoFar = await repo.countAllocatedForCampaign(campaign.id);
  if (campaign.quotaTotal !== null && allocatedSoFar >= campaign.quotaTotal) {
    return { ok: false, error: { code: "QUOTA_EXCEEDED", message: `Campaign ${campaign.code} đã hết quota` } };
  }

  // Mã NGẪU NHIÊN (từ 2026-08-01 — trước đây suy tất định từ phoneHash, xem
  // comment đầu file). Idempotency của maxPerCustomer=1 KHÔNG phụ thuộc vào
  // đây: request lặp lại của SĐT đã có mã đã được chặn sớm ở findExistingVoucher()
  // phía trên rồi, đoạn này chỉ chạy cho SĐT hoàn toàn mới nên mã ngẫu nhiên
  // không ảnh hưởng gì tới tính idempotent.
  const code = await generateUniqueCode(repo, campaign.code);
  if (!code) {
    return {
      ok: false,
      error: {
        code: "CODE_GENERATION_FAILED",
        message: `Không sinh được mã duy nhất cho campaign ${campaign.code} sau ${MAX_CODE_ATTEMPTS} lần thử`,
      },
    };
  }

  const voucher = await repo.insertVoucher({
    code,
    campaignId: campaign.id,
    denomination: defaultDenomination,
    customerPhone: input.phone,
    customerName: input.customerName,
    customerExtra: input.customerExtra ?? null,
    sentAt: now,
    expiresAt,
  });

  for (const [i, [from, to]] of ACTIVATE_CHAIN.entries()) {
    if (!validateTransition({ from, to, actorType: "system" }).ok) {
      throw new Error(`Đồ thị state machine không còn cho phép ${from}→${to} (actor system)`);
    }
    await repo.insertVoucherEvent({
      voucherId: voucher.id,
      fromStatus: from,
      toStatus: to,
      actorType: "system",
      actorId: "issue-api",
      idempotencyKey: i === 0 ? attemptKey : null,
      payload: { reason: "game_event_issue", campaign_code: campaign.code, external_ref: input.externalRef },
    });
  }
  await repo.updateVoucherStatus(voucher.id, "ACTIVE");

  return {
    ok: true,
    data: {
      code: voucher.code,
      denomination: campaign.defaultDenomination!,
      expiresAt,
      status: "ACTIVE",
      alreadyIssued: false,
      remainingPlaysToday,
      remainingMessage,
    },
  };
}
