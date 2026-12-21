// POST /api/v1/batches/import — mục 5.1 SPEC, mức cơ bản: nhận JSON danh
// sách mã, validate, dedup theo code, ghi batch + checksum. Lô lớn chia qua
// QStash CHƯA làm ở Phase 1 (mục 2, mục 7 SPEC) — endpoint này xử lý trong
// 1 request, phù hợp cho lô vừa/nhỏ khi thí điểm.
import { NextRequest } from "next/server";
import { z } from "zod";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { campaignPrizeTiers, campaigns, voucherBatches, voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateWriteRequest } from "@/lib/authenticate-write-request";
import { importBatch, type ImportRepo } from "@/lib/import-batch";
import { normalizePhone } from "@/lib/phone-format";

export const bodySchema = z.object({
  erp_batch_ref: z.string().min(1),
  strict: z.boolean().optional(),
  allow_unclassified: z.boolean().optional(),
  vouchers: z
    .array(
      z.object({
        code: z.string().min(1),
        denomination: z.number().int().positive(),
        campaign_code: z.string().min(1).optional(),
        tier: z.string().min(1).optional(),
        // Các trường dưới đây ngoài SPEC gốc (quyết định 2026-07-14): chỉ
        // được LƯU để tra cứu/báo cáo, KHÔNG được validate/redeem thực thi.
        expires_at: z.string().datetime().optional(),
        sent_at: z.string().datetime().optional(),
        customer_id: z.string().min(1).optional(),
        customer_name: z.string().min(1).optional(),
        customer_phone: z.string().min(1).optional(),
        // Thuộc tính KHÔNG bắt buộc tuỳ ý (địa chỉ, ngày sinh, giới tính...)
        // — JSON tự do, quyết định 2026-08-01 phần 2.
        customer_extra: z.record(z.string(), z.unknown()).optional(),
        // Chương trình giới thiệu (case 2026-07-13): mã KH đã giới thiệu ra
        // voucher này (nếu có) — dùng để cấp thưởng khi voucher được dùng.
        referrer_customer_id: z.string().min(1).optional(),
        min_basket_value: z.number().int().nonnegative().optional(),
        allowed_store_ids: z.array(z.string().min(1)).optional(),
        applicable_industries: z.array(z.string().min(1)).optional(),
      }),
    )
    .min(1),
});

