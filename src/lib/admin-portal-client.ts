"use client";
// Helper phía trình duyệt cho admin portal UI — KHÁC hoàn toàn
// authenticate-admin-request.ts (server-side verify JWT). Lưu token ở
// localStorage cho đơn giản (demo/MVP) — sản xuất thật nên cân nhắc
// httpOnly cookie để chống XSS đánh cắp token.

const TOKEN_KEY = "voucher_core_admin_token";
const USER_KEY = "voucher_core_admin_user";

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: "staff" | "admin";
}

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function getUser(): AdminUser | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AdminUser;
  } catch {
    return null;
  }
}

export function setSession(token: string, user: AdminUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// Gọi API admin đã ký JWT, tự ném ApiError nếu envelope success=false.
// Nếu request ĐANG có token (đã đăng nhập) mà server trả 401 (token hết hạn/
// không hợp lệ) — tự đăng xuất + đá về /login NGAY, không đợi user thao tác
// tiếp rồi mới thấy lỗi rải rác trên từng form. Không áp dụng cho lúc CHƯA
// đăng nhập (vd sai mật khẩu ở /login cũng trả 401 nhưng không có token sẵn
// từ trước — không được coi là "hết phiên").
export async function adminFetch<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(path, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  const json = await res.json().catch(() => null);

  if (!res.ok || !json?.success) {
    if (token && res.status === 401) {
      clearSession();
      if (typeof window !== "undefined" && window.location.pathname !== "/login") {
        window.location.href = "/login?expired=1";
      }
    }
    throw new ApiError(json?.error?.code ?? "UNKNOWN_ERROR", json?.error?.message ?? `HTTP ${res.status}`);
  }

  return json.data as T;
}
