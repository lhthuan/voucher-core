"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { adminFetch, ApiError, getUser } from "@/lib/admin-portal-client";
import { toDateOnlyValue, startOfDayVNIso, endOfDayVNIso } from "@/lib/format-datetime";
import { CampaignReportView, type CampaignReport } from "@/components/campaign-report-view";
import { useBranchChoices } from "@/lib/portal-choices";
import { BranchTargetSelect } from "@/components/branch-target-select";

interface Campaign {
  id: string;
  code: string;
  name: string;
  type: string;
  status: string;
  quotaTotal: number | null;
  startsAt: string;
  endsAt: string;
  maxPerCustomer: number | null;
  defaultDenomination: number | null;
  defaultValidityDays: number | null;
  znsTemplateId: string | null;
  smsTemplateId: string | null;
  createdBy: string | null;
  approvedBy: string | null;
  distributionMode: "direct" | "branch_pool" | "weighted_random";
  customerExtraFields: string[] | null;
  gameRuleId: string | null;
}

interface GameRuleOption {
  id: string;
  name: string;
  active: boolean;
}

type Report = CampaignReport;

type AllocateOutcome =
  | { customerId: string; ok: true; code: string }
  | { customerId: string; ok: false; error: { code: string; message: string } };

interface PrizeTier {
  id: string;
  codePrefix: string;
  denomination: number;
  quantityTotal: number;
  requiresCustomerId: boolean | null;
  oddsWeight: number | null;
  minBasketValue: number | null;
  generatedCount: number;
  remaining: number;
  claimed: number;
  redeemedCount: number;
}

interface PrizeTierOutcome {
  codePrefix: string;
  denomination: number;
  requested: number;
  generated: number;
}

interface BranchLot {
  id: string;
  codePrefix: string;
  branchCodes: string[];
  quantity: number;
  remaining: number;
  claimed: number;
  createdBy: string | null;
}

function fmtVnd(n: number | null | undefined) {
  if (n === null || n === undefined) return "—";
  return Math.round(n).toLocaleString("vi-VN") + "đ";
}

