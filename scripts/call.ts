// Gọi thử API local đã ký HMAC đúng định dạng Core yêu cầu — dùng để demo
// tay, không phải code production.
// Chạy: npx tsx scripts/call.ts <path> ['<json-body>'] [baseUrl]
//   - Nếu path bắt đầu bằng "GET " hoặc "PATCH " thì dùng method tương ứng.
// Vd POST:  npx tsx scripts/call.ts /api/v1/vouchers/validate '{"code":"DEMO-BDAY-0001","store_id":"S01","basket":[{"sku":"TP001","qty":1,"price":40000}]}'
// Vd GET:   npx tsx scripts/call.ts "GET /api/v1/vouchers/DEMO-BDAY-0001"
// Vd PATCH: npx tsx scripts/call.ts "PATCH /api/v1/campaigns/<id>" '{"status":"approved"}'
import { readFileSync } from "node:fs";
import { signPayload } from "../src/lib/hmac-auth";

function loadCredentials(): { apiKey: string; hmacSecret: string } {
  try {
    return JSON.parse(readFileSync(".dev-credentials.json", "utf8"));
  } catch {
    console.error("Không đọc được .dev-credentials.json — chạy `npx tsx scripts/seed.ts` trước.");
    process.exit(1);
  }
}

async function main() {
  const [first, second, third] = process.argv.slice(2);
  if (!first) {
    console.error(
      'Dùng: npx tsx scripts/call.ts <path> [\'<json-body>\'] [baseUrl]\n' +
        '  hoặc: npx tsx scripts/call.ts "GET <path>" [baseUrl]',
    );
    process.exit(1);
  }

  let method = "POST";
  let path = first;
  let body = second ?? "";
  let baseUrl = third;

  if (first.startsWith("GET ")) {
    method = "GET";
    path = first.slice(4);
    body = "";
    baseUrl = second; // arg thứ 2 là baseUrl thay vì body khi dùng cú pháp "GET <path>"
  } else if (first.startsWith("PATCH ")) {
    method = "PATCH";
    path = first.slice(6);
  }

  const { apiKey, hmacSecret } = loadCredentials();
  const timestamp = Date.now().toString();
  const signature = signPayload(hmacSecret, timestamp, body);
  const url = `${baseUrl ?? "http://localhost:3000"}${path}`;

  const res = await fetch(url, {
    method,
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "x-timestamp": timestamp,
      "x-signature": signature,
    },
    body: method === "GET" ? undefined : body,
  });

  const json = await res.json().catch(() => null);
  console.log(`HTTP ${res.status}`);
  console.log(JSON.stringify(json, null, 2));
}

main();
