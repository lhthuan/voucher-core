// POST /api/v1/delivery/dispatch — mục 5.2 SPEC: đẩy lô gửi ZNS/SMS, set
// sent_at + expires_at. Route handler chỉ là lớp glue Drizzle; nghiệp vụ
// nằm trong dispatchVouchers (xem dispatch-voucher.ts).
import { NextRequest } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { campaigns, voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateWriteRequest } from "@/lib/authenticate-write-request";
import { dispatchVouchers, type DispatchRepo } from "@/lib/dispatch-voucher";
import { createNotificationSender } from "@/lib/notification-sender";
import { normalizePhone } from "@/lib/phone-format";
import type { VoucherStatus } from "@/lib/voucher-state-machine";

export const bodySchema = z.object({
  recipients: z
    .array(
      z.object({
        code: z.string().min(1),
        phone: z.string().min(1),
        channel: z.enum(["zns", "sms"]),
        expires_at: z.string().datetime().optional(),
        template_data: z.record(z.string(), z.string()).optional(),
      }),
    )
    .min(1),
});

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const db = getDb();

  const auth = await authenticateWriteRequest(db, req.headers, rawBody, "redeem");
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

  const results = await db.transaction(async (tx) => {
    const repo: DispatchRepo = {
      async findVoucherByCodeForUpdate(code) {
        const [row] = await tx
          .select({
            id: vouchers.id,
            code: vouchers.code,
            status: vouchers.status,
            customerPhone: vouchers.customerPhone,
            customerName: vouchers.customerName,
            expiresAt: vouchers.expiresAt,
            denomination: vouchers.denomination,
            campaignType: campaigns.type,
            znsTemplateId: campaigns.znsTemplateId,
            smsTemplateId: campaigns.smsTemplateId,
          })
          .from(vouchers)
          .leftJoin(campaigns, eq(vouchers.campaignId, campaigns.id))
          .where(eq(vouchers.code, code))
          .for("update", { of: vouchers });
        if (!row) return null;
        return {
          id: row.id,
          code: row.code,
          status: row.status as VoucherStatus,
          customerPhone: row.customerPhone,
          customerName: row.customerName,
          expiresAt: row.expiresAt,
          denomination: row.denomination,
          campaignType: row.campaignType,
          znsTemplateId: row.znsTemplateId,
          smsTemplateId: row.smsTemplateId,
        };
      },
      async updateVoucherDispatched(voucherId, input) {
        await tx
          .update(vouchers)
          .set({ status: "ACTIVE", sentAt: input.sentAt, expiresAt: input.expiresAt })
          .where(eq(vouchers.id, voucherId));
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

    return dispatchVouchers(
      repo,
      createNotificationSender(),
      normalizePhone,
      body.recipients.map((r) => ({
        code: r.code,
        phone: r.phone,
        channel: r.channel,
        expiresAt: r.expires_at ? new Date(r.expires_at) : undefined,
        templateData: r.template_data,
      })),
      new Date(),
    );
  });

  return apiSuccess({ results });
}
