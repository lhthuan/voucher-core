// Helper thuần dùng chung cho các endpoint sync master-data từ ERP (ngoài
// SPEC gốc, quyết định 2026-07-14): danh mục ngành hàng, SKU. Dedup theo
// key trong cùng 1 payload — bản ghi xuất hiện SAU đè bản ghi trước (ERP
// export mới nhất được ưu tiên).
export function dedupByKey<T>(items: readonly T[], keyFn: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of items) map.set(keyFn(item), item);
  return [...map.values()];
}
