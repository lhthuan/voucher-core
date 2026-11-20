import { describe, expect, it } from "vitest";
import { dedupByKey } from "./catalog-sync";

describe("dedupByKey", () => {
  it("giữ nguyên danh sách nếu không có key trùng", () => {
    const items = [{ code: "A", name: "Ngành A" }, { code: "B", name: "Ngành B" }];
    expect(dedupByKey(items, (i) => i.code)).toEqual(items);
  });

  it("key trùng — bản ghi xuất hiện SAU đè bản ghi trước", () => {
    const items = [
      { code: "A", name: "Ngành A cũ" },
      { code: "A", name: "Ngành A mới" },
    ];
    const result = dedupByKey(items, (i) => i.code);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Ngành A mới");
  });

  it("danh sách rỗng trả về mảng rỗng", () => {
    expect(dedupByKey([], (i: { code: string }) => i.code)).toEqual([]);
  });
});
