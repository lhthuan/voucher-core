// GET /api/v1/campaigns/:id — tra cứu thông tin 1 campaign (ngoài SPEC gốc).
// Chấp nhận HMAC scope `report` LẪN JWT (admin portal) — xem
// authenticate-read-request.ts.
//
// PATCH /api/v1/campaigns/:id — quản trị campaign: đổi status
// (draft/approved/running/closed), quota, hạn, rule loại trừ, cấu hình
// template ZNS/SMS. KHÔNG cho sửa `code`/`type` (thuộc tính định danh —
// `code` là 1 phần của mọi mã voucher tự sinh dưới campaign này, đổi sau sẽ
// gây lẫn lộn; `type` quyết định hẳn 1 bộ quy tắc nghiệp vụ khác nhau, đổi
// giữa chừng phá vỡ giả định của voucher đã tạo trước đó).
// `starts_at` sửa được NHƯNG CHỈ khi campaign còn `draft` (quyết định
// 2026-07-30) — chưa có gì thật sự diễn ra nên an toàn; khoá lại ngay khi đã
// approved/running để không viết lại lịch sử 1 campaign đang/đã chạy.
// Dùng JWT admin portal (quyết định 2026-07-14).
//
// Duyệt (status='approved', mục 6.6 SPEC): CHỈ role admin được duyệt — staff
// tạo được campaign (luôn ở draft) nhưng không tự duyệt được. Quyết định
// 2026-07-31 (nới lỏng maker-checker): ĐÃ BỎ ràng buộc "người duyệt phải
// khác người tạo" — admin được tự duyệt campaign do chính mình tạo (trước
// đây bắt buộc 2 tài khoản admin khác nhau, gây vướng khi vận hành thực tế
// chỉ có 1 admin). `approved_by` không phải field body tuỳ ý, LUÔN lấy từ
// email người đang đăng nhập thực hiện PATCH.
//
// DELETE /api/v1/campaigns/:id — xoá hẳn (quyết định 2026-07-30, ngoài SPEC
// gốc). MẶC ĐỊNH chỉ cho xoá campaign CHƯA CÓ voucher nào (kể cả IMPORTED
// chưa gán ai) — tức chưa hề import/allocate/issue/sinh prize-tier gì. Có
// voucher rồi thì PHẢI dùng status='closed' thay vì xoá, để giữ nguyên sổ
// cái voucher_events (mục 2 SPEC "append-only") — xoá campaign có voucher
// thật sẽ để lại vouchers/voucher_events mồ côi hoặc buộc phải xoá dây
// chuyền, mất lịch sử giao dịch thật, không chấp nhận được.
//
// XOÁ CƯỠNG CHẾ (quyết định 2026-07-31, ngoài SPEC gốc): truyền
// `confirm_code` đúng bằng mã cứng "trungsonecm" trong body để bỏ qua hẳn
// guard CAMPAIGN_NOT_EMPTY, xoá SẠCH mọi dữ liệu liên quan (voucher, event,
// redemption, tier, lô chi nhánh) rồi mới xoá campaign — xem như campaign
// CHƯA TỪNG tồn tại. CỐ Ý PHÁ VỠ nguyên tắc append-only của voucher_events —
// đây là escape hatch cho môi trường TEST/demo (user yêu cầu để dọn sạch dữ
// liệu test), KHÔNG dùng cho campaign đã chạy thật có giao dịch thật.
// KHÔNG THỂ HOÀN TÁC — UI phải cảnh báo rõ trước khi gọi.
import { NextRequest } from "next/server";
import { z } from "zod";
import { eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { adminAuditLog, branchVoucherLots, campaignPrizeTiers, campaigns, redemptions, voucherEvents, vouchers } from "@/db/schema";
import { apiError, apiSuccess } from "@/lib/api-response";
import { authenticateReadRequest } from "@/lib/authenticate-read-request";
import { authenticateAdminRequest } from "@/lib/authenticate-admin-request";
import { defaultModeConfig, modeConfigSchema, type DistributionMode } from "@/lib/campaign-mode-config";

const FORCE_DELETE_CONFIRM_CODE = "trungsonecm";

const deleteBodySchema = z.object({
  confirm_code: z.string().optional(),
});

const patchSchema = z.object({
  name: z.string().min(1).optional(),
  status: z.enum(["draft", "approved", "running", "closed"]).optional(),
  quota_total: z.number().int().positive().optional(),
  starts_at: z.string().datetime().optional(),
  ends_at: z.string().datetime().optional(),
  rule_set_id: z.string().uuid().optional(),
  max_per_customer: z.number().int().positive().optional(),
  zns_template_id: z.string().min(1).optional(),
  sms_template_id: z.string().min(1).optional(),
  default_denomination: z.number().int().positive().optional(),
  default_validity_days: z.number().int().positive().optional(),
  default_min_basket_value: z.number().int().nonnegative().optional(),
  // Kiểu phát hành (quyết định 2026-07-31) — CHỈ sửa được khi campaign chưa
  // có voucher nào (cùng lý do với starts_at: đổi mode giữa chừng phá vỡ
  // giả định của voucher đã tạo dưới mode cũ, vd tier weighted_random hay lô
  // branch_pool). mode_config chỉ chứa field riêng của mode, không cần lặp
  // "mode" bên trong.
  distribution_mode: z.enum(["direct", "branch_pool", "weighted_random"]).optional(),
  mode_config: z.record(z.string(), z.unknown()).optional(),
  // Danh sách TÊN thuộc tính khách hàng KHÔNG bắt buộc muốn thu thập thêm
  // qua POST /issue (quyết định 2026-08-01 phần 2) — chỉ là gợi ý, không
  // validate cứng.
  customer_extra_fields: z.array(z.string().min(1)).optional(),
  // Gắn/gỡ Game Rule (quyết định 2026-08-01 phần 3) — truyền uuid để gắn,
  // null để gỡ (quay lại hành vi max_per_customer/velocity-limit cũ). Không
  // validate rule đó có tồn tại ở tầng zod — DB có FK constraint, insert/update
  // sai id sẽ tự lỗi FK violation.
  game_rule_id: z.string().uuid().nullable().optional(),
});

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();
  const auth = await authenticateReadRequest(db, req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  const { id } = await params;
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!row) return apiError("CAMPAIGN_NOT_FOUND", `Không tìm thấy campaign ${id}`, 404);

  return apiSuccess(row);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();

  const auth = await authenticateAdminRequest(req.headers);
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  let parsedBody: unknown;
  try {
    parsedBody = await req.json();
  } catch {
    return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
  }

  const parsed = patchSchema.safeParse(parsedBody);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", parsed.error.message, 422);
  }
  const body = parsed.data;
  if (Object.keys(body).length === 0) {
    return apiError("VALIDATION_ERROR", "Không có trường nào để cập nhật", 422);
  }

  const { id } = await params;
  const [existing] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!existing) return apiError("CAMPAIGN_NOT_FOUND", `Không tìm thấy campaign ${id}`, 404);

  if (body.starts_at !== undefined && existing.status !== "draft") {
    return apiError(
      "CAMPAIGN_ALREADY_LIVE",
      "Chỉ sửa được ngày bắt đầu khi campaign còn draft — đã duyệt/chạy thì không viết lại lịch sử",
      409,
    );
  }

  let distributionMode: DistributionMode | undefined;
  let modeConfig: unknown;
  if (body.distribution_mode !== undefined || body.mode_config !== undefined) {
    const targetMode = (body.distribution_mode ?? existing.distributionMode) as DistributionMode;

    // Chỉ chặn khi THỰC SỰ đổi sang mode KHÁC — chỉnh 1 field cấu hình
    // trong CÙNG mode đang dùng (vd bật/tắt requireCustomerIdAtClaim của
    // branch_pool) không phá vỡ giả định của voucher đã tạo, nên vẫn cho
    // sửa dù campaign đã có voucher. Bug thật bắt được lúc verify Mode 2
    // (2026-07-31): guard cũ chặn CẢ việc chỉnh mode_config cùng mode, làm
    // không thể bật requireCustomerIdAtClaim sau khi đã khai prize-tiers.
    if (targetMode !== existing.distributionMode) {
      const [{ count: voucherCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(vouchers)
        .where(eq(vouchers.campaignId, id));
      if (voucherCount > 0) {
        return apiError(
          "CAMPAIGN_NOT_EMPTY",
          "Campaign đã có voucher — không thể đổi kiểu phát hành, tạo campaign mới nếu cần đổi mode",
          409,
        );
      }
    }

    const rawConfig =
      body.mode_config !== undefined ? { ...body.mode_config, mode: targetMode } : defaultModeConfig(targetMode);
    const configParsed = modeConfigSchema.safeParse(rawConfig);
    if (!configParsed.success) {
      return apiError("INVALID_MODE_CONFIG", configParsed.error.message, 422);
    }
    distributionMode = targetMode;
    modeConfig = configParsed.data;
  }

  let approvedBy: string | undefined;
  if (body.status === "approved") {
    if (auth.user.role !== "admin") {
      return apiError("FORBIDDEN", "Duyệt campaign yêu cầu quyền admin", 403);
    }
    approvedBy = auth.user.email;
  }

  const [updated] = await db
    .update(campaigns)
    .set({
      name: body.name,
      status: body.status,
      quotaTotal: body.quota_total,
      startsAt: body.starts_at ? new Date(body.starts_at) : undefined,
      endsAt: body.ends_at ? new Date(body.ends_at) : undefined,
      ruleSetId: body.rule_set_id,
      maxPerCustomer: body.max_per_customer,
      approvedBy,
      znsTemplateId: body.zns_template_id,
      smsTemplateId: body.sms_template_id,
      defaultDenomination: body.default_denomination,
      defaultValidityDays: body.default_validity_days,
      defaultMinBasketValue: body.default_min_basket_value,
      distributionMode,
      modeConfig,
      customerExtraFields: body.customer_extra_fields,
      gameRuleId: body.game_rule_id,
    })
    .where(eq(campaigns.id, id))
    .returning();

  return apiSuccess(updated);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const db = getDb();

  const auth = await authenticateAdminRequest(req.headers, "admin");
  if (!auth.ok) return apiError(auth.code, auth.message, auth.status);

  let confirmCode: string | undefined;
  const rawBody = await req.text();
  if (rawBody) {
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      return apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
    }
    const parsed = deleteBodySchema.safeParse(parsedBody);
    if (!parsed.success) return apiError("VALIDATION_ERROR", parsed.error.message, 422);
    confirmCode = parsed.data.confirm_code;
  }

  const { id } = await params;
  const [existing] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!existing) return apiError("CAMPAIGN_NOT_FOUND", `Không tìm thấy campaign ${id}`, 404);

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(vouchers)
    .where(eq(vouchers.campaignId, id));

  const forceDelete = confirmCode === FORCE_DELETE_CONFIRM_CODE;

  if (count > 0 && !forceDelete) {
    return apiError(
      "CAMPAIGN_NOT_EMPTY",
      `Campaign đã có ${count} voucher (import/allocate/issue/prize-tier) — không thể xoá để giữ nguyên sổ cái. Dùng status 'closed' để đóng chiến dịch thay vì xoá, hoặc xoá cưỡng chế (KHÔNG THỂ HOÀN TÁC) nếu chỉ là dữ liệu test.`,
      409,
    );
  }

  if (!forceDelete) {
    await db.delete(campaigns).where(eq(campaigns.id, id));
    await db.insert(adminAuditLog).values({
      userId: auth.user.userId,
      action: "delete_campaign",
      target: id,
      detail: { code: existing.code, name: existing.name },
    });
    return apiSuccess({ deleted: true, id, forced: false });
  }

  const summary = await db.transaction(async (tx) => {
    const voucherIds = (await tx.select({ id: vouchers.id }).from(vouchers).where(eq(vouchers.campaignId, id))).map(
      (r) => r.id,
    );

    let eventCount = 0;
    let redemptionCount = 0;

    if (voucherIds.length > 0) {
      // Gỡ tham chiếu reward_voucher_id trỏ VÀO tập voucher sắp xoá (self-FK
      // — kể cả phòng hờ từ campaign khác) trước khi xoá, tránh vi phạm FK.
      await tx.update(vouchers).set({ rewardVoucherId: null }).where(inArray(vouchers.rewardVoucherId, voucherIds));

      const deletedEvents = await tx
        .delete(voucherEvents)
        .where(inArray(voucherEvents.voucherId, voucherIds))
        .returning({ id: voucherEvents.id });
      eventCount = deletedEvents.length;

      const deletedRedemptions = await tx
        .delete(redemptions)
        .where(inArray(redemptions.voucherId, voucherIds))
        .returning({ id: redemptions.id });
      redemptionCount = deletedRedemptions.length;
    }

    await tx.delete(vouchers).where(eq(vouchers.campaignId, id));
    const deletedTiers = await tx
      .delete(campaignPrizeTiers)
      .where(eq(campaignPrizeTiers.campaignId, id))
      .returning({ id: campaignPrizeTiers.id });
    const deletedLots = await tx
      .delete(branchVoucherLots)
      .where(eq(branchVoucherLots.campaignId, id))
      .returning({ id: branchVoucherLots.id });
    await tx.delete(campaigns).where(eq(campaigns.id, id));

    return {
      voucherCount: voucherIds.length,
      eventCount,
      redemptionCount,
      tierCount: deletedTiers.length,
      branchLotCount: deletedLots.length,
    };
  });

  await db.insert(adminAuditLog).values({
    userId: auth.user.userId,
    action: "force_delete_campaign",
    target: id,
    detail: { code: existing.code, name: existing.name, ...summary },
  });

  return apiSuccess({ deleted: true, id, forced: true, ...summary });
}
