// Seed dữ liệu tối thiểu để chạy demo local — KHÔNG dùng cho production.
// Chạy: npx tsx scripts/seed.ts (cần .env có DATABASE_URL trỏ tới Neon thật
// đã chạy migration qua `npm run db:migrate`).
//
// Lưu ý: Phase 1 chưa có endpoint /campaigns/:id/allocate và
// /delivery/dispatch (đưa voucher từ IMPORTED → ACTIVE), nên script này
// chèn thẳng voucher ở trạng thái ACTIVE để demo được /validate, /reserve,
// /redeem, /reverse ngay — bỏ qua state machine một cách có chủ ý, chỉ hợp
// lệ trong ngữ cảnh seed dev.
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { computeBatchChecksum } from "../src/lib/batch-checksum";
import { getDb } from "../src/db";
import {
  adminUsers,
  apiClients,
  eligibilityRuleSets,
  productCatalog,
  productCategories,
  voucherBatches,
  vouchers,
} from "../src/db/schema";
import { hashApiKey } from "../src/lib/hmac-auth";
import { normalizePhone } from "../src/lib/phone-format";
import { hashPassword } from "../src/lib/password-hash";

async function main() {
  const db = getDb();

  // 1) API client dev — dùng để ký HMAC khi gọi thử API.
  const apiKey = randomBytes(24).toString("hex");
  const hmacSecret = randomBytes(32).toString("hex");
  const [client] = await db
    .insert(apiClients)
    .values({
      name: "DEV_LOCAL",
      apiKeyHash: hashApiKey(apiKey),
      hmacSecret,
      scopes: ["import", "redeem", "issue", "report"],
      active: true,
    })
    .returning();
  console.log(`[seed] api_clients: ${client.id} (DEV_LOCAL)`);

  writeFileSync(
    ".dev-credentials.json",
    JSON.stringify({ apiKey, hmacSecret }, null, 2) + "\n",
    "utf8",
  );
  console.log("[seed] Đã ghi API key + HMAC secret vào .dev-credentials.json (KHÔNG commit file này)");

  // 2) Rule loại trừ đang active — khớp mục 4/6.1 SPEC.
  const [rule] = await db
    .insert(eligibilityRuleSets)
    .values({
      version: 1,
      excludedCategories: ["THUOC"],
      excludedBrands: ["ECOGREEN", "THAI_MINH_MN", "A_AU", "NHAT_NHAT"],
      notes: "Seed dev — loại trừ Thuốc + 4 nhãn hạn chế theo SPEC",
      active: true,
    })
    .returning();
  console.log(`[seed] eligibility_rule_sets: ${rule.id} (v${rule.version})`);

  // 3) Vài SKU mẫu cho rule engine.
  await db
    .insert(productCatalog)
    .values([
      { sku: "THUOC001", category: "THUOC", brand: "DHG" },
      { sku: "TPCN001", category: "TPCN", brand: "NHAT_NHAT" },
      { sku: "TP001", category: "TIEU_DUNG", brand: "OTHER" },
      { sku: "TP002", category: "MY_PHAM", brand: null },
    ])
    .onConflictDoNothing();
  console.log("[seed] product_catalog: 4 SKU mẫu");

  // 3b) Danh mục ngành hàng mẫu (ngoài SPEC gốc, quyết định 2026-07-14).
  await db
    .insert(productCategories)
    .values([
      { code: "THUOC", name: "Thuốc" },
      { code: "TPCN", name: "Thực phẩm chức năng" },
      { code: "TIEU_DUNG", name: "Hàng tiêu dùng" },
      { code: "MY_PHAM", name: "Mỹ phẩm" },
    ])
    .onConflictDoNothing();
  console.log("[seed] product_categories: 4 ngành hàng mẫu");

  // 4) Batch + voucher demo — đưa thẳng ACTIVE để test được reserve/redeem.
  // DEMO-BDAY-0001 có đủ field mở rộng (khách hàng, min basket, chi nhánh,
  // ngành hàng) để demo case "SNKHT7VIP" — các field này CHỈ lưu để tra
  // cứu/báo cáo, validate/redeem không kiểm tra (quyết định 2026-07-14).
  const demoCodes = ["DEMO-BDAY-0001", "DEMO-BDAY-0002"];
  const [batch] = await db
    .insert(voucherBatches)
    .values({
      erpBatchRef: "SEED-DEMO",
      checksum: computeBatchChecksum(demoCodes),
      totalCount: demoCodes.length,
      importedCount: demoCodes.length,
    })
    .onConflictDoNothing()
    .returning();

  if (batch) {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000); // HSD 7 ngày như voucher sinh nhật
    await db.insert(vouchers).values([
      {
        code: "DEMO-BDAY-0001",
        batchId: batch.id,
        denomination: 50_000,
        status: "ACTIVE" as const,
        tier: "vip",
        sentAt: now,
        expiresAt,
        customerId: "KH00019281",
        customerName: "Nguyen Van A",
        customerPhone: normalizePhone("0912345678"),
        customerExtra: { address: "123 Nguyễn Văn Cừ, Ninh Kiều, Cần Thơ" },
        minBasketValue: 300_000,
        allowedStoreIds: ["CT01", "CT02"],
        applicableIndustries: ["MY_PHAM", "TPCN"],
      },
      {
        code: "DEMO-BDAY-0002",
        batchId: batch.id,
        denomination: 50_000,
        status: "ACTIVE" as const,
        sentAt: now,
        expiresAt,
      },
    ]);
    console.log(`[seed] vouchers: ${demoCodes.join(", ")} (ACTIVE, HSD 7 ngày, mã đầu có đủ field khách hàng/min basket/chi nhánh/ngành hàng)`);
  } else {
    console.log("[seed] Batch SEED-DEMO đã tồn tại — bỏ qua tạo voucher demo");
  }

  // 5) Tài khoản admin portal mẫu (ngoài SPEC gốc, quyết định 2026-07-14).
  // KHÔNG có API tự đăng ký — tài khoản chỉ tạo qua seed/DB trực tiếp.
  const devAdminPassword = "DevAdmin@123";
  const devStaffPassword = "DevStaff@123";
  await db
    .insert(adminUsers)
    .values([
      {
        email: "admin@trungson.vn",
        passwordHash: await hashPassword(devAdminPassword),
        name: "Admin Dev",
        role: "admin",
      },
      {
        email: "staff@trungson.vn",
        passwordHash: await hashPassword(devStaffPassword),
        name: "Staff Dev",
        role: "staff",
      },
    ])
    .onConflictDoNothing();
  console.log(
    `[seed] admin_users: admin@trungson.vn / ${devAdminPassword} (role admin), staff@trungson.vn / ${devStaffPassword} (role staff) — CHỈ dùng cho dev local`,
  );

  console.log("\n[seed] Xong. Chạy `npm run dev` rồi thử: npx tsx scripts/call.ts /api/v1/vouchers/validate '{\"code\":\"DEMO-BDAY-0001\",\"store_id\":\"S01\",\"basket\":[{\"sku\":\"TP001\",\"qty\":1,\"price\":40000}]}'");
  process.exit(0);
}

main().catch((err) => {
  console.error("[seed] Lỗi:", err);
  process.exit(1);
});
