// Schema Drizzle — theo mục 4 của docs/VOUCHER_CORE_SPEC.md
// Thứ tự khai báo bảng theo phụ thuộc khoá ngoại (không theo thứ tự trong SPEC).

import {
  pgTable,
  uuid,
  text,
  integer,
  bigint,
  bigserial,
  boolean,
  jsonb,
  timestamp,
  index,
  uniqueIndex,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// Rule loại trừ (có version, một nguồn duy nhất)
export const eligibilityRuleSets = pgTable("eligibility_rule_sets", {
  id: uuid("id").primaryKey().defaultRandom(),
  version: integer("version").notNull(),
  excludedCategories: text("excluded_categories").array().notNull(),
  excludedBrands: text("excluded_brands").array().notNull(),
  notes: text("notes"),
  active: boolean("active").default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

// Game Rule (ngoài SPEC gốc, quyết định 2026-08-01) — lớp kiểm tra luật chơi
// đứng TRƯỚC campaign trong POST /api/v1/issue: số lượt/ngày, số lượt toàn
// chương trình, định dạng SĐT hợp lệ, message lỗi tuỳ biến theo từng tình
// huống. 1 Game Rule dùng chung được cho NHIỀU campaign (campaigns.game_rule_id
// tham chiếu tới đây) — khi 1 campaign gắn rule, rule GHI ĐÈ HOÀN TOÀN
// max_per_customer của đúng campaign đó + velocity-limit hardcode toàn hệ
// thống (xem issue-voucher.ts). Campaign KHÔNG gắn rule thì hành vi cũ giữ
// nguyên 100%.
export const gameRules = pgTable("game_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  active: boolean("active").default(true),
  // NULL = không giới hạn.
  maxPlaysPerCustomerPerDay: integer("max_plays_per_customer_per_day"),
  maxPlaysPerCustomerTotal: integer("max_plays_per_customer_total"),
  // Key cố định (invalid_phone_format/daily_limit_exceeded/total_limit_exceeded/
  // game_rule_inactive/daily_remaining_message), value do admin tự nhập —
  // xem game-rule-check.ts. Thiếu key nào thì rơi về default tiếng Việt.
  messages: jsonb("messages").notNull().default({}),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

// Segment khách hàng đồng bộ từ CRM (mục 5.2 SPEC "segment từ CRM: hạng
// thẻ, RFM" — ngoài SPEC gốc, quyết định 2026-07-15). User upload trực
// tiếp qua POST /api/v1/customer-segments/import — Core KHÔNG tự gọi CRM
// realtime (đã hỏi mục 8 SPEC, chốt phương án nhận file/API upload).
// Lưu SĐT THẬT (quyết định 2026-08-01 — bỏ hẳn nguyên tắc hash SĐT toàn hệ
// thống, xem CLAUDE.md). customerName BẮT BUỘC, customerExtra (jsonb, tuỳ
// chọn) thay cho cột customerAddress cũ (quyết định 2026-08-01 phần 2, xem
// campaigns.customerExtraFields) — mọi thuộc tính KHÔNG bắt buộc (địa chỉ,
// ngày sinh, giới tính...) gộp chung vào 1 field jsonb tự do, tránh phải
// thêm cột mới mỗi khi có nhu cầu thu thập thêm 1 trường.
export const customerSegments = pgTable("customer_segments", {
  customerId: text("customer_id").primaryKey(),
  customerPhone: text("customer_phone").notNull(),
  customerName: text("customer_name").notNull(),
  customerExtra: jsonb("customer_extra"),
  tier: text("tier"), // member/vip/vvip
  rfmSegment: text("rfm_segment"), // mã phân khúc RFM từ CRM, tự do theo CRM định nghĩa
  syncedAt: timestamp("synced_at", { withTimezone: true }).defaultNow(),
});

// Chống gian lận API game/event (mục 5.4, 6.4 SPEC "blacklist SĐT") — ngoài
// SPEC gốc (chưa có bảng), quyết định 2026-07-15. Lưu SĐT thật từ 2026-08-01
// (trước đó lưu hash — xem CLAUDE.md).
export const phoneBlacklist = pgTable("phone_blacklist", {
  phone: text("phone").primaryKey(),
  reason: text("reason"),
  createdBy: text("created_by"), // email admin đã thêm (từ JWT)
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

// Master data SKU đồng bộ từ ERP (phục vụ rule engine)
export const productCatalog = pgTable("product_catalog", {
  sku: text("sku").primaryKey(),
  category: text("category").notNull(),
  brand: text("brand"),
  syncedAt: timestamp("synced_at", { withTimezone: true }).defaultNow(),
});

// Danh mục ngành hàng — đồng bộ từ ERP (ngoài SPEC gốc, quyết định 2026-07-14).
// Là bảng tham chiếu cho tên hiển thị của các mã category dùng trong
// product_catalog.category và vouchers.applicable_industries.
export const productCategories = pgTable("product_categories", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  active: boolean("active").default(true),
  syncedAt: timestamp("synced_at", { withTimezone: true }).defaultNow(),
});

// Chi nhánh (nhà thuốc) — dữ liệu nền, ngoài SPEC gốc (quyết định 2026-07-31,
// phase 4, case "mở rộng phát hành voucher"). Trước đây hệ thống hoàn toàn
// không có khái niệm chi nhánh làm bảng chủ — `vouchers.allowedStoreIds`/
// `redemptions.storeId` chỉ là text tự do, không đối chiếu được. "Cụm" (dùng
// ở Mode 2 — cấp lô voucher theo AM, xem branch_voucher_lots phase 5) KHÔNG
// có bảng riêng — suy ra tại thời điểm cấp lô từ các chi nhánh cùng
// `am_name`, giữ tối thiểu theo đúng yêu cầu.
export const branches = pgTable("branches", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  phone: text("phone"),
  address: text("address"),
  amName: text("am_name"),
  amPhone: text("am_phone"),
  active: boolean("active").default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  index("idx_branches_am_name").on(table.amName),
]);

// Lô voucher import từ ERP
export const voucherBatches = pgTable("voucher_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  erpBatchRef: text("erp_batch_ref").notNull().unique(),
  checksum: text("checksum").notNull(),
  totalCount: integer("total_count").notNull(),
  importedCount: integer("imported_count").default(0),
  reconcileStatus: text("reconcile_status").default("pending"), // pending/matched/mismatch
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

// Chiến dịch: sinh nhật / game / event / CTKM
export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    type: text("type").notNull(), // birthday/game/event/ctkm
    quotaTotal: integer("quota_total"), // tồn kho voucher, hết là hết
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    ruleSetId: uuid("rule_set_id").references(() => eligibilityRuleSets.id),
    maxPerCustomer: integer("max_per_customer").default(1),
    status: text("status").notNull().default("draft"), // draft/approved/running/closed
    createdBy: text("created_by"),
    approvedBy: text("approved_by"), // maker-checker
    // Cấu hình gửi tin (ngoài SPEC gốc, quyết định 2026-07-14): mỗi campaign
    // có thể dùng 1 template Zalo ZNS / SMS riêng — mã template THẬT của
    // Zalo (không phải id nội bộ). API key gửi ZNS dùng chung 1 secret toàn
    // hệ thống (env ZALO_ZNS_API_KEY), KHÔNG lưu theo từng campaign — diễn
    // giải "API riêng cho mỗi campaign" là gọi API độc lập theo template
    // riêng, không phải khác Bearer token; cần xác nhận lại nếu ý là khác.
    znsTemplateId: text("zns_template_id"),
    smsTemplateId: text("sms_template_id"),
    // Mệnh giá mặc định cho voucher CORE TỰ SINH khi cấp phát theo segment
    // CRM (mục 5.2 SPEC POST /campaigns/:id/allocate, ngoài SPEC gốc, quyết
    // định 2026-07-15) — khác với voucher import từ ERP (mỗi mã tự mang
    // denomination riêng theo file ERP).
    defaultDenomination: bigint("default_denomination", { mode: "number" }),
    // HSD mặc định (số ngày kể từ lúc phát) cho voucher CORE TỰ SINH qua
    // POST /api/v1/issue (mục 5.4 SPEC — game/event, ngoài SPEC gốc, quyết
    // định 2026-07-15). Khác birthday (HSD = sent_at + 7 ngày cố định theo
    // mục 3 SPEC) — game/event mỗi campaign có thể có HSD khác nhau.
    defaultValidityDays: integer("default_validity_days"),
    // Giá trị bill tối thiểu MẶC ĐỊNH cho voucher CORE TỰ SINH (qua
    // prize-tiers/allocate/issue) — quyết định 2026-07-31, phase 7 (wizard
    // tạo campaign, bước "giá trị bill tối thiểu"). Chỉ là giá trị NỀN,
    // stamp vào vouchers.minBasketValue lúc sinh mã nếu dòng đó không tự
    // mang giá trị riêng (import Excel vẫn ưu tiên giá trị per-row nếu có).
    // CHỈ LƯU để tra cứu/báo cáo — validate/redeem KHÔNG đọc trường này,
    // giữ đúng quyết định 2026-07-14 (xem vouchers.minBasketValue).
    defaultMinBasketValue: bigint("default_min_basket_value", { mode: "number" }),
    // Kiểu phát hành (ngoài SPEC gốc, quyết định 2026-07-31, case "mở rộng
    // phát hành voucher"): trực tiếp (gửi ZNS/SMS cho khách đã định danh —
    // hành vi mặc định/duy nhất từ trước tới nay) / theo lô cho cụm chi
    // nhánh (nhà thuốc tự "rút" mã qua POS) / quay số theo tỷ lệ % giữa
    // nhiều mệnh giá (mở rộng case Lucky Spin phần 15). `type` (birthday/
    // game/event/ctkm) và `distribution_mode` ĐỘC LẬP nhau — 1 campaign
    // game vẫn có thể là distribution_mode='direct' (case /issue đơn giản
    // trước đây), không suy ra lẫn nhau.
    distributionMode: text("distribution_mode").notNull().default("direct"),
    // Cấu hình theo TỪNG mode, validate bằng zod discriminated union ở
    // src/lib/campaign-mode-config.ts — chọn jsonb có validate thay vì bảng
    // key-value: mọi rule mới sau này chỉ cần thêm field/variant trong zod,
    // không cần migration DDL; đồng thời validate được "cả cụm cấu hình có
    // nhất quán không" trong 1 lần thay vì ráp nhiều dòng. Dữ liệu có tính
    // "nhiều dòng/campaign, cần khoá dòng khi rút" (tier, lô chi nhánh) vẫn
    // dùng bảng riêng như campaign_prize_tiers — không nhét vào đây.
    modeConfig: jsonb("mode_config").notNull().default({ mode: "direct" }),
    // Danh sách TÊN các thuộc tính khách hàng KHÔNG bắt buộc mà campaign này
    // muốn thu thập thêm (vd "date_of_birth", "gender") — quyết định
    // 2026-08-01 phần 2, theo yêu cầu user "dễ khai báo tuỳ chọn khi tạo
    // campaign". CHỈ là gợi ý/tài liệu cho bên gọi API biết nên gửi field gì
    // vào customer_extra — KHÔNG validate cứng caller phải gửi đúng/đủ danh
    // sách này (customer_extra vẫn nhận JSON tự do bất kể field nào).
    customerExtraFields: text("customer_extra_fields").array(),
    // Game Rule gắn cho campaign này (quyết định 2026-08-01, xem gameRules ở
    // trên) — NULL = không dùng Game Rule, giữ nguyên hành vi max_per_customer/
    // velocity-limit cũ. Có giá trị = Game Rule GHI ĐÈ HOÀN TOÀN 2 cơ chế đó
    // cho đúng campaign này (xem issue-voucher.ts).
    gameRuleId: uuid("game_rule_id").references(() => gameRules.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    check(
      "campaigns_type_check",
      sql`${table.type} IN ('birthday','game','event','ctkm')`,
    ),
    check(
      "campaigns_distribution_mode_check",
      sql`${table.distributionMode} IN ('direct','branch_pool','weighted_random')`,
    ),
  ],
);

// Khai báo "mệnh giá giải thưởng" trong 1 campaign (mục 5.4 SPEC mở rộng —
// ngoài SPEC gốc, quyết định 2026-07-30, case "Lucky Spin nhiều mệnh giá").
// Trước đây 1 campaign chỉ có đúng 1 default_denomination — không đủ cho
// minigame quay số có nhiều mức giải thưởng khác nhau trong CÙNG 1 campaign.
// Bảng này CHỈ lưu phần khai báo (prefix mã + mệnh giá + số lượng dự kiến)
// để hiển thị/đối chiếu — số lượng THẬT SỰ còn lại/đã trúng luôn tính trực
// tiếp từ bảng vouchers (group theo denomination), không dựa vào 1 bộ đếm
// riêng ở đây (tránh lệch số nếu sinh mã dở dang).
//
// Mở rộng 2026-07-31 (phase 3, phổ quát hoá cho MỌI loại campaign, không chỉ
// game/event): `requiresCustomerId` — prefix này khi import qua Excel bắt
// buộc mỗi dòng phải kèm customer_id (case "mã đã định danh sẵn cho 1 khách
// cụ thể"). `oddsWeight` — trọng số quay số, CHỈ có ý nghĩa khi
// campaigns.distribution_mode='weighted_random' (xem
// weighted-tier-selection.ts, phase 6), NULL với mọi mode khác.
export const campaignPrizeTiers = pgTable("campaign_prize_tiers", {
  id: uuid("id").primaryKey().defaultRandom(),
  campaignId: uuid("campaign_id")
    .notNull()
    .references(() => campaigns.id),
  codePrefix: text("code_prefix").notNull(),
  denomination: bigint("denomination", { mode: "number" }).notNull(),
  quantityTotal: integer("quantity_total").notNull(),
  requiresCustomerId: boolean("requires_customer_id").default(false),
  oddsWeight: integer("odds_weight"),
  // Giá trị bill tối thiểu RIÊNG cho mệnh giá này (quyết định 2026-07-31,
  // phản hồi user: min_basket_value khác nhau theo từng mệnh giá là hợp lý
  // hơn 1 giá trị chung cho cả campaign — vd mã 88K cần bill tối thiểu cao
  // hơn mã 38K). CHỈ LƯU để tra cứu/báo cáo, KHÔNG thực thi ở validate/
  // redeem (giữ nguyên quyết định cũ về vouchers.minBasketValue).
  minBasketValue: bigint("min_basket_value", { mode: "number" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  index("idx_prize_tiers_campaign").on(table.campaignId),
  uniqueIndex("idx_prize_tiers_campaign_prefix").on(table.campaignId, table.codePrefix),
]);

// Cấp 1 lô voucher (trong pool campaign_prize_tiers) cho 1 cụm chi nhánh
// (Mode 2, ngoài SPEC gốc, quyết định 2026-07-31, phase 5). "Cụm" ở đây
// KHÔNG phải 1 thực thể sống — `branchCodes` là ẢNH CHỤP (snapshot) tại thời
// điểm cấp lô (thường suy từ các branches cùng am_name), CỐ Ý không phải
// live-join với bảng branches: nếu sau này 1 chi nhánh đổi AM, lô đã cấp
// trước đó KHÔNG bị thay đổi ngầm theo — giữ đúng ý định lúc admin bấm cấp.
export const branchVoucherLots = pgTable("branch_voucher_lots", {
  id: uuid("id").primaryKey().defaultRandom(),
  campaignId: uuid("campaign_id")
    .notNull()
    .references(() => campaigns.id),
  codePrefix: text("code_prefix").notNull(),
  branchCodes: text("branch_codes").array().notNull(),
  quantity: integer("quantity").notNull(),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  index("idx_branch_lots_campaign").on(table.campaignId),
]);

// Voucher: 1 dòng / 1 mã
export const vouchers = pgTable(
  "vouchers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull().unique(),
    batchId: uuid("batch_id").references(() => voucherBatches.id),
    campaignId: uuid("campaign_id").references(() => campaigns.id),
    denomination: bigint("denomination", { mode: "number" }).notNull(), // VND, số nguyên
    status: text("status").notNull().default("IMPORTED"),
    // SĐT THẬT (quyết định 2026-08-01 — bỏ hẳn nguyên tắc hash SĐT toàn hệ
    // thống theo yêu cầu user, phục vụ chăm sóc khách hàng). Trước 2026-08-01
    // cột này là customer_phone_hash (hash 1 chiều) — dữ liệu cũ KHÔNG phục
    // hồi lại được SĐT gốc nên bị bỏ khi migrate, xem drizzle/0014_*.sql.
    // NULLABLE ở tầng DB (nhiều luồng tạo voucher — pool prize-tiers, ERP
    // import — chưa biết khách nào lúc tạo) — "bắt buộc tên+SĐT" chỉ áp
    // dụng ở tầng API cho POST /api/v1/issue (quyết định 2026-08-01 phần 2),
    // không phải ràng buộc NOT NULL toàn cục.
    customerPhone: text("customer_phone"),
    customerId: text("customer_id"), // mã khách hàng (CRM), phục vụ tra cứu
    customerName: text("customer_name"), // lưu dạng chữ thường theo quyết định 2026-07-14, KHÔNG phải SĐT nên không thuộc yêu cầu hash NĐ13
    // Thuộc tính KHÔNG bắt buộc tuỳ ý (địa chỉ, ngày sinh, giới tính...) —
    // quyết định 2026-08-01 phần 2: gộp chung 1 field jsonb tự do thay vì
    // thêm cột riêng mỗi khi cần thu thập thêm 1 trường mới. CHỈ lưu để tra
    // cứu/CSKH, không thực thi validate/redeem. Xem campaigns.customerExtraFields
    // (khai báo gợi ý những field campaign này muốn thu thập — KHÔNG validate).
    customerExtra: jsonb("customer_extra"),
    tier: text("tier"), // member/vip/vvip tại thời điểm cấp phát
    sentAt: timestamp("sent_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }), // sinh nhật: sent_at + 7 ngày
    reservedUntil: timestamp("reserved_until", { withTimezone: true }),
    // Ngoài SPEC gốc — quyết định 2026-07-14: chỉ LƯU để tra cứu/báo cáo,
    // CHƯA thực thi (validate/redeem không kiểm tra các trường này).
    minBasketValue: bigint("min_basket_value", { mode: "number" }), // giá trị bill tối thiểu, VND
    allowedStoreIds: text("allowed_store_ids").array(), // rỗng/NULL = mọi chi nhánh
    applicableIndustries: text("applicable_industries").array(), // chỉ mang tính hiển thị/tra cứu
    // Chương trình giới thiệu (quyết định 2026-07-13, case "khách cũ giới
    // thiệu khách mới"): referrerCustomerId = người giới thiệu (chủ sở hữu
    // voucher gốc là customer_id ở trên); rewardVoucherId = voucher thưởng
    // ĐÃ được cấp cho người giới thiệu (set 1 lần khi đối soát phát hiện
    // voucher này được dùng) — vừa để tra cứu vừa là khóa chống thưởng
    // trùng khi chạy đối soát nhiều lần.
    referrerCustomerId: text("referrer_customer_id"),
    rewardVoucherId: uuid("reward_voucher_id").references((): AnyPgColumn => vouchers.id),
    // Mode 2 (phase 5, 2026-07-31): mã này thuộc lô nào đã cấp cho cụm chi
    // nhánh, nếu có. NULL với mọi voucher không đi qua nhánh branch_pool.
    branchLotId: uuid("branch_lot_id").references(() => branchVoucherLots.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    index("idx_vouchers_status").on(table.status),
    index("idx_vouchers_customer").on(table.customerPhone),
    index("idx_vouchers_customer_id").on(table.customerId),
    index("idx_vouchers_campaign").on(table.campaignId),
    index("idx_vouchers_referrer").on(table.referrerCustomerId),
    index("idx_vouchers_branch_lot").on(table.branchLotId),
  ],
);

// Sổ cái sự kiện: append-only, KHÔNG update/delete
export const voucherEvents = pgTable(
  "voucher_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    voucherId: uuid("voucher_id")
      .notNull()
      .references(() => vouchers.id),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    actorType: text("actor_type").notNull(), // system/pos/admin/game/cron
    actorId: text("actor_id"), // store_id, user_id, api_client_id
    idempotencyKey: text("idempotency_key"),
    payload: jsonb("payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_events_idem")
      .on(table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
  ],
);

// Giao dịch redeem
export const redemptions = pgTable(
  "redemptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    voucherId: uuid("voucher_id")
      .notNull()
      .references(() => vouchers.id),
    invoiceId: text("invoice_id").notNull(),
    storeId: text("store_id").notNull(),
    channel: text("channel").notNull(), // pos/app/web
    basketTotal: bigint("basket_total", { mode: "number" }).notNull(),
    eligibleTotal: bigint("eligible_total", { mode: "number" }).notNull(), // phần giỏ hàng đủ điều kiện (sau loại trừ)
    appliedAmount: bigint("applied_amount", { mode: "number" }).notNull(),
    basketDetail: jsonb("basket_detail"), // [{sku, category, qty, price}]
    reversedAt: timestamp("reversed_at", { withTimezone: true }), // đổi trả
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("redemptions_voucher_invoice_key").on(
      table.voucherId,
      table.invoiceId,
    ),
  ],
);

// Client hệ thống
export const apiClients = pgTable("api_clients", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(), // ERP / POS / GAME_TET_2026
  apiKeyHash: text("api_key_hash").notNull(),
  hmacSecret: text("hmac_secret").notNull(),
  scopes: text("scopes").array().notNull(), // import/redeem/issue/report
  rateLimitPerMin: integer("rate_limit_per_min").default(300),
  active: boolean("active").default(true),
});

// Consent & audit (NĐ13/2023) — bảng khai báo sẵn, CHƯA có route nào ghi
// vào (chưa wire), giữ nguyên định nghĩa để không phá khả năng dùng sau này.
export const consentLog = pgTable("consent_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  customerPhone: text("customer_phone").notNull(),
  channel: text("channel").notNull(),
  consent: boolean("consent").notNull(),
  source: text("source"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

// Tài khoản quản trị (ngoài SPEC gốc — SPEC mục 2 chỉ ghi "JWT + RBAC cho
// admin portal" nhưng chưa định nghĩa bảng, quyết định 2026-07-14). Tự làm
// user/password (không SSO) — đăng ký tài khoản CHỈ qua seed script, không
// có API tự đăng ký công khai (tránh leo thang đặc quyền không kiểm soát).
export const adminUsers = pgTable("admin_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(), // scrypt, xem src/lib/password-hash.ts
  name: text("name").notNull(),
  role: text("role").notNull().default("staff"), // staff (maker) | admin (checker, toàn quyền)
  active: boolean("active").default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => [
  check("admin_users_role_check", sql`${table.role} IN ('staff','admin')`),
]);

// admin_audit_log.user_id KHÔNG đặt FK tới admin_users — cột này có thể ghi
// nhận cả actor không phải admin_users (vd api_client id) tuỳ ngữ cảnh log,
// giữ nguyên như SPEC gốc (mục 4: user_id text NOT NULL, không có FK).
export const adminAuditLog = pgTable("admin_audit_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  userId: text("user_id").notNull(),
  action: text("action").notNull(),
  target: text("target"),
  detail: jsonb("detail"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});
