import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CampaignSelect } from "./campaign-select";
import type { CampaignChoice } from "@/lib/portal-choices";

const campaigns: CampaignChoice[] = [
  { id: "c1", code: "CP-2026", name: "Đổi điểm", status: "approved", type: "ctkm", distributionMode: "direct" },
];

describe("CampaignSelect", () => {
  it("hiển thị tên, mã và trạng thái, đồng thời giữ campaign được chọn từ trang chi tiết", () => {
    const html = renderToStaticMarkup(<CampaignSelect value="CP-2026" onChange={() => {}} campaigns={campaigns} loading={false} error="" onRetry={() => {}} />);
    expect(html).toContain("Đổi điểm — CP-2026 (Đã duyệt)");
    expect(html).toContain('value="CP-2026" selected');
  });

  it("thông báo khi campaign được chọn không tồn tại trong danh sách", () => {
    const html = renderToStaticMarkup(<CampaignSelect value="UNKNOWN" onChange={() => {}} campaigns={campaigns} loading={false} error="" onRetry={() => {}} />);
    expect(html).toContain("không tìm thấy trong danh sách");
    expect(html).toContain("Hãy chọn lại trước khi tiếp tục");
  });

  it("khóa chọn khi chưa tải được danh sách", () => {
    const html = renderToStaticMarkup(<CampaignSelect value="" onChange={() => {}} campaigns={[]} loading={true} error="" onRetry={() => {}} />);
    expect(html).toContain("Đang tải campaign");
    expect(html).toContain("disabled");
  });
});
