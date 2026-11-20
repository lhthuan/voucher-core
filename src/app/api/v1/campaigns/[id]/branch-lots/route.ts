// POST /api/v1/campaigns/:id/branch-lots — cấp 1 lô voucher (từ pool
// campaign_prize_tiers) cho 1 cụm chi nhánh (Mode 2, ngoài SPEC gốc, quyết
// định 2026-07-31, phase 5). JWT admin portal, YÊU CẦU role='admin' — cùng
// mức nhạy cảm với prize-tiers/allocate/void (gán voucher giá trị tiền
// thật). Nghiệp vụ nằm trong allocate-branch-lot.ts.
//
// GET /api/v1/campaigns/:id/branch-lots — liệt kê lô đã cấp, kèm số lượng
// còn lại tính trực tiếp từ vouchers (status='IMPORTED' trong lô).
import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { branches, branchVoucherLots, campaigns, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { allocateBranchLot, type AllocateBranchLotRepo } from "@/lib/allocate-branch-lot";

const bodySchema = z
  .object({
    code_prefix: z.string().min(1),
    quantity: z.number().int().positive().max(50_000),
    am_name: z.string().min(1).optional(),
    branch_codes: z.array(z.string().min(1)).optional(),
  })
  .refine((b) => !!b.am_name || (b.branch_codes && b.branch_codes.length > 0), {
    message: "Phải truyền am_name hoặc branch_codes",
  });

const ERROR_STATUS: Record<string, number> = {
  CAMPAIGN_NOT_FOUND: 404,
  CAMPAIGN_MODE_MISMATCH: 422,
  BRANCH_TARGET_REQUIRED: 422,
  NO_BRANCHES_MATCHED: 422,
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
    // Khoá dòng campaign — nhất quán với allocate/prize-tiers route, chống 2
    // lần gọi đồng thời cấp trùng mã từ cùng 1 pool.
    await tx.select().from(campaigns).where(eq(campaigns.id, id)).for("update");

    const repo: AllocateBranchLotRepo = {
      async getCampaign(campaignId) {
        const [row] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
        if (!row) return null;
        return { id: row.id, code: row.code, distributionMode: row.distributionMode };
      },
      async resolveBranchCodesByAmName(amName) {
        const rows = await tx
          .select({ code: branches.code })
          .from(branches)
          .where(and(eq(branches.amName, amName), eq(branches.active, true)));
        return rows.map((r) => r.code);
      },
      async validateBranchCodes(codes) {
        if (codes.length === 0) return [];
        const rows = await tx
          .select({ code: branches.code })
          .from(branches)
          .where(and(inArray(branches.code, codes), eq(branches.active, true)));
        return rows.map((r) => r.code);
      },
      async findAvailablePoolVoucherIds(campaignId, codePrefix, limit) {
        const rows = await tx
          .select({ id: vouchers.id })
          .from(vouchers)
          .where(
            and(
              eq(vouchers.campaignId, campaignId),
              sql`${vouchers.code} LIKE ${codePrefix + "%"}`,
              eq(vouchers.status, "IMPORTED"),
              sql`${vouchers.branchLotId} IS NULL`,
            ),
          )
          .limit(limit)
          .for("update", { skipLocked: true });
        return rows.map((r) => r.id);
      },
      async insertLot(input) {
        const [row] = await tx
          .insert(branchVoucherLots)
          .values({
            campaignId: input.campaignId,
            codePrefix: input.codePrefix,
            branchCodes: input.branchCodes,
            quantity: input.quantity,
            createdBy: input.createdBy,
          })
          .returning({ id: branchVoucherLots.id });
        return row;
      },
      async assignVouchersToLot(voucherIds, lotId) {
        if (voucherIds.length === 0) return;
        await tx.update(vouchers).set({ branchLotId: lotId }).where(inArray(vouchers.id, voucherIds));
      },
    };

    return allocateBranchLot(repo, {
      campaignId: id,
      codePrefix: body.code_prefix,
      quantity: body.quantity,
      amName: body.am_name,
      branchCodes: body.branch_codes,
      actorId: auth.user.email,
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
  const lots = await db.select().from(branchVoucherLots).where(eq(branchVoucherLots.campaignId, id));

  const results = [];
  for (const lot of lots) {
    const rows = await db
      .select({ status: vouchers.status })
      .from(vouchers)
      .where(eq(vouchers.branchLotId, lot.id));
    const remaining = rows.filter((r) => r.status === "IMPORTED").length;
    results.push({
      id: lot.id,
      codePrefix: lot.codePrefix,
      branchCodes: lot.branchCodes,
      quantity: lot.quantity,
      remaining,
      claimed: rows.length - remaining,
      createdBy: lot.createdBy,
      createdAt: lot.createdAt,
    });
  }

  return apiSuccess({ lots: results });
}