export default function CampaignDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const user = getUser();

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [reportError, setReportError] = useState(false);
  const [prizeTiers, setPrizeTiers] = useState<PrizeTier[]>([]);
  const [prizeTiersError, setPrizeTiersError] = useState(false);
  const [loadingPrizeTiers, setLoadingPrizeTiers] = useState(true);
  const [branchLots, setBranchLots] = useState<BranchLot[]>([]);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await adminFetch<Campaign>(`/api/v1/campaigns/${id}`);
      setCampaign(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không tải được campaign");
    } finally {
      setLoading(false);
    }
  }

  async function loadReport() {
    try {
      const data = await adminFetch<{ report: Report }>(`/api/v1/reports/campaign/${id}`);
      setReport(data.report);
      setReportError(false);
    } catch {
      setReportError(true);
    }
  }

  async function loadPrizeTiers() {
    setLoadingPrizeTiers(true);
    try {
      const data = await adminFetch<{ tiers: PrizeTier[] }>(`/api/v1/campaigns/${id}/prize-tiers`);
      setPrizeTiers(data.tiers);
      setPrizeTiersError(false);
    } catch {
      setPrizeTiersError(true);
    } finally {
      setLoadingPrizeTiers(false);
    }
  }

  async function loadBranchLots() {
    try {
      const data = await adminFetch<{ lots: BranchLot[] }>(`/api/v1/campaigns/${id}/branch-lots`);
      setBranchLots(data.lots);
    } catch {
      // campaign chưa cấp lô nào — bỏ qua lỗi, không chặn trang
    }
  }

  useEffect(() => {
    load();
    loadReport();
    loadPrizeTiers();
    loadBranchLots();
  }, [id]);

  async function handleApprove() {
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/v1/campaigns/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "approved" }),
      });
      setNotice("Đã duyệt campaign.");
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Duyệt thất bại");
    }
  }

  if (loading) return <div className="page">Đang tải...</div>;
  if (!campaign) return <div className="page"><div className="alert alert-error">{error ?? "Không tìm thấy campaign"}</div></div>;

  return (
    <div className="page">
      <Link href="/portal/campaigns">&larr; Campaigns</Link>
      <div className="spread" style={{ margin: "12px 0 20px" }}>
        <div>
          <h1>
            {campaign.name} <span className={`badge badge-${campaign.status}`}>{campaign.status}</span>
          </h1>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            <span className="mono">{campaign.code}</span> · loại {campaign.type} · tạo bởi {campaign.createdBy ?? "—"}
            {campaign.approvedBy ? ` · duyệt bởi ${campaign.approvedBy}` : ""}
          </p>
        </div>
        {campaign.status === "draft" && (
          <button className="btn" onClick={handleApprove} disabled={user?.role !== "admin"} title={user?.role !== "admin" ? "Cần role admin để duyệt" : ""}>
            Duyệt campaign
          </button>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-ok">{notice}</div>}

      <section className="campaign-actions" aria-label="Thao tác vận hành campaign">
        <div>
          <strong>
            {reportError ? "Không tải được số voucher" : report ? (report.totalIssued === 0 ? "Campaign chưa có voucher" : `Campaign có ${report.totalIssued.toLocaleString("vi-VN")} voucher`) : "Đang kiểm tra số voucher..."}
          </strong>
          <p className="hint">Tính tất cả mã đã gắn với campaign, gồm cả mã chưa cấp và mã đã sử dụng. Số này không tính mã trong kho chung chưa gắn campaign.</p>
        </div>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <Link className="btn" href={`/portal/batches?campaign_code=${encodeURIComponent(campaign.code)}`}>+ Nhập / bổ sung mã ERP</Link>
          <Link className="btn btn-secondary" href={`/portal/vouchers?campaign_id=${encodeURIComponent(campaign.id)}`}>Voucher &amp; lịch sử mã</Link>
          <Link className="btn btn-secondary" href={`/portal/redemptions?campaign_id=${encodeURIComponent(campaign.id)}`}>Giao dịch sử dụng</Link>
        </div>
      </section>

      <nav className="campaign-section-nav" aria-label="Các mục trong campaign">
        <a href="#cau-hinh">Cấu hình</a>
        <a href="#nhom-ma">Nhóm mã &amp; mệnh giá</a>
        {campaign.distributionMode === "direct" && <a href="#cap-theo-crm">Cấp cho nhóm khách CRM</a>}
        {campaign.distributionMode === "branch_pool" && <a href="#lo-chi-nhanh">Lô chi nhánh</a>}
        <a href="#bao-cao">Báo cáo</a>
      </nav>
      <p className="hint" style={{ marginBottom: 16 }}>
        {campaign.distributionMode === "direct"
          ? "Cách phát hành: Trực tiếp. Nếu mã đã có từ ERP, hãy nhập mã tại trang Import lô ERP."
          : campaign.distributionMode === "branch_pool"
            ? "Cách phát hành: Theo cụm chi nhánh. Chuẩn bị nhóm mã rồi cấp lô cho chi nhánh."
            : "Cách phát hành: Quay số theo tỷ lệ. Mỗi nhóm mã cần có tỷ trọng để hệ thống chọn khi quay."}
      </p>

      <ConfigCard campaign={campaign} onSaved={() => { setNotice("Đã lưu cấu hình."); load(); }} onError={setError} />

      <PrizeTiersCard
        campaign={campaign}
        tiers={prizeTiers}
        loading={loadingPrizeTiers}
        loadError={prizeTiersError}
        onError={setError}
        onNotice={setNotice}
        onGenerated={() => { loadPrizeTiers(); loadReport(); }}
        onReload={loadPrizeTiers}
      />

      {campaign.distributionMode === "direct" && (
        <AllocateCard campaign={campaign} onError={setError} onNotice={(message) => { setNotice(message); loadReport(); }} />
      )}

      {campaign.distributionMode === "branch_pool" && (
        <BranchLotsCard campaign={campaign} tiers={prizeTiers} loadingTiers={loadingPrizeTiers} tiersError={prizeTiersError} lots={branchLots} onError={setError} onNotice={setNotice} onAllocated={loadBranchLots} />
      )}

      <div className="card" id="bao-cao">
          <div className="card-header">
            <h2 style={{ margin: 0 }}>Báo cáo</h2>
            <div className="row">
              <button type="button" className="btn btn-secondary btn-sm" onClick={loadReport}>Cập nhật số liệu</button>
              <Link href={`/portal/reports?campaign_id=${campaign.id}`} className="btn btn-secondary btn-sm">Mở báo cáo chi tiết</Link>
            </div>
          </div>
          {reportError ? <div className="alert alert-error">Không tải được báo cáo. Hãy bấm “Cập nhật số liệu” để thử lại.</div>
            : report ? <CampaignReportView report={report} filenamePrefix={`bao-cao-${campaign.code}`} /> : <p className="hint">Đang tải báo cáo...</p>}
      </div>

      {user?.role === "admin" && <DangerZoneCard campaign={campaign} />}
    </div>
  );
}

function ConfigCard({
  campaign,
  onSaved,
  onError,
}: {
  campaign: Campaign;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const isDraft = campaign.status === "draft";
  const [name, setName] = useState(campaign.name);
  const [startsAt, setStartsAt] = useState(toDateOnlyValue(campaign.startsAt));
  const [endsAt, setEndsAt] = useState(toDateOnlyValue(campaign.endsAt));
  const [quotaTotal, setQuotaTotal] = useState(campaign.quotaTotal?.toString() ?? "");
  const [defaultDenomination, setDefaultDenomination] = useState(campaign.defaultDenomination?.toString() ?? "");
  const [defaultValidityDays, setDefaultValidityDays] = useState(campaign.defaultValidityDays?.toString() ?? "");
  const [znsTemplateId, setZnsTemplateId] = useState(campaign.znsTemplateId ?? "");
  const [smsTemplateId, setSmsTemplateId] = useState(campaign.smsTemplateId ?? "");
  const [customerExtraFields, setCustomerExtraFields] = useState((campaign.customerExtraFields ?? []).join(", "));
  const [gameRuleId, setGameRuleId] = useState(campaign.gameRuleId ?? "");
  const [gameRules, setGameRules] = useState<GameRuleOption[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    adminFetch<{ gameRules: GameRuleOption[] }>("/api/v1/game-rules?limit=200")
      .then((data) => setGameRules(data.gameRules))
      .catch(() => setGameRules([]));
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await adminFetch(`/api/v1/campaigns/${campaign.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: name.trim() || undefined,
          ...(isDraft && startsAt ? { starts_at: startOfDayVNIso(startsAt) } : {}),
          ends_at: endsAt ? endOfDayVNIso(endsAt) : undefined,
          quota_total: quotaTotal ? Number(quotaTotal) : undefined,
          default_denomination: defaultDenomination ? Number(defaultDenomination) : undefined,
          default_validity_days: defaultValidityDays ? Number(defaultValidityDays) : undefined,
          zns_template_id: znsTemplateId || undefined,
          sms_template_id: smsTemplateId || undefined,
          customer_extra_fields: customerExtraFields
            .split(",")
            .map((f) => f.trim())
            .filter(Boolean),
          game_rule_id: gameRuleId || null,
        }),
      });
      onSaved();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Lưu cấu hình thất bại");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card" id="cau-hinh">
      <h2>Thông tin và cấu hình</h2>
      <p className="hint">Thiết lập thời gian chương trình và giá trị mặc định khi hệ thống tự cấp mã.</p>
      <form onSubmit={handleSubmit}>
        <h3>Thông tin chung</h3>
        <div className="field-row">
          <div className="field">
            <label>Tên campaign</label>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label>Giới hạn số mã (quota)</label>
            <input type="number" min={1} value={quotaTotal} onChange={(e) => setQuotaTotal(e.target.value)} placeholder="Không giới hạn" />
            <p className="hint">Áp dụng khi cấp theo nhóm khách CRM hoặc tự tạo mã qua /issue. Không tự chặn việc import hay tạo nhóm mã.</p>
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label>Bắt đầu (00:00:00 giờ VN)</label>
            <input
              type="date"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
              disabled={!isDraft}
            />
            <p className="hint">{isDraft ? "Có thể sửa khi chương trình còn bản nháp." : "Không thể sửa ngày bắt đầu sau khi duyệt."}</p>
          </div>
          <div className="field">
            <label>Kết thúc (23:59:59 giờ VN)</label>
            <input type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          </div>
        </div>
        <h3>Giá trị mặc định khi cấp mã</h3>
        <p className="hint">Các thiết lập này dành cho những cách cấp mã do hệ thống thực hiện. Mã nhập từ ERP có mệnh giá theo file.</p>
        <div className="field-row">
          <div className="field">
            <label>Mệnh giá mặc định (VND)</label>
            <input type="number" min={1} value={defaultDenomination} onChange={(e) => setDefaultDenomination(e.target.value)} placeholder="vd 50000" />
            <p className="hint">Bắt buộc khi cấp cho nhóm khách CRM. Khi /issue tự tạo mã mà chưa cấu hình, hệ thống có thể dùng 100.000đ.</p>
          </div>
          <div className="field">
            <label>Hạn dùng mặc định sau khi cấp (số ngày)</label>
            <input type="number" min={1} value={defaultValidityDays} onChange={(e) => setDefaultValidityDays(e.target.value)} placeholder="vd 7" />
            <p className="hint">Khi /issue hoặc chi nhánh lấy mã, hệ thống tính lại hạn dùng, kể cả khi mã đã có hạn riêng. Nếu để trống, /issue dùng 1 ngày; chi nhánh không thể lấy mã.</p>
          </div>
        </div>
        <details className="campaign-details">
          <summary>Cài đặt gửi tin và tích hợp{gameRuleId ? " · Đã chọn luật chơi" : ""}</summary>
          <p className="hint">Chỉ cần mở phần này khi hệ thống gửi tin hoặc ứng dụng bên ngoài gọi API cấp mã.</p>
        <div className="field-row">
          <div className="field">
            <label>Mã mẫu tin Zalo ZNS</label>
            <input value={znsTemplateId} onChange={(e) => setZnsTemplateId(e.target.value)} placeholder="mã template Zalo thật" />
          </div>
          <div className="field">
            <label>Mã mẫu tin SMS</label>
            <input value={smsTemplateId} onChange={(e) => setSmsTemplateId(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label>Luật chơi cho ứng dụng cấp mã (/issue)</label>
          <select value={gameRuleId} onChange={(e) => setGameRuleId(e.target.value)}>
            <option value="">Không dùng luật chơi riêng</option>
            {gameRules.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {!r.active ? " (đang tắt)" : ""}
              </option>
            ))}
          </select>
          <p className="hint">
            Nếu chọn <a href="/portal/game-rules">luật chơi</a>, giới hạn lượt theo ngày và toàn chương trình của luật
            đó sẽ thay thế giới hạn cấp mã của campaign và giới hạn hệ thống 3 mã/SĐT/ngày khi gọi /issue.
          </p>
        </div>
        <div className="field">
          <label>Thông tin khách hàng gợi ý thu thập (cách nhau bằng dấu phẩy)</label>
          <input
            value={customerExtraFields}
            onChange={(e) => setCustomerExtraFields(e.target.value)}
            placeholder="vd date_of_birth, gender, address"
          />
          <p className="hint">
            Đây chỉ là gợi ý cho ứng dụng gọi /issue, không bắt buộc khách phải cung cấp. Tên và số điện thoại đã là
            thông tin bắt buộc khi gọi /issue, không cần khai lại tại đây.
          </p>
        </div>
        </details>
        <button className="btn btn-secondary" type="submit" disabled={saving}>
          {saving ? "Đang lưu..." : "Lưu cấu hình"}
        </button>
      </form>
    </div>
  );
}

const FORCE_DELETE_CONFIRM_CODE = "trungsonecm";

interface ForceDeleteSummary {
  voucherCount: number;
  eventCount: number;
  redemptionCount: number;
  tierCount: number;
  branchLotCount: number;
}

function DangerZoneCard({ campaign }: { campaign: Campaign }) {
  const [voucherCount, setVoucherCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [forceConfirmInput, setForceConfirmInput] = useState("");
  const [forceDeleting, setForceDeleting] = useState(false);

  useEffect(() => {
    // limit=1 chỉ để biết CÓ/KHÔNG có voucher nào (đủ dùng để enable/disable
    // nút) — không phải tổng số thật (GET /vouchers không trả tổng số toàn
    // bộ, chỉ trả số dòng của trang hiện tại). Server-side vẫn là nơi chặn
    // thật (xem DELETE /api/v1/campaigns/:id) nếu số này lệch do race.
    adminFetch<{ count: number }>(`/api/v1/vouchers?campaign_id=${campaign.id}&limit=1`)
      .then((data) => setVoucherCount(data.count))
      .catch(() => setVoucherCount(null));
  }, [campaign.id]);

  const canDelete = campaign.status === "draft" && voucherCount === 0;
  const forceConfirmMatches = forceConfirmInput.trim() === FORCE_DELETE_CONFIRM_CODE;

  async function handleDelete() {
    if (!window.confirm(`Xoá hẳn campaign "${campaign.name}" (${campaign.code})? Không thể hoàn tác.`)) return;
    setDeleting(true);
    setError(null);
    try {
      await adminFetch(`/api/v1/campaigns/${campaign.id}`, { method: "DELETE" });
      window.location.href = "/portal/campaigns";
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Xoá thất bại");
      setDeleting(false);
    }
  }

  async function handleForceDelete() {
    if (!forceConfirmMatches) return;
    if (
      !window.confirm(
        `XOÁ CƯỠNG CHẾ campaign "${campaign.name}" (${campaign.code})? Thao tác này xoá SẠCH toàn bộ voucher, lịch sử sự kiện, giao dịch redeem, mệnh giá/đầu mã, lô chi nhánh đã cấp — xem như campaign CHƯA TỪNG tồn tại. KHÔNG THỂ HOÀN TÁC.`,
      )
    ) {
      return;
    }
    setForceDeleting(true);
    setError(null);
    try {
      const data = await adminFetch<ForceDeleteSummary>(`/api/v1/campaigns/${campaign.id}`, {
        method: "DELETE",
        body: JSON.stringify({ confirm_code: forceConfirmInput.trim() }),
      });
      window.alert(
        `Đã xoá cưỡng chế: ${data.voucherCount} voucher, ${data.eventCount} sự kiện, ${data.redemptionCount} giao dịch redeem, ${data.tierCount} mệnh giá, ${data.branchLotCount} lô chi nhánh.`,
      );
      window.location.href = "/portal/campaigns";
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Xoá cưỡng chế thất bại");
      setForceDeleting(false);
    }
  }

  return (
    <div className="card" style={{ borderColor: "var(--danger)" }}>
      <h2>Vùng nguy hiểm</h2>
      {error && <div className="alert alert-error">{error}</div>}
      <p className="hint">
        Chỉ xoá được campaign còn <span className="mono">draft</span> VÀ chưa có voucher nào (chưa import/allocate/
        issue/sinh prize-tier) — có voucher rồi thì dùng trạng thái &quot;closed&quot; để đóng thay vì xoá, tránh mất
        lịch sử sổ cái.
      </p>
      {voucherCount !== null && voucherCount > 0 && <p className="hint">Campaign đã có voucher — không thể xoá thường.</p>}
      <button className="btn btn-danger" onClick={handleDelete} disabled={!canDelete || deleting}>
        {deleting ? "Đang xoá..." : "Xoá campaign"}
      </button>

      <div style={{ marginTop: 24, paddingTop: 16, borderTop: "1px dashed var(--danger)" }}>
        <h3 style={{ color: "var(--danger)", marginTop: 0 }}>Xoá cưỡng chế (chỉ dùng cho dữ liệu TEST)</h3>
        <p className="hint">
          Bỏ qua toàn bộ ràng buộc an toàn ở trên — xoá SẠCH mọi voucher, sự kiện, giao dịch redeem, mệnh giá/đầu mã,
          lô chi nhánh của campaign này, xem như campaign <strong>CHƯA TỪNG tồn tại</strong>. Dùng khi cần dọn sạch
          campaign TEST để làm lại từ đầu — <strong>TUYỆT ĐỐI KHÔNG dùng cho campaign đã có giao dịch thật</strong>,
          vì sẽ xoá mất lịch sử sổ cái không thể khôi phục.
        </p>
        <div className="field" style={{ maxWidth: 320 }}>
          <label>Gõ đúng mã xác nhận để mở khoá nút xoá</label>
          <input value={forceConfirmInput} onChange={(e) => setForceConfirmInput(e.target.value)} placeholder="trungsonecm" />
        </div>
        <button className="btn btn-danger" onClick={handleForceDelete} disabled={!forceConfirmMatches || forceDeleting}>
          {forceDeleting ? "Đang xoá cưỡng chế..." : "Xoá cưỡng chế TOÀN BỘ dữ liệu"}
        </button>
      </div>
    </div>
  );
}

function AllocateCard({
  campaign,
  onError,
  onNotice,
}: {
  campaign: Campaign;
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
}) {
  const user = getUser();
  const [tier, setTier] = useState("vip");
  const [outcomes, setOutcomes] = useState<AllocateOutcome[] | null>(null);
  const [running, setRunning] = useState(false);

  const canAllocate = campaign.status === "approved" || campaign.status === "running";

  async function handleAllocate(e: FormEvent) {
    e.preventDefault();
    setRunning(true);
    setOutcomes(null);
    try {
      const data = await adminFetch<{ outcomes: AllocateOutcome[]; allocatedCount: number }>(
        `/api/v1/campaigns/${campaign.id}/allocate`,
        { method: "POST", body: JSON.stringify({ tier: tier.split(",").map((t) => t.trim()).filter(Boolean) }) },
      );
      setOutcomes(data.outcomes);
      onNotice(`Đã cấp phát ${data.allocatedCount} voucher.`);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Allocate thất bại");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="card" id="cap-theo-crm">
      <h2>Cấp mã cho nhóm khách từ CRM</h2>
      <p className="hint">
        Dùng khi muốn hệ thống tạo voucher cho nhóm khách đã đồng bộ từ CRM. Nếu bạn đã có mã từ ERP, hãy dùng{" "}
        <Link href={`/portal/batches?campaign_code=${encodeURIComponent(campaign.code)}`}>Import lô ERP</Link>.
      </p>
      <details className="campaign-details">
      <summary>Chọn nhóm khách và cấp mã</summary>
      <p className="hint">
        Trước tiên, đồng bộ khách tại <Link href="/portal/customer-segments">Segment CRM</Link> và đặt mệnh giá mặc định
        trong phần cấu hình. Hệ thống tạo mã cho khách phù hợp; mã được gắn cho khách nhưng chưa gửi. Sau đó dùng trang{" "}
        <Link href="/portal/dispatch">Gửi ZNS/SMS</Link> nếu cần gửi tin.
      </p>
      {!canAllocate && <p className="hint">Cần duyệt hoặc chạy campaign trước khi cấp mã.</p>}
      {user?.role !== "admin" && <p className="hint">Chỉ quản trị viên được cấp mã cho nhóm khách.</p>}
      <form onSubmit={handleAllocate} className="row" style={{ alignItems: "flex-end" }}>
        <div className="field" style={{ flex: 1, marginBottom: 0 }}>
          <label>Nhóm khách CRM (tier, cách nhau bằng dấu phẩy)</label>
          <input value={tier} onChange={(e) => setTier(e.target.value)} placeholder="vip,vvip" />
        </div>
        <button className="btn" type="submit" disabled={running || !canAllocate || user?.role !== "admin"}>
          {running ? "Đang cấp mã..." : "Cấp mã cho nhóm khách"}
        </button>
      </form>

      {outcomes && (
        <table style={{ marginTop: 16 }}>
          <thead>
            <tr>
              <th>Khách hàng</th>
              <th>Kết quả</th>
            </tr>
          </thead>
          <tbody>
            {outcomes.map((o) => (
              <tr key={o.customerId}>
                <td className="mono">{o.customerId}</td>
                <td>
                  {o.ok ? (
                    <span className="badge badge-approved">{o.code}</span>
                  ) : (
                    <span className="badge badge-voided" title={o.error.message}>
                      {o.error.code}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      </details>
    </div>
  );
}

interface TierRow {
  codePrefix: string;
  denomination: string;
  quantity: string;
  requiresCustomerId: boolean;
  oddsWeight: string;
  minBasketValue: string;
}

function emptyTierRow(): TierRow {
  return { codePrefix: "", denomination: "", quantity: "", requiresCustomerId: false, oddsWeight: "", minBasketValue: "" };
}

function PrizeTiersCard({
  campaign,
  tiers,
  loading,
  loadError,
  onError,
  onNotice,
  onGenerated,
  onReload,
}: {
  campaign: Campaign;
  tiers: PrizeTier[];
  loading: boolean;
  loadError: boolean;
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
  onGenerated: () => void;
  onReload: () => void;
}) {
  const user = getUser();
  const [rows, setRows] = useState<TierRow[]>([emptyTierRow()]);
  const [outcomes, setOutcomes] = useState<PrizeTierOutcome[] | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const canGenerate = campaign.status === "approved" || campaign.status === "running" || campaign.status === "draft";
  const isWeighted = campaign.distributionMode === "weighted_random";

  function updateRow(i: number, patch: Partial<TierRow>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setOutcomes(null);
    try {
      const data = await adminFetch<{ outcomes: PrizeTierOutcome[] }>(`/api/v1/campaigns/${campaign.id}/prize-tiers`, {
        method: "POST",
        body: JSON.stringify({
          tiers: rows.map((r) => ({
            code_prefix: r.codePrefix.trim().toUpperCase(),
            denomination: Number(r.denomination),
            quantity: Number(r.quantity),
            requires_customer_id: r.requiresCustomerId,
            ...(isWeighted && r.oddsWeight ? { odds_weight: Number(r.oddsWeight) } : {}),
            ...(r.minBasketValue ? { min_basket_value: Number(r.minBasketValue) } : {}),
          })),
        }),
      });
      setOutcomes(data.outcomes);
      const total = data.outcomes.reduce((sum, o) => sum + o.generated, 0);
      onNotice(`Đã sinh ${total} mã cho ${data.outcomes.length} mệnh giá.`);
      setRows([emptyTierRow()]);
      onGenerated();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Khai báo mệnh giá thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="card" id="nhom-ma">
      <h2>Nhóm mã và mệnh giá</h2>
      <p className="hint">
        Mỗi nhóm có một đầu mã và mệnh giá. Ví dụ: đầu mã <span className="mono">DD38-</span> dành cho voucher 38.000đ.
        Bảng dưới đây cho biết các nhóm đã khai báo và số mã theo trạng thái.
      </p>
      {isWeighted && (
        <p className="hint">
          Với quay số theo tỷ lệ, hệ thống chọn nhóm dựa trên tỷ trọng tương đối. Ví dụ 30 và 70 tương ứng tỷ lệ 30% và
          70% khi cả hai nhóm còn mã. Bạn có thể sửa tỷ trọng cho các lượt quay sau.
        </p>
      )}
      <p className="hint">
        <strong>Có mã từ ERP hoặc cần bổ sung mã cho nhóm đã có?</strong> Vào <Link href={`/portal/batches?campaign_code=${encodeURIComponent(campaign.code)}`}>Import lô ERP</Link>.
        Mã trong file phải bắt đầu bằng một đầu mã đã khai báo; kiểm tra mệnh giá trong file khớp nhóm trước khi nhập.
      </p>

      {loading ? <p className="hint">Đang tải nhóm mã...</p> : loadError ? (
        <div className="alert alert-error">Không tải được nhóm mã. <button type="button" className="btn btn-secondary btn-sm" onClick={onReload}>Thử lại</button></div>
      ) : tiers.length > 0 ? (
        <div style={{ overflowX: "auto", marginBottom: 16 }}><table>
          <thead>
            <tr>
              <th>Đầu mã</th>
              <th>Mệnh giá</th>
              <th>Tổng mã</th>
              <th>Đã nhập / tạo</th>
              <th>Đã sử dụng</th>
              {isWeighted && <th>Tỷ trọng</th>}
            </tr>
          </thead>
          <tbody>
            {tiers.map((t) => (
              <tr key={t.id}>
                <td className="mono">{t.codePrefix}</td>
                <td>{fmtVnd(t.denomination)}</td>
                <td>{t.generatedCount}</td>
                <td>
                  <span className="badge badge-active">{t.remaining}</span>
                </td>
                <td>{t.redeemedCount}</td>
                {isWeighted && (
                  <EditableOddsWeightCell campaignId={campaign.id} tier={t} onSaved={onGenerated} onError={onError} />
                )}
              </tr>
            ))}
          </tbody>
        </table><p className="hint">“Đã nhập / tạo” là số mã đang ở trạng thái IMPORTED; có thể gồm mã đã gắn khách hoặc lô chi nhánh. “Đã sử dụng” là số mã đang ở trạng thái REDEEMED.</p>
        <details className="campaign-details">
          <summary>Xem thêm cấu hình từng nhóm</summary>
          <p className="hint">Hóa đơn tối thiểu chỉ được lưu để tra cứu và báo cáo; hệ thống chưa tự kiểm tra điều kiện này khi sử dụng voucher.</p>
          {tiers.map((tier) => (
            <p className="hint" key={tier.id}>
              <strong className="mono">{tier.codePrefix}</strong> · Số yêu cầu khi tạo nhóm: {tier.quantityTotal} ·
              Hóa đơn tối thiểu: {tier.minBasketValue !== null ? fmtVnd(tier.minBasketValue) : "không khai"} ·
              Import bắt buộc mã khách: {tier.requiresCustomerId ? "có" : "không"} · Mã ở trạng thái khác IMPORTED: {tier.claimed}
            </p>
          ))}
        </details></div>
      ) : <p className="hint">Chưa có nhóm mã nào được khai báo.</p>}

      <details className="campaign-details">
        <summary>Thêm nhóm mới và tự sinh mã</summary>
        <p className="hint">Mỗi dòng tạo một nhóm với đầu mã mới và sinh số lượng mã đã nhập. Để bổ sung mã ERP cho đầu mã đã có, dùng Import lô ERP.</p>
        <p className="hint"><strong>Bill tối thiểu</strong> chỉ được lưu để tra cứu và báo cáo; hệ thống hiện không tự kiểm tra điều kiện này khi sử dụng voucher.</p>
        {user?.role !== "admin" && <p className="hint">Chỉ quản trị viên được tạo nhóm và sinh mã.</p>}
      <form onSubmit={handleSubmit}>
        <div className="stack">
          {rows.map((row, i) => (
            <div key={i} className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
              <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                <label>Đầu mã (prefix)</label>
                <input value={row.codePrefix} onChange={(e) => updateRow(i, { codePrefix: e.target.value })} placeholder="DD38-" required />
              </div>
              <div className="field" style={{ width: 160, marginBottom: 0 }}>
                <label>Mệnh giá (VND)</label>
                <input
                  type="number"
                  min={1}
                  value={row.denomination}
                  onChange={(e) => updateRow(i, { denomination: e.target.value })}
                  placeholder="38000"
                  required
                />
              </div>
              <div className="field" style={{ width: 140, marginBottom: 0 }}>
                <label>Số lượng</label>
                <input
                  type="number"
                  min={1}
                  value={row.quantity}
                  onChange={(e) => updateRow(i, { quantity: e.target.value })}
                  placeholder="500"
                  required
                />
              </div>
              {isWeighted && (
                <div className="field" style={{ width: 120, marginBottom: 0 }}>
                  <label>Tỷ trọng</label>
                  <input
                    type="number"
                    min={1}
                    value={row.oddsWeight}
                    onChange={(e) => updateRow(i, { oddsWeight: e.target.value })}
                    placeholder="vd 30"
                    required
                  />
                </div>
              )}
              <div className="field" style={{ width: 150, marginBottom: 0 }}>
                <label>Bill tối thiểu</label>
                <input
                  type="number"
                  min={0}
                  value={row.minBasketValue}
                  onChange={(e) => updateRow(i, { minBasketValue: e.target.value })}
                  placeholder="vd 200000"
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
                  <input
                    type="checkbox"
                    checked={row.requiresCustomerId}
                    onChange={(e) => updateRow(i, { requiresCustomerId: e.target.checked })}
                  />
                  Import bắt buộc mã khách
                </label>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setRows((rs) => rs.filter((_, idx) => idx !== i))}
                disabled={rows.length === 1}
              >
                Xoá
              </button>
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRows((rs) => [...rs, emptyTierRow()])}>
            + Thêm mệnh giá
          </button>
          <button className="btn" type="submit" disabled={submitting || !canGenerate || user?.role !== "admin"}>
            {submitting ? "Đang sinh mã..." : "Sinh mã"}
          </button>
        </div>
      </form>

      {outcomes && (
        <table style={{ marginTop: 16 }}>
          <thead>
            <tr>
              <th>Prefix</th>
              <th>Mệnh giá</th>
              <th>Yêu cầu</th>
              <th>Đã sinh</th>
            </tr>
          </thead>
          <tbody>
            {outcomes.map((o, i) => (
              <tr key={i}>
                <td className="mono">{o.codePrefix}</td>
                <td>{fmtVnd(o.denomination)}</td>
                <td>{o.requested}</td>
                <td>{o.generated}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      </details>
    </div>
  );
}

// Sửa tỷ trọng quay số của 1 mệnh giá sau khi phát hiện cấu hình ban đầu sai
// (quyết định 2026-08-02) — KHÔNG ảnh hưởng gì tới mã đã sinh/đã trúng, chỉ
// đổi xác suất cho các lượt quay từ lúc lưu trở đi.
function EditableOddsWeightCell({
  campaignId,
  tier,
  onSaved,
  onError,
}: {
  campaignId: string;
  tier: PrizeTier;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(tier.oddsWeight?.toString() ?? "");
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    setSaving(true);
    try {
      await adminFetch(`/api/v1/campaigns/${campaignId}/prize-tiers/${tier.id}`, {
        method: "PATCH",
        body: JSON.stringify({ odds_weight: Number(value) }),
      });
      setEditing(false);
      onSaved();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Sửa tỷ trọng thất bại");
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <td>
        <span className="mono">{tier.oddsWeight !== null ? tier.oddsWeight : "—"}</span>{" "}
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            setValue(tier.oddsWeight?.toString() ?? "");
            setEditing(true);
          }}
        >
          Sửa
        </button>
      </td>
    );
  }

  return (
    <td>
      <div className="row" style={{ alignItems: "center", gap: 6, flexWrap: "nowrap" }}>
        <input
          type="number"
          min={1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          style={{ width: 70 }}
          autoFocus
        />
        <button type="button" className="btn btn-secondary btn-sm" onClick={handleSave} disabled={saving || !value.trim()}>
          {saving ? "..." : "Lưu"}
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(false)} disabled={saving}>
          Huỷ
        </button>
      </div>
    </td>
  );
}

function BranchLotsCard({
  campaign,
  tiers,
  loadingTiers,
  tiersError,
  lots,
  onError,
  onNotice,
  onAllocated,
}: {
  campaign: Campaign;
  tiers: PrizeTier[];
  loadingTiers: boolean;
  tiersError: boolean;
  lots: BranchLot[];
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
  onAllocated: () => void;
}) {
  const user = getUser();
  const branches = useBranchChoices();
  const [codePrefix, setCodePrefix] = useState("");
  const [quantity, setQuantity] = useState("");
  const [amName, setAmName] = useState("");
  const [targetMode, setTargetMode] = useState<"am" | "branches">("am");
  const [branchCodes, setBranchCodes] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (targetMode === "am" && (!amName || !branches.items.some((branch) => branch.amName === amName))) {
      onError("Hãy chọn AM quản lý cụm chi nhánh.");
      return;
    }
    if (targetMode === "branches" && (branchCodes.length === 0 || branchCodes.some((code) => !branches.items.some((branch) => branch.code === code)))) {
      onError("Hãy chọn các chi nhánh đang hoạt động.");
      return;
    }
    setSubmitting(true);
    try {
      const data = await adminFetch<{ branchCodes: string[]; requested: number; allocated: number }>(
        `/api/v1/campaigns/${campaign.id}/branch-lots`,
        {
          method: "POST",
          body: JSON.stringify({
            code_prefix: codePrefix.trim().toUpperCase(),
            quantity: Number(quantity),
            ...(targetMode === "am" ? { am_name: amName } : { branch_codes: branchCodes }),
          }),
        },
      );
      onNotice(`Đã cấp ${data.allocated}/${data.requested} mã cho ${data.branchCodes.length} chi nhánh.`);
      setCodePrefix("");
      setQuantity("");
      setAmName("");
      setBranchCodes([]);
      onAllocated();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Cấp lô thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="card" id="lo-chi-nhanh">
      <h2>Cấp lô cho cụm chi nhánh</h2>
      <p className="hint">
        Lấy 1 phần mã từ pool đã khai báo ở &quot;Mệnh giá / đầu mã&quot; phía trên, gán cho 1 cụm chi nhánh (theo AM
        quản lý, hoặc chỉ định thẳng danh sách mã chi nhánh). Chi nhánh sau đó tự gọi{" "}
        <code>POST /api/v1/branches/claim</code> qua POS để rút 1 mã còn trống trong lô.
      </p>
      {user?.role !== "admin" && <p className="hint">Chỉ role admin được cấp lô.</p>}

      {lots.length > 0 && (
        <table style={{ marginBottom: 16 }}>
          <thead>
            <tr>
              <th>Prefix</th>
              <th>Chi nhánh</th>
              <th>Đã cấp</th>
              <th>Còn lại</th>
              <th>Đã rút</th>
            </tr>
          </thead>
          <tbody>
            {lots.map((l) => (
              <tr key={l.id}>
                <td className="mono">{l.codePrefix}</td>
                <td className="muted">{l.branchCodes.join(", ")}</td>
                <td>{l.quantity}</td>
                <td>
                  <span className="badge badge-active">{l.remaining}</span>
                </td>
                <td>{l.claimed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form onSubmit={handleSubmit}>
        <div className="field-row">
          <div className="field">
            <label htmlFor="branch-lot-prefix">Chọn nhóm mã</label>
            <select id="branch-lot-prefix" value={codePrefix} onChange={(e) => setCodePrefix(e.target.value)} disabled={loadingTiers || tiersError} required>
              <option value="">{loadingTiers ? "Đang tải nhóm mã..." : "— Chọn đầu mã và mệnh giá —"}</option>
              {tiers.map((tier) => <option key={tier.id} value={tier.codePrefix}>{tier.codePrefix} — {fmtVnd(tier.denomination)}</option>)}
            </select>
            {!loadingTiers && !tiersError && tiers.length === 0 && <p className="hint">Hãy khai báo nhóm mã trước khi cấp lô.</p>}
            {tiersError && <p className="hint">Không tải được nhóm mã. Hãy thử lại tại mục Nhóm mã và mệnh giá.</p>}
          </div>
          <div className="field">
            <label>Số lượng</label>
            <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="100" required />
          </div>
        </div>
        <BranchTargetSelect name="branch-lot-target" branches={branches.items} loading={branches.loading} error={branches.error} onRetry={branches.reload} mode={targetMode} onModeChange={setTargetMode} amName={amName} onAmChange={setAmName} branchCodes={branchCodes} onBranchesChange={setBranchCodes} />
        <button className="btn" type="submit" disabled={submitting || user?.role !== "admin" || loadingTiers || tiersError || branches.loading || !!branches.error}>
          {submitting ? "Đang cấp..." : "Cấp lô"}
        </button>
      </form>
    </div>
  );
}

