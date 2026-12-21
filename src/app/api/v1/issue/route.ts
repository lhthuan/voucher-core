// POST /api/v1/issue — mục 5.4 SPEC: API game/event công khai có kiểm
// soát. "Bắt buộc: signed request, rate limit theo client + theo SĐT,
// kiểm tra quota chiến dịch, velocity limit, blacklist." Route handler chỉ
// là lớp glue Drizzle + rate limiter; nghiệp vụ nằm trong issueVoucher (xem
// issue-voucher.ts).
//
// Mở rộng 2026-08-01 (phần 2, theo yêu cầu user "cấp voucher yêu cầu SĐT và
// tên là bắt buộc"): `customer_name` giờ BẮT BUỘC (trước đây route này
// không nhận field tên nào cả). Các thuộc tính KHÔNG bắt buộc (địa chỉ,
// ngày sinh, giới tính...) gộp chung vào `customer_extra` (JSON tự do,
// KHÔNG validate cấu trúc cố định — xem campaigns.customerExtraFields để
// khai báo GỢI Ý tên field, không phải schema bắt buộc). Phạm vi CHỈ áp
// dụng cho endpoint này — POST /api/v1/branches/claim (POS rút mã) CỐ Ý giữ
// nguyên cho phép vô danh (quyết định cũ, khách vãng lai tại quầy).
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq, gte, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { campaignPrizeTiers, campaigns, gameRules, phoneBlacklist, voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateWriteRequest } from "@/lib/authenticate-write-request";
import { issueVoucher, type IssueRepo } from "@/lib/issue-voucher";
import { KvRateLimiter } from "@/lib/rate-limiter";
import { kvStore } from "@/lib/kv-store";
import { normalizePhone } from "@/lib/phone-format";

export const bodySchema = z.object({
  campaign_code: z.string().min(1),
  phone: z.string().min(1),
  customer_name: z.string().min(1),
  customer_extra: z.record(z.string(), z.unknown()).optional(),
  external_ref: z.string().min(1).optional(),
  // Có mặt = rút mã từ pool prize-tiers theo đúng mệnh giá này (case
  // "Lucky Spin nhiều mệnh giá", xem issue-voucher.ts). Vắng mặt = hành vi
  // cũ (tự sinh mã theo default_denomination của campaign).
  denomination: z.number().int().positive().optional(),
});

const ERROR_STATUS: Record<string, number> = {
  CAMPAIGN_NOT_FOUND: 404,
  CAMPAIGN_TYPE_MISMATCH: 422,
  CAMPAIGN_NOT_APPROVED: 409,
  CONFIG_MISSING: 422,
  DENOMINATION_NOT_ALLOWED: 422,
  BLACKLISTED: 403,
  VELOCITY_LIMIT_EXCEEDED: 429,
  MAX_PER_CUSTOMER_REACHED: 409,
  QUOTA_EXCEEDED: 409,
  TIER_SOLD_OUT: 409,
  ALL_TIERS_SOLD_OUT: 409,
  CODE_GENERATION_FAILED: 409,
  GAME_RULE_NOT_FOUND: 404,
  GAME_RULE_INACTIVE: 403,
  INVALID_PHONE_FORMAT: 422,
  DAILY_LIMIT_EXCEEDED: 429,
  TOTAL_LIMIT_EXCEEDED: 409,
};