const ERROR_STATUS: Record<string, number> = {
  EMPTY_VOUCHER_LIST: 422,
  CAMPAIGN_NOT_FOUND: 422,
  IMPORT_VALIDATION_FAILED: 422,
  BATCH_ALREADY_EXISTS: 409,
};

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const db = getDb();

  const auth = await authenticateWriteRequest(db, req.headers, rawBody, "import");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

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

  const result = await db.transaction(async (tx) => {
    // Ghi chú (không phải orchestrator): tra campaign_code → campaign_id
    // ngoài importBatch() vì đây là bước validate input, không phải logic
    // idempotent/dedup của import.
    const campaignCodes = [...new Set(body.vouchers.map((v) => v.campaign_code).filter((c): c is string => !!c))];
    const campaignIdByCode = new Map<string, string>();
    if (campaignCodes.length > 0) {
      const rows = await tx
        .select({ id: campaigns.id, code: campaigns.code })
        .from(campaigns)
        .where(inArray(campaigns.code, campaignCodes));
      for (const r of rows) {
        campaignIdByCode.set(r.code, r.id);
      }
      const missing = campaignCodes.filter((c) => !campaignIdByCode.has(c));
      if (missing.length > 0) {
        return {
          ok: false as const,
          error: {
            code: "CAMPAIGN_NOT_FOUND" as const,
            message: `Không tìm thấy campaign với code: ${missing.join(", ")}`,
          },
        };
      }
    }

    const repo: ImportRepo = {
      async findBatchByErpRef(erpBatchRef) {
        const [row] = await tx
          .select()
          .from(voucherBatches)
          .where(eq(voucherBatches.erpBatchRef, erpBatchRef))
          .limit(1);
        if (!row) return null;
        return {
          id: row.id,
          erpBatchRef: row.erpBatchRef,
          checksum: row.checksum,
          totalCount: row.totalCount,
          importedCount: row.importedCount ?? 0,
          reconcileStatus: row.reconcileStatus ?? "pending",
        };
      },
      async listPrizeTiersForCampaign(campaignId) {
        const rows = await tx
          .select({
            codePrefix: campaignPrizeTiers.codePrefix,
            denomination: campaignPrizeTiers.denomination,
            requiresCustomerId: campaignPrizeTiers.requiresCustomerId,
            minBasketValue: campaignPrizeTiers.minBasketValue,
          })
          .from(campaignPrizeTiers)
          .where(eq(campaignPrizeTiers.campaignId, campaignId));
        return rows.map((r) => ({
          codePrefix: r.codePrefix,
          denomination: r.denomination,
          requiresCustomerId: r.requiresCustomerId ?? false,
          minBasketValue: r.minBasketValue,
        }));
      },
      async findExistingCodes(codes) {
        if (codes.length === 0) return new Set();
        const found = new Set<string>();
        for (let i = 0; i < codes.length; i += 5000) {
          const rows = await tx.select({ code: vouchers.code }).from(vouchers).where(inArray(vouchers.code, [...codes.slice(i, i + 5000)]));
          for (const row of rows) found.add(row.code);
        }
        return found;
      },
      async insertBatch(input) {
        const [row] = await tx
          .insert(voucherBatches)
          .values({
            erpBatchRef: input.erpBatchRef,
            checksum: input.checksum,
            totalCount: input.totalCount,
            importedCount: input.importedCount,
          })
          .returning();
        return {
          id: row.id,
          erpBatchRef: row.erpBatchRef,
          checksum: row.checksum,
          totalCount: row.totalCount,
          importedCount: row.importedCount ?? 0,
          reconcileStatus: row.reconcileStatus ?? "pending",
        };
      },
      async insertVouchers(input) {
        if (input.length === 0) return [];
        const inserted: Array<{ id: string; code: string }> = [];
        for (let i = 0; i < input.length; i += 2000) {
          const rows = await tx.insert(vouchers).values(
            input.slice(i, i + 2000).map((v) => ({
              code: v.code,
              denomination: v.denomination,
              batchId: v.batchId,
              campaignId: v.campaignId ?? undefined,
              tier: v.tier ?? undefined,
              status: v.initialStatus,
              expiresAt: v.expiresAt ?? undefined,
              sentAt: v.sentAt ?? undefined,
              customerId: v.customerId ?? undefined,
              customerName: v.customerName ?? undefined,
              customerPhone: v.customerPhone ?? undefined,
              customerExtra: v.customerExtra ?? undefined,
              referrerCustomerId: v.referrerCustomerId ?? undefined,
              minBasketValue: v.minBasketValue ?? undefined,
              allowedStoreIds: v.allowedStoreIds ?? undefined,
              applicableIndustries: v.applicableIndustries ?? undefined,
            })),
          )
          .returning({ id: vouchers.id, code: vouchers.code });
          inserted.push(...rows);
        }
        return inserted;
      },
      async insertVoucherEvent(input) {
        await tx.insert(voucherEvents).values({
          voucherId: input.voucherId,
          fromStatus: input.fromStatus,
          toStatus: input.toStatus,
          actorType: input.actorType,
          actorId: input.actorId,
          payload: input.payload,
        });
      },
    };

    return importBatch(repo, {
      erpBatchRef: body.erp_batch_ref,
      strict: body.strict,
      allowUnclassified: body.allow_unclassified,
      vouchers: body.vouchers.map((v) => ({
        code: v.code,
        denomination: v.denomination,
        campaignId: v.campaign_code ? campaignIdByCode.get(v.campaign_code) : undefined,
        tier: v.tier,
        expiresAt: v.expires_at ? new Date(v.expires_at) : undefined,
        sentAt: v.sent_at ? new Date(v.sent_at) : undefined,
        customerId: v.customer_id,
        customerName: v.customer_name,
        customerPhone: v.customer_phone ? normalizePhone(v.customer_phone) : undefined,
        customerExtra: v.customer_extra,
        referrerCustomerId: v.referrer_customer_id,
        // Giá trị per-row (ERP tự khai) — nếu dòng không tự mang, importBatch()
        // tự rơi về giá trị NỀN của tier khớp prefix (nếu campaign đã khai
        // báo tier đó qua prize-tiers), xem import-batch.ts.
        minBasketValue: v.min_basket_value,
        allowedStoreIds: v.allowed_store_ids,
        applicableIndustries: v.applicable_industries,
      })),
    });
  });

  if (!result.ok) {
    return apiError(result.error.code, result.error.message, ERROR_STATUS[result.error.code] ?? 400);
  }
  return apiSuccess(result.data, result.data.idempotentReplay ? 200 : 201);
}
