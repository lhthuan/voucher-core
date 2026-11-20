// Backend trung gian cho trang demo "quay số" (public/lucky-spin.html) —
// ngoài SPEC gốc, dựng theo yêu cầu user 2026-08-02 để minh hoạ cách 1 trang
// HTML/JS thuần kết nối vào Core: trình duyệt KHÔNG được cầm HMAC secret (ai
// mở DevTools cũng đọc được), nên phải gọi qua đúng 1 backend trung gian giữ
// secret hộ — route này CHÍNH LÀ backend đó, ký HMAC thật rồi gọi
// POST /api/v1/issue y hệt 1 hệ thống game bên ngoài thật sự sẽ làm.
//
// Secret lấy từ env (LUCKY_SPIN_API_KEY/LUCKY_SPIN_HMAC_SECRET — đúng cặp
// key/secret của 1 api_clients thật, tạo qua /portal/system/api-clients,
// scope "issue"), KHÔNG hardcode trong source.
//
// CORS: mặc định route chỉ gọi được từ CÙNG domain (voucher-core.vercel.app,
// vd trang public/lucky-spin.html). Mở thêm domain nào thì thêm vào
// ALLOWED_ORIGINS bên dưới — CHỈ allowlist domain cụ thể, KHÔNG dùng "*" (mở
// cho mọi domain gọi được cũng đồng nghĩa ai cũng dùng ké quota/HMAC secret
// gián tiếp qua route này).
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api-response";
import { signPayload } from "@/lib/hmac-auth";

const ALLOWED_ORIGINS = ["https://trungsoncare.com", "https://www.trungsoncare.com"];

function corsHeaders(origin: string | null): HeadersInit {
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type",
    };
  }
  return {};
}

export async function OPTIONS(req: NextRequest) {
  return new Response(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

const bodySchema = z.object({
  phone: z.string().min(1),
  name: z.string().min(1),
});

export async function POST(req: NextRequest) {
  const headers = corsHeaders(req.headers.get("origin"));

  const apiKey = process.env.LUCKY_SPIN_API_KEY;
  const hmacSecret = process.env.LUCKY_SPIN_HMAC_SECRET;
  const campaignCode = process.env.LUCKY_SPIN_CAMPAIGN_CODE || "LUCKY88";

  if (!apiKey || !hmacSecret) {
    const res = apiError(
      "LUCKY_SPIN_NOT_CONFIGURED",
      "Chưa cấu hình LUCKY_SPIN_API_KEY/LUCKY_SPIN_HMAC_SECRET trên server — xem .env.example",
      500,
    );
    Object.entries(headers).forEach(([k, v]) => res.headers.set(k, v));
    return res;
  }

  let parsedBody: unknown;
  try {
    parsedBody = await req.json();
  } catch {
    const res = apiError("VALIDATION_ERROR", "Body không phải JSON hợp lệ", 422);
    Object.entries(headers).forEach(([k, v]) => res.headers.set(k, v));
    return res;
  }

  const parsed = bodySchema.safeParse(parsedBody);
  if (!parsed.success) {
    const res = apiError("VALIDATION_ERROR", parsed.error.message, 422);
    Object.entries(headers).forEach(([k, v]) => res.headers.set(k, v));
    return res;
  }

  const rawBody = JSON.stringify({
    campaign_code: campaignCode,
    phone: parsed.data.phone.trim(),
    customer_name: parsed.data.name.trim(),
  });
  const timestamp = Date.now().toString();
  const signature = signPayload(hmacSecret, timestamp, rawBody);

  const upstream = await fetch(new URL("/api/v1/issue", req.nextUrl.origin), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "x-timestamp": timestamp,
      "x-signature": signature,
    },
    body: rawBody,
  });

  const json = await upstream.json().catch(() => null);
  return Response.json(json, { status: upstream.status, headers });
}
