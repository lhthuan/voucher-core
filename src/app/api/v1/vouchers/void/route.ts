// POST /api/v1/vouchers/void — mục 3 SPEC: thu hồi thủ công, bất kỳ trạng
// thái nào → VOIDED, qua phê duyệt maker-checker. Nghiệp vụ nằm trong
// voidVouchers (xem void-vouchers.ts).
//
// Xác thực bằng JWT admin portal (mục 2 SPEC "JWT + RBAC cho admin
// portal", quyết định 2026-07-14) — KHÔNG còn dùng HMAC/scope `import` tạm
// bợ như trước. Người yêu cầu (maker) = user đang đăng nhập (từ JWT), người
// duyệt (checker, `approved_by_email`) PHẢI là 1 tài khoản admin_users khác
// đang active và có role='admin' — không còn chấp nhận chuỗi tuỳ ý.
import { NextRequest } from "next/server";
import { z } from "zod";
import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, adminUsers, voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";
import { voidVouchers, type VoidRepo } from "@/lib/void-vouchers";
import type { VoucherStatus } from "@/lib/voucher-state-machine";

const bodySchema = z.object({
  entries: z
    .array(
      z.object({
        code: z.string().min(1),
        reason: z.string().min(1),
        approved_by_email: z.string().email(),
      }),
    )
    .min(1),
});

export async function POST(req: NextRequest) {
  const db = getDb();

  const auth = await authenticateAdminRequest(req.headers);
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

  // Xác minh người duyệt là tài khoản admin thật, đang active — không còn
  // tin chuỗi approved_by tuỳ ý như trước.
  const approverEmails = [...new Set(body.entries.map((e) => e.approved_by_email))];
  const approverRows = await db.select().from(adminUsers).where(inArray(adminUsers.email, approverEmails));
  const approverByEmail = new Map(approverRows.map((r) => [r.email, r]));

  const missing = approverEmails.filter((e) => !approverByEmail.has(e));
  if (missing.length > 0) {
    return apiError("APPROVER_NOT_FOUND", `Không tìm thấy người duyệt: ${missing.join(", ")}`, 422);
  }
  const unauthorized = approverEmails.filter((e) => {
    const u = approverByEmail.get(e)!;
    return !u.active || u.role !== "admin";
  });
  if (unauthorized.length > 0) {
    return apiError(
      "APPROVER_NOT_AUTHORIZED",
      `Người duyệt phải là tài khoản admin đang active: ${unauthorized.join(", ")}`,
      403,
    );
  }

  const results = await db.transaction(async (tx) => {
    const repo: VoidRepo = {
      async findVoucherByCodeForUpdate(code) {
        const [row] = await tx.select().from(vouchers).where(eq(vouchers.code, code)).for("update");
        if (!row) return null;
        return { id: row.id, code: row.code, status: row.status as VoucherStatus };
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
          payload: input.payload,
        });
      },
    };

    const outcomes = await voidVouchers(
      repo,
      body.entries.map((e) => ({
        code: e.code,
        reason: e.reason,
        actorId: auth.user.userId,
        approvedBy: approverByEmail.get(e.approved_by_email)!.id,
      })),
    );

    await tx.insert(adminAuditLog).values(
      body.entries.map((e, i) => ({
        userId: auth.user.userId,
        action: "void_voucher",
        target: e.code,
        detail: { reason: e.reason, approved_by_email: e.approved_by_email, outcome: outcomes[i] },
      })),
    );

    return outcomes;
  });

  return apiSuccess({ results });
}
