// POST /api/v1/campaigns/:id/prize-tiers — khai báo nhiều mệnh giá giải
// thưởng trong CÙNG 1 campaign (ngoài SPEC gốc, quyết định 2026-07-30, case
// "Lucky Spin"; phổ quát hoá cho MỌI loại campaign 2026-07-31, phase 3). Core
// tự sinh mã ngẫu nhiên theo prefix cho từng mệnh giá, nạp vào vouchers ở
// trạng thái IMPORTED — pool này sau đó được POST /api/v1/issue "rút" ra
// theo mệnh giá (xem issue-voucher.ts).
// JWT admin portal, YÊU CẦU role='admin' — tạo voucher hàng loạt có giá trị
// tiền thật, cùng mức nhạy cảm với allocate/void/eligibility-rule-sets.
//
// `requires_customer_id`: prefix này khi import Excel (batches/import) bắt
// buộc mỗi dòng phải kèm customer_id. `odds_weight`: trọng số quay số —
// CHỈ chấp nhận nếu campaign.distribution_mode='weighted_random', ngược lại
// từ chối rõ ràng (không âm thầm bỏ qua) để tránh hiểu nhầm "đã cấu hình tỷ
// lệ" trong khi thực ra không dùng.
//
// GET /api/v1/campaigns/:id/prize-tiers — liệt kê các mệnh giá đã khai báo
// cho campaign, kèm số lượng THẬT còn lại/đã trúng tính trực tiếp từ
// vouchers (không dùng bộ đếm riêng — xem comment ở schema.ts). Chấp nhận
// HMAC scope `report` lẫn JWT, giống mọi endpoint tra cứu khác.
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { campaignPrizeTiers, campaigns, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { generatePrizeTiers, type PrizeTierRepo } from "@/lib/generate-prize-tiers";

const bodySchema = z.object({
  tiers: z
    .array(
      z.object({
        code_prefix: z
          .string()
          .min(2)
          .max(20)
          .regex(/^[A-Z0-9-]+$/, "code_prefix chỉ gồm chữ hoa/số/gạch ngang"),
        denomination: z.number().int().positive(),
        // 0 = CHỈ khai báo prefix (để import Excel mang mã có sẵn từ ERP
        // qua batches/import — xem PREFIX_NOT_DECLARED ở import-batch.ts),
        // KHÔNG tự sinh mã nào (quyết định 2026-07-31, phase 7 — wizard cần
        // đường "khai báo trước, mang mã sau" cho Mode 1 kiểu SNKHT7VIP).
        quantity: z.number().int().min(0).max(50_000),
        requires_customer_id: z.boolean().optional(),
        odds_weight: z.number().int().positive().optional(),
        // Giá trị bill tối thiểu RIÊNG cho mệnh giá này (quyết định
        // 2026-07-31) — khác nhau theo từng mệnh giá thay vì 1 giá trị
        // chung cho cả campaign.
        min_basket_value: z.number().int().nonnegative().optional(),
      }),
    )
    .min(1),
});

const ERROR_STATUS: Record<string, number> = {
  CAMPAIGN_NOT_FOUND: 404,
  TIERS_REQUIRED: 422,
  DUPLICATE_PREFIX: 422,
  OVERLAPPING_PREFIX: 422,
  CODE_GENERATION_FAILED: 409,
  ODDS_WEIGHT_NOT_ALLOWED: 422,
  ODDS_WEIGHT_REQUIRED: 422,
};

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();

  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  let parsedBody: unknown;
  try {
    parsedBody = await req.json();
  } catch {
    return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
  }

  const parsed = bodySchema.safeParse(parsedBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.message, 422);
  }
  const body = parsed.data;
  const { id } = await params;

  const result = await db.transaction(async (tx) => {
    // Khoá dòng campaign — nhất quán với allocate/route.ts, chống 2 lần gọi
    // đồng thời sinh trùng dữ liệu campaign_prize_tiers cho cùng campaign.
    const [campaignRow] = await tx.select().from(campaigns).where(eq(campaigns.id, id)).for("update");

    if (campaignRow?.distributionMode === "weighted_random" && body.tiers.some((t) => t.odds_weight === undefined)) {
      return {
        ok: false as const,
        error: { code: "ODDS_WEIGHT_REQUIRED" as const, message: "Hãy nhập tỷ trọng cho tất cả nhóm mã của campaign quay số." },
      };
    }

    if (
      campaignRow &&
      campaignRow.distributionMode !== "weighted_random" &&
      body.tiers.some((t) => t.odds_weight !== undefined)
    ) {
      return {
        ok: false as const,
        error: {
          code: "ODDS_WEIGHT_NOT_ALLOWED" as const,
          message: `Campaign đang distribution_mode='${campaignRow.distributionMode}' — odds_weight chỉ dùng được khi ='weighted_random'`,
        },
      };
    }

    const repo: PrizeTierRepo = {
      async getCampaign(campaignId) {
        if (!campaignRow || campaignRow.id !== campaignId) return null;
        return { id: campaignRow.id, code: campaignRow.code, type: campaignRow.type };
      },
      async listExistingCodesWithPrefix(prefix) {
        const rows = await tx
          .select({ code: vouchers.code })
          .from(vouchers)
          .where(sql`${vouchers.code} LIKE ${prefix + "%"}`);
        return new Set(rows.map((r) => r.code));
      },
      async findConflictingPrefix(campaignId, codePrefix) {
        const rows = await tx
          .select({ codePrefix: campaignPrizeTiers.codePrefix })
          .from(campaignPrizeTiers)
          .where(eq(campaignPrizeTiers.campaignId, campaignId));
        return rows.find((row) => row.codePrefix.startsWith(codePrefix) || codePrefix.startsWith(row.codePrefix))?.codePrefix ?? null;
      },
      async insertPrizeTier(input) {
        const [row] = await tx
          .insert(campaignPrizeTiers)
          .values({
            campaignId: input.campaignId,
            codePrefix: input.codePrefix,
            denomination: input.denomination,
            quantityTotal: input.quantityTotal,
            requiresCustomerId: input.requiresCustomerId,
            oddsWeight: input.oddsWeight,
            minBasketValue: input.minBasketValue,
          })
          .returning({ id: campaignPrizeTiers.id });
        return row;
      },
      async insertVouchersBatch(input) {
        if (input.codes.length === 0) return 0;
        const rows = await tx
          .insert(vouchers)
          .values(
            input.codes.map((code) => ({
              code,
              campaignId: input.campaignId,
              denomination: input.denomination,
              status: "IMPORTED" as const,
              // Ưu tiên giá trị RIÊNG của tier — chỉ rơi về giá trị nền của
              // campaign (default_min_basket_value, cấu hình qua PATCH
              // /campaigns/:id, không còn ô nhập ở wizard) nếu tier không
              // tự khai. CHỈ lưu để tra cứu, không thực thi.
              minBasketValue: input.minBasketValue ?? campaignRow?.defaultMinBasketValue ?? undefined,
            })),
          )
          .returning({ id: vouchers.id });
        return rows.length;
      },
    };

    return generatePrizeTiers(repo, {
      campaignId: id,
      tiers: body.tiers.map((t) => ({
        codePrefix: t.code_prefix,
        denomination: t.denomination,
        quantity: t.quantity,
        requiresCustomerId: t.requires_customer_id,
        oddsWeight: t.odds_weight,
        minBasketValue: t.min_basket_value,
      })),
    });
  });

  if (!result.ok) {
    return apiError(result.error.code, result.error.message, ERROR_STATUS[result.error.code] ?? 400);
  }
  return apiSuccess(result.data, 201);
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const { id } = await params;
  const tiers = await db.select().from(campaignPrizeTiers).where(eq(campaignPrizeTiers.campaignId, id));

  const results = [];
  for (const tier of tiers) {
    // Nhóm theo prefix mã (LIKE), KHÔNG theo denomination — 2 tier khác
    // nhau có thể lỡ trùng mệnh giá nhưng không thể trùng prefix (prefix là
    // định danh thật của 1 lô mã đã sinh).
    const rows = await db
      .select({ status: vouchers.status })
      .from(vouchers)
      .where(and(eq(vouchers.campaignId, id), sql`${vouchers.code} LIKE ${tier.codePrefix + "%"}`));
    const statusCounts: Record<string, number> = {};
    for (const r of rows) {
      statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1;
    }
    const remaining = statusCounts["IMPORTED"] ?? 0;
    results.push({
      id: tier.id,
      codePrefix: tier.codePrefix,
      denomination: tier.denomination,
      quantityTotal: tier.quantityTotal,
      requiresCustomerId: tier.requiresCustomerId,
      oddsWeight: tier.oddsWeight,
      minBasketValue: tier.minBasketValue,
      generatedCount: rows.length,
      remaining, // còn trong pool, chưa ai trúng
      claimed: rows.length - remaining, // đã trúng (mọi trạng thái khác IMPORTED)
      redeemedCount: statusCounts["REDEEMED"] ?? 0, // đã trúng VÀ đã dùng tại POS
      statusCounts,
      createdAt: tier.createdAt,
    });
  }

  return apiSuccess({ tiers: results });
}
