// Chọn 1 tier theo trọng số (odds_weight) — thuần, dùng cho Mode 3 (ngoài
// SPEC gốc, quyết định 2026-07-31, phase 6 — "quay số theo tỷ lệ %").
//
// Tự động phân bổ lại tỷ lệ khi 1 tier hết hàng (quyết định đã chốt với
// user): chỉ xét các tier CÒN HÀNG (`remaining > 0`), và tổng trọng số dùng
// để random LUÔN tính lại từ đúng tập tier còn sống ở lần gọi đó — không có
// bước "renormalize" riêng vì bản chất phép tính đã tự loại tier hết hàng ra
// khỏi mẫu số mỗi lần gọi.
export interface TierState {
  codePrefix: string;
  denomination: number;
  oddsWeight: number;
  remaining: number;
}

export function pickWeightedTier(tiers: readonly TierState[], randomFn: () => number): TierState | null {
  const live = tiers.filter((t) => t.remaining > 0 && t.oddsWeight > 0);
  if (live.length === 0) return null;

  const totalWeight = live.reduce((sum, t) => sum + t.oddsWeight, 0);
  let r = randomFn() * totalWeight;
  for (const t of live) {
    if (r < t.oddsWeight) return t;
    r -= t.oddsWeight;
  }
  // Fallback cho sai số làm tròn dấu phẩy động (r có thể lỡ >= totalWeight
  // do cộng dồn) — trả về tier cuối cùng thay vì null, tránh drop 1 lượt
  // quay hợp lệ chỉ vì rounding.
  return live[live.length - 1];
}
