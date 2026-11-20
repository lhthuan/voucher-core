import "dotenv/config";
import { defineConfig } from "drizzle-kit";

// `generate` chỉ diff schema, không cần kết nối DB nên không bắt buộc
// DATABASE_URL ở đây. `migrate`/`push`/`studio` cần kết nối thật — nếu thiếu
// DATABASE_URL, drizzle-kit sẽ báo lỗi kết nối rõ ràng khi chạy các lệnh đó.
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
});
