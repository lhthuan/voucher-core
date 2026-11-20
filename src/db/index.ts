// Kết nối DB dùng driver Neon qua WebSocket (Pool), KHÔNG dùng neon-http.
// Lý do: API redeem (mục 5.3 SPEC) bắt buộc `SELECT ... FOR UPDATE` bên trong
// transaction thật (session-based) để chống double-redeem — neon-http là
// stateless HTTP, không hỗ trợ transaction/row lock giữa nhiều câu lệnh.
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

let pool: Pool | undefined;
let db: ReturnType<typeof drizzle<typeof schema>> | undefined;

// Lazy singleton: không kết nối/đọc DATABASE_URL cho tới khi thực sự có
// request cần truy vấn DB (tránh lỗi khi build hoặc chạy test không có DB).
export function getDb() {
  if (!db) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL chưa được cấu hình (xem .env.example)");
    }
    pool = new Pool({ connectionString });
    db = drizzle({ client: pool, schema });
  }
  return db;
}

export type Database = ReturnType<typeof getDb>;
