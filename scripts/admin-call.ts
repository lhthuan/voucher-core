// Gọi thử API admin portal (JWT) — dùng để demo tay, không phải code
// production. KHÁC scripts/call.ts (ký HMAC cho API hệ thống).
// Chạy:
//   npx tsx scripts/admin-call.ts login <email> <password>   -> đăng nhập, lưu token vào .dev-admin-token.json
//   npx tsx scripts/admin-call.ts <path> ['<json-body>']      -> gọi API kèm Bearer token đã lưu
//   npx tsx scripts/admin-call.ts "GET <path>"
import { readFileSync, writeFileSync } from "node:fs";

const TOKEN_FILE = ".dev-admin-token.json";

function loadToken(): string {
  try {
    const { token } = JSON.parse(readFileSync(TOKEN_FILE, "utf8"));
    return token;
  } catch {
    console.error(`Không đọc được ${TOKEN_FILE} — chạy \`npx tsx scripts/admin-call.ts login <email> <password>\` trước.`);
    process.exit(1);
  }
}

async function main() {
  const [first, second, third] = process.argv.slice(2);

  if (first === "login") {
    const email = second;
    const password = third;
    if (!email || !password) {
      console.error("Dùng: npx tsx scripts/admin-call.ts login <email> <password>");
      process.exit(1);
    }
    const res = await fetch("http://localhost:3000/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const json = await res.json().catch(() => null);
    console.log(`HTTP ${res.status}`);
    console.log(JSON.stringify(json, null, 2));
    if (res.ok && json?.data?.token) {
      writeFileSync(TOKEN_FILE, JSON.stringify({ token: json.data.token, user: json.data.user }, null, 2) + "\n", "utf8");
      console.log(`\nĐã lưu token vào ${TOKEN_FILE}`);
    }
    return;
  }

  if (!first) {
    console.error(
      'Dùng: npx tsx scripts/admin-call.ts <path> [\'<json-body>\']\n' +
        '  hoặc: npx tsx scripts/admin-call.ts "GET <path>"\n' +
        '  hoặc: npx tsx scripts/admin-call.ts login <email> <password>',
    );
    process.exit(1);
  }

  let method = "POST";
  let path = first;
  let body = second ?? "";

  if (first.startsWith("GET ")) {
    method = "GET";
    path = first.slice(4);
    body = "";
  } else if (first.startsWith("PATCH ")) {
    method = "PATCH";
    path = first.slice(6);
  } else if (first.startsWith("DELETE ")) {
    method = "DELETE";
    path = first.slice(7);
  }

  const token = loadToken();
  const res = await fetch(`http://localhost:3000${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: method === "GET" ? undefined : body,
  });

  const json = await res.json().catch(() => null);
  console.log(`HTTP ${res.status}`);
  console.log(JSON.stringify(json, null, 2));
}

main();
