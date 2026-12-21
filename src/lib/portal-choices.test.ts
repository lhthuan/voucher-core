import { describe, expect, it, vi } from "vitest";
import { loadChoicePages } from "./portal-choices";

describe("loadChoicePages", () => {
  it("tải đủ các trang để campaign cũ không biến mất khỏi danh sách chọn", async () => {
    const loadPage = vi.fn(async (offset: number) => offset === 0 ? ["A", "B"] : offset === 2 ? ["C"] : []);
    expect(await loadChoicePages(loadPage, 2)).toEqual(["A", "B", "C"]);
    expect(loadPage.mock.calls.map(([offset]) => offset)).toEqual([0, 2]);
  });

  it("báo lỗi thay vì coi dữ liệu mới tải một phần là đầy đủ", async () => {
    const loadPage = vi.fn(async (offset: number) => {
      if (offset === 0) return ["A", "B"];
      throw new Error("Không tải được trang tiếp theo");
    });
    await expect(loadChoicePages(loadPage, 2)).rejects.toThrow("Không tải được trang tiếp theo");
  });
});