const rateLimiter = new KvRateLimiter(kvStore);

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const db = getDb();

  const auth = await authenticateWriteRequest(db, req.headers, rawBody, "issue");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  // Rate limit theo client (mục 5.4 SPEC) — dùng chính api_clients.rate_limit_per_min
  // đã có sẵn từ Phase 1 nhưng chưa từng được thực thi ở đâu.
  const clientLimit = await rateLimiter.check(`issue-client:${auth.client.id}`, auth.client.rateLimitPerMin, 60);
  if (!clientLimit.allowed) {
    return apiError(
      "RATE_LIMITED",
      `Vượt giới hạn ${auth.client.rateLimitPerMin} request/phút cho client '${auth.client.name}'`,
      429,
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawBody || "{}");
  } catch {
    return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
  }

  const parsed = bodySchema.safeParse(parsedBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.message, 422);
  }
  const body = parsed.data;
  const phone = normalizePhone(body.phone);

  const result = await db.transaction(async (tx) => {
    const repo: IssueRepo = {
      async getCampaignByCode(code) {
        const [row] = await tx.select().from(campaigns).where(eq(campaigns.code, code)).limit(1);
        if (!row) return null;
        return {
          id: row.id,
          code: row.code,
          type: row.type,
          status: row.status,
          quotaTotal: row.quotaTotal,
          defaultDenomination: row.defaultDenomination,
          defaultValidityDays: row.defaultValidityDays,
          distributionMode: row.distributionMode,
          maxPerCustomer: row.maxPerCustomer ?? 1,
          gameRuleId: row.gameRuleId,
        };
      },
      async getGameRule(gameRuleId) {
        const [row] = await tx.select().from(gameRules).where(eq(gameRules.id, gameRuleId)).limit(1);
        if (!row) return null;
        return {
          id: row.id,
          active: row.active ?? true,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          maxPlaysPerCustomerPerDay: row.maxPlaysPerCustomerPerDay,
          maxPlaysPerCustomerTotal: row.maxPlaysPerCustomerTotal,
          messages: (row.messages as Record<string, string>) ?? {},
        };
      },
      async countGameRulePlaysToday(gameRuleId, phone, dayStartUtc) {
        const [{ count }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(vouchers)
          .innerJoin(campaigns, eq(vouchers.campaignId, campaigns.id))
          .where(
            and(
              eq(campaigns.gameRuleId, gameRuleId),
              eq(vouchers.customerPhone, phone),
              gte(vouchers.createdAt, dayStartUtc),
            ),
          );
        return count;
      },
      async countGameRulePlaysTotal(gameRuleId, phone) {
        const [{ count }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(vouchers)
          .innerJoin(campaigns, eq(vouchers.campaignId, campaigns.id))
          .where(and(eq(campaigns.gameRuleId, gameRuleId), eq(vouchers.customerPhone, phone)));
        return count;
      },
      async isPhoneBlacklisted(phone) {
        const [row] = await tx.select().from(phoneBlacklist).where(eq(phoneBlacklist.phone, phone)).limit(1);
        return !!row;
      },
      async findExistingVoucher(campaignId, phone) {
        const [row] = await tx
          .select({ code: vouchers.code, denomination: vouchers.denomination, expiresAt: vouchers.expiresAt })
          .from(vouchers)
          .where(and(eq(vouchers.campaignId, campaignId), eq(vouchers.customerPhone, phone)))
          .limit(1);
        return row ?? null;
      },
      async findVoucherByAttemptKey(key) {
        const [row] = await tx
          .select({ code: vouchers.code, denomination: vouchers.denomination, expiresAt: vouchers.expiresAt })
          .from(voucherEvents)
          .innerJoin(vouchers, eq(voucherEvents.voucherId, vouchers.id))
          .where(eq(voucherEvents.idempotencyKey, key))
          .limit(1);
        return row ?? null;
      },
      async countIssuedForCustomer(campaignId, phone) {
        const rows = await tx
          .select({ id: vouchers.id })
          .from(vouchers)
          .where(and(eq(vouchers.campaignId, campaignId), eq(vouchers.customerPhone, phone)));
        return rows.length;
      },
      async codeExists(code) {
        const [row] = await tx.select({ id: vouchers.id }).from(vouchers).where(eq(vouchers.code, code)).limit(1);
        return !!row;
      },
      async claimPoolVoucher(campaignId, denomination) {
        // Cho phép rút mã từ kho đã gán cho campaign này HOẶC kho chung chưa gán campaign (campaign_id IS NULL)
        const conditions = [
          or(eq(vouchers.campaignId, campaignId), sql`${vouchers.campaignId} IS NULL`),
          eq(vouchers.status, "IMPORTED"),
          sql`${vouchers.customerPhone} IS NULL`,
          sql`${vouchers.customerId} IS NULL`,
        ];

        if (denomination !== undefined && denomination !== null) {
          conditions.push(eq(vouchers.denomination, denomination));
        }

        const [row] = await tx
          .select({ id: vouchers.id, code: vouchers.code, denomination: vouchers.denomination })
          .from(vouchers)
          .where(and(...conditions))
          .orderBy(vouchers.id)
          .limit(1)
          .for("update", { skipLocked: true });
        return row ?? null;
      },
      async listWeightedTierStates(campaignId) {
        const tierRows = await tx
          .select({
            codePrefix: campaignPrizeTiers.codePrefix,
            denomination: campaignPrizeTiers.denomination,
            oddsWeight: campaignPrizeTiers.oddsWeight,
          })
          .from(campaignPrizeTiers)
          .where(and(eq(campaignPrizeTiers.campaignId, campaignId), sql`${campaignPrizeTiers.oddsWeight} IS NOT NULL`));

        const states = [];
        for (const t of tierRows) {
          const [{ count: remaining }] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(vouchers)
            .where(
              and(
                eq(vouchers.campaignId, campaignId),
                sql`${vouchers.code} LIKE ${t.codePrefix + "%"}`,
                eq(vouchers.status, "IMPORTED"),
                sql`${vouchers.customerPhone} IS NULL`,
                sql`${vouchers.customerId} IS NULL`,
              ),
            );
          states.push({ codePrefix: t.codePrefix, denomination: t.denomination, oddsWeight: t.oddsWeight!, remaining });
        }
        return states;
      },
      async claimPoolVoucherByPrefix(campaignId, codePrefix) {
        const [row] = await tx
          .select({ id: vouchers.id, code: vouchers.code, denomination: vouchers.denomination })
          .from(vouchers)
          .where(
            and(
              or(eq(vouchers.campaignId, campaignId), sql`${vouchers.campaignId} IS NULL`),
              sql`${vouchers.code} LIKE ${codePrefix + "%"}`,
              eq(vouchers.status, "IMPORTED"),
              sql`${vouchers.customerPhone} IS NULL`,
              sql`${vouchers.customerId} IS NULL`,
            ),
          )
          .limit(1)
          .for("update", { skipLocked: true });
        return row ?? null;
      },
      async assignClaimedVoucher(voucherId, input) {
        await tx
          .update(vouchers)
          .set({
            campaignId: input.campaignId ?? undefined,
            customerPhone: input.customerPhone,
            customerName: input.customerName,
            customerExtra: input.customerExtra ?? undefined,
            sentAt: input.sentAt,
            expiresAt: input.expiresAt,
          })
          .where(eq(vouchers.id, voucherId));
      },
      async countAllocatedForCampaign(campaignId) {
        const rows = await tx.select({ id: vouchers.id }).from(vouchers).where(eq(vouchers.campaignId, campaignId));
        return rows.length;
      },
      async insertVoucher(input) {
        const [row] = await tx
          .insert(vouchers)
          .values({
            code: input.code,
            campaignId: input.campaignId,
            denomination: input.denomination,
            customerPhone: input.customerPhone,
            customerName: input.customerName,
            customerExtra: input.customerExtra ?? undefined,
            sentAt: input.sentAt,
            expiresAt: input.expiresAt,
            status: "IMPORTED",
          })
          .returning({ id: vouchers.id, code: vouchers.code });
        return row;
      },
      async updateVoucherStatus(voucherId, status) {
        await tx.update(vouchers).set({ status }).where(eq(vouchers.id, voucherId));
      },
      async insertVoucherEvent(input) {
        await tx.insert(voucherEvents).values({
          voucherId: input.voucherId,
          fromStatus: input.fromStatus,
          toStatus: input.toStatus,
          actorType: input.actorType,
          actorId: input.actorId,
          idempotencyKey: input.idempotencyKey,
          payload: input.payload,
        });
      },
    };

    return issueVoucher(
      repo,
      rateLimiter,
      {
        campaignCode: body.campaign_code,
        phone,
        customerName: body.customer_name,
        customerExtra: body.customer_extra,
        externalRef: body.external_ref,
        denomination: body.denomination,
      },
      new Date(),
    );
  });

  if (!result.ok) {
    return apiError(result.error.code, result.error.message, ERROR_STATUS[result.error.code] ?? 400);
  }
  return apiSuccess(result.data, result.data.alreadyIssued ? 200 : 201);
}
