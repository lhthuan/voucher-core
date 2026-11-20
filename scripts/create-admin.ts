// Tạo 1 tài khoản admin_users — dùng để bootstrap tài khoản đầu tiên cho 1
// database mới (vd production) hoặc thêm tài khoản qua CLI khi cần. Không có
// API tự đăng ký công khai (xem CLAUDE.md) nên đây là cách chính thức duy
// nhất ngoài thao tác DB trực tiếp.
// Chạy: DATABASE_URL=... npx tsx scripts/create-admin.ts <email> <name> <staff|admin> [password]
// Không truyền password thì tự sinh ngẫu nhiên và in ra ĐÚNG 1 LẦN.
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { getDb } from "../src/db";
import { adminUsers } from "../src/db/schema";
import { hashPassword } from "../src/lib/password-hash";

async function main() {
  const [email, name, role, passwordArg] = process.argv.slice(2);
  if (!email || !name || (role !== "staff" && role !== "admin")) {
    console.error("Dùng: npx tsx scripts/create-admin.ts <email> <name> <staff|admin> [password]");
    process.exit(1);
  }

  const password = passwordArg ?? randomBytes(9).toString("base64url");
  const db = getDb();
  const [user] = await db
    .insert(adminUsers)
    .values({ email, name, role, passwordHash: await hashPassword(password) })
    .returning();

  console.log(`[create-admin] Đã tạo ${user.email} (role ${user.role})`);
  console.log(`[create-admin] Mật khẩu: ${password}`);
  console.log("[create-admin] LƯU LẠI NGAY — không hiển thị lại được (chỉ hash được lưu trong DB).");
  process.exit(0);
}

main().catch((err) => {
  console.error("[create-admin] Lỗi:", err);
  process.exit(1);
});
