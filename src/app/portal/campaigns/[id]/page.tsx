"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { adminFetch, ApiError, getUser } from "@/lib/admin-portal-client";
import { toDateOnlyValue, startOfDayVNIso, endOfDayVNIso } from "@/lib/format-datetime";
import { CampaignReportView, type CampaignReport } from "@/components/campaign-report-view";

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
  const [prizeTiers, setPrizeTiers] = useState<PrizeTier[]>([]);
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
    } catch {
      // báo cáo có thể chưa có dữ liệu — bỏ qua lỗi, không chặn trang
    }
  }

  async function loadPrizeTiers() {
    try {
      const data = await adminFetch<{ tiers: PrizeTier[] }>(`/api/v1/campaigns/${id}/prize-tiers`);
      setPrizeTiers(data.tiers);
    } catch {
      // campaign chưa khai báo tier nào — bỏ qua lỗi, không chặn trang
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

      <ConfigCard campaign={campaign} onSaved={() => { setNotice("Đã lưu cấu hình."); load(); }} onError={setError} />

      {campaign.distributionMode === "direct" && (
        <AllocateCard campaign={campaign} onError={setError} onNotice={setNotice} />
      )}

      <PrizeTiersCard
        campaign={campaign}
        tiers={prizeTiers}
        onError={setError}
        onNotice={setNotice}
        onGenerated={loadPrizeTiers}
      />

      {campaign.distributionMode === "branch_pool" && (
        <BranchLotsCard campaign={campaign} lots={branchLots} onError={setError} onNotice={setNotice} onAllocated={loadBranchLots} />
      )}

      {report && (
        <div className="card">
          <div className="card-header">
            <h2 style={{ margin: 0 }}>Báo cáo</h2>
            <Link href={`/portal/reports?campaign_id=${campaign.id}`} className="btn btn-secondary btn-sm">
              Mở ở trang Báo cáo
            </Link>
          </div>
          <CampaignReportView report={report} filenamePrefix={`bao-cao-${campaign.code}`} />
        </div>
      )}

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
    <div className="card">
      <h2>Cấu hình</h2>
      <form onSubmit={handleSubmit}>
        <div className="field-row">
          <div className="field">
            <label>Tên campaign</label>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label>Quota tổng</label>
            <input type="number" min={1} value={quotaTotal} onChange={(e) => setQuotaTotal(e.target.value)} placeholder="Không giới hạn" />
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
            <p className="hint">{isDraft ? "Còn draft nên sửa được." : "Đã duyệt/chạy — khoá lại, không sửa được nữa."}</p>
          </div>
          <div className="field">
            <label>Kết thúc (23:59:59 giờ VN)</label>
            <input type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label>Mệnh giá mặc định (VND)</label>
            <input type="number" min={1} value={defaultDenomination} onChange={(e) => setDefaultDenomination(e.target.value)} placeholder="vd 50000" />
            <p className="hint">Bắt buộc để dùng Allocate hoặc Issue (game/event) nhánh 1 mệnh giá.</p>
          </div>
          <div className="field">
            <label>HSD mặc định (số ngày)</label>
            <input type="number" min={1} value={defaultValidityDays} onChange={(e) => setDefaultValidityDays(e.target.value)} placeholder="vd 7" />
            <p className="hint">Dùng cho POST /issue (game/event).</p>
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label>ZNS template ID</label>
            <input value={znsTemplateId} onChange={(e) => setZnsTemplateId(e.target.value)} placeholder="mã template Zalo thật" />
          </div>
          <div className="field">
            <label>SMS template ID</label>
            <input value={smsTemplateId} onChange={(e) => setSmsTemplateId(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label>Game Rule (luật chơi cho POST /issue)</label>
          <select value={gameRuleId} onChange={(e) => setGameRuleId(e.target.value)}>
            <option value="">Không dùng Game Rule</option>
            {gameRules.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {!r.active ? " (đang tắt)" : ""}
              </option>
            ))}
          </select>
          <p className="hint">
            Gắn rule sẽ <strong>ghi đè hoàn toàn</strong> giới hạn <span className="mono">max_per_customer</span> của
            campaign này và velocity-limit hệ thống (3 mã/SĐT/ngày) — số lượt/ngày, số lượt toàn chương trình sẽ do{" "}
            <a href="/portal/game-rules">Game Rule</a> quyết định thay thế. Không chọn thì giữ nguyên hành vi cũ.
          </p>
        </div>
        <div className="field">
          <label>Thuộc tính khách hàng tuỳ chọn muốn thu thập (phân tách bởi dấu phẩy)</label>
          <input
            value={customerExtraFields}
            onChange={(e) => setCustomerExtraFields(e.target.value)}
            placeholder="vd date_of_birth, gender, address"
          />
          <p className="hint">
            Chỉ là GỢI Ý cho bên gọi <span className="mono">POST /api/v1/issue</span> biết nên gửi field gì vào{" "}
            <span className="mono">customer_extra</span> — KHÔNG validate cứng, caller vẫn gửi được field khác hoặc
            bỏ trống. SĐT và tên khách hàng LUÔN bắt buộc, không cần khai ở đây.
          </p>
        </div>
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
    <div className="card">
      <h2>Allocate theo segment CRM</h2>
      <p className="hint">
        Cấp voucher HÀNG LOẠT cho 1 nhóm khách hàng đã đồng bộ từ CRM (trang{" "}
        <a href="/portal/customer-segments">Segment CRM</a>, upload trước theo tier/rfm_segment) — khác với import mã
        có sẵn từ ERP hay game/chi nhánh tự xin mã. Mỗi khách khớp điều kiện lọc bên dưới được Core{" "}
        <strong>tự sinh 1 mã riêng</strong> (mệnh giá lấy từ &quot;Mệnh giá mặc định&quot; ở khối Cấu hình phía trên,
        mã dạng <span className="mono">{campaign.code}-{"{mã KH}"}</span>), voucher tạo ra ở trạng thái{" "}
        <span className="mono">ALLOCATED</span> — <strong>CHƯA gửi ZNS/SMS</strong>, cần qua trang{" "}
        <a href="/portal/dispatch">Gửi ZNS/SMS</a> riêng để gửi cho khách. Gọi lại nhiều lần cho cùng segment không
        tạo trùng mã (tự động idempotent).
      </p>
      {!canAllocate && <p className="hint">Campaign phải ở trạng thái approved/running mới allocate được.</p>}
      {user?.role !== "admin" && <p className="hint">Chỉ role admin được allocate.</p>}
      <form onSubmit={handleAllocate} className="row" style={{ alignItems: "flex-end" }}>
        <div className="field" style={{ flex: 1, marginBottom: 0 }}>
          <label>Tier (phân tách bởi dấu phẩy)</label>
          <input value={tier} onChange={(e) => setTier(e.target.value)} placeholder="vip,vvip" />
        </div>
        <button className="btn" type="submit" disabled={running || !canAllocate || user?.role !== "admin"}>
          {running ? "Đang cấp phát..." : "Allocate"}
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
  onError,
  onNotice,
  onGenerated,
}: {
  campaign: Campaign;
  tiers: PrizeTier[];
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
  onGenerated: () => void;
}) {
  const user = getUser();
  const [rows, setRows] = useState<TierRow[]>([emptyTierRow()]);
  const [outcomes, setOutcomes] = useState<PrizeTierOutcome[] | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const canGenerate = campaign.status === "approved" || campaign.status === "running" || campaign.status === "draft";
  const isWeighted = campaign.distributionMode === "weighted_random";
  const isDirect = campaign.distributionMode === "direct";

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
    <div className="card">
      <h2>Mệnh giá / đầu mã (nhiều mệnh giá trong 1 campaign)</h2>
      <p className="hint">
        Bước khai báo mã dùng chung cho mọi loại campaign — không riêng minigame (vd Lucky Spin: 38K/68K/88K). Mỗi
        mệnh giá khai báo 1 prefix mã riêng — Core tự sinh mã ngẫu nhiên (prefix + 5 ký tự) và nạp vào pool. Nếu muốn
        dùng mã có sẵn từ ERP thay vì tự sinh, dùng &quot;Import lô ERP&quot; và chọn đúng prefix đã khai báo ở đây.{" "}
        {isWeighted && "Campaign này dùng quay số theo tỷ lệ — nhập tỷ trọng % cho từng mệnh giá."}
        {isDirect && "Campaign này là distribution_mode='direct' — nếu dùng cho game nhiều mệnh giá, mệnh giá trúng thưởng do CODE GAME của bạn tự quyết định (không phải Core), game gọi API kèm đích danh mệnh giá cần lấy."}
        {!isWeighted && !isDirect && "Chi nhánh gọi POST /api/v1/branches/claim để rút mã từ lô đã cấp — xem thêm ở card \"Cấp lô cho cụm chi nhánh\" bên dưới."}
      </p>
      {isWeighted && (
        <p className="hint">
          <strong>Tỷ trọng %</strong>: tỷ lệ % mệnh giá này được chọn khi quay ngẫu nhiên (vd 30/40/30 ≈ 30%/40%/30%
          lượt quay, không cần tổng đúng 100). Game gọi <code>POST /api/v1/issue</code>{" "}
          <strong>KHÔNG được truyền tham số mệnh giá</strong> — Core tự chọn theo đúng tỷ trọng đã khai ở đây. Bấm
          &quot;Sửa&quot; ngay trong bảng bên dưới để chỉnh lại tỷ trọng nếu phát hiện khai sai (vd khai tỷ trọng cao
          nhưng số mã còn lại quá ít) — không ảnh hưởng gì tới mã đã sinh/đã trúng trước đó, chỉ đổi xác suất cho các
          lượt quay từ lúc lưu trở đi.
        </p>
      )}
      {isDirect && (
        <p className="hint">
          Nếu dùng cho game nhiều mệnh giá: vì campaign này KHÔNG dùng quay số theo tỷ lệ, code game phải tự quyết
          định mệnh giá trúng thưởng rồi gọi <code>POST /api/v1/issue</code> kèm{" "}
          <span className="mono">denomination</span> đích danh mệnh giá đó — Core chỉ phục vụ đúng theo yêu cầu,
          không tự random hộ.
        </p>
      )}
      {user?.role !== "admin" && <p className="hint">Chỉ role admin được sinh mã (tạo voucher hàng loạt).</p>}
      <p className="hint">
        <strong>Bill tối thiểu</strong> (tuỳ chọn): giá trị hoá đơn tối thiểu RIÊNG cho mệnh giá này — chỉ lưu để tra
        cứu/báo cáo, KHÔNG tự chặn giao dịch ở validate/redeem.
      </p>

      {tiers.length > 0 && (
        <table style={{ marginBottom: 16 }}>
          <thead>
            <tr>
              <th>Prefix</th>
              <th>Mệnh giá</th>
              <th>Bill tối thiểu</th>
              <th>Đã khai báo</th>
              <th>Đã sinh</th>
              <th>Còn lại</th>
              <th>Đã trúng</th>
              <th>Đã dùng (redeem)</th>
              <th>Bắt buộc mã KH</th>
              {isWeighted && <th>Tỷ trọng %</th>}
            </tr>
          </thead>
          <tbody>
            {tiers.map((t) => (
              <tr key={t.id}>
                <td className="mono">{t.codePrefix}</td>
                <td>{fmtVnd(t.denomination)}</td>
                <td>{t.minBasketValue !== null ? fmtVnd(t.minBasketValue) : "—"}</td>
                <td>{t.quantityTotal}</td>
                <td>{t.generatedCount}</td>
                <td>
                  <span className="badge badge-active">{t.remaining}</span>
                </td>
                <td>{t.claimed}</td>
                <td>{t.redeemedCount}</td>
                <td>{t.requiresCustomerId ? "Có" : "Không"}</td>
                {isWeighted && (
                  <EditableOddsWeightCell campaignId={campaign.id} tier={t} onSaved={onGenerated} onError={onError} />
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form onSubmit={handleSubmit}>
        <div className="stack">
          {rows.map((row, i) => (
            <div key={i} className="row" style={{ alignItems: "flex-end" }}>
              <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                <label>Prefix mã</label>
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
                  <label>Tỷ trọng %</label>
                  <input
                    type="number"
                    min={1}
                    value={row.oddsWeight}
                    onChange={(e) => updateRow(i, { oddsWeight: e.target.value })}
                    placeholder="vd 30"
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
                  Bắt buộc mã KH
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
        <span className="mono">{tier.oddsWeight !== null ? `${tier.oddsWeight}%` : "—"}</span>{" "}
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
  lots,
  onError,
  onNotice,
  onAllocated,
}: {
  campaign: Campaign;
  lots: BranchLot[];
  onError: (msg: string) => void;
  onNotice: (msg: string) => void;
  onAllocated: () => void;
}) {
  const user = getUser();
  const [codePrefix, setCodePrefix] = useState("");
  const [quantity, setQuantity] = useState("");
  const [amName, setAmName] = useState("");
  const [branchCodesRaw, setBranchCodesRaw] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const branchCodes = branchCodesRaw
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      const data = await adminFetch<{ branchCodes: string[]; requested: number; allocated: number }>(
        `/api/v1/campaigns/${campaign.id}/branch-lots`,
        {
          method: "POST",
          body: JSON.stringify({
            code_prefix: codePrefix.trim().toUpperCase(),
            quantity: Number(quantity),
            ...(amName.trim() ? { am_name: amName.trim() } : {}),
            ...(branchCodes.length > 0 ? { branch_codes: branchCodes } : {}),
          }),
        },
      );
      onNotice(`Đã cấp ${data.allocated}/${data.requested} mã cho ${data.branchCodes.length} chi nhánh.`);
      setCodePrefix("");
      setQuantity("");
      setAmName("");
      setBranchCodesRaw("");
      onAllocated();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Cấp lô thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="card">
      <h2>Cấp lô cho cụm chi nhánh (Mode 2)</h2>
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
            <label>Prefix mã (đã khai báo ở trên)</label>
            <input value={codePrefix} onChange={(e) => setCodePrefix(e.target.value)} placeholder="BR38-" required />
          </div>
          <div className="field">
            <label>Số lượng</label>
            <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="100" required />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label>AM quản lý (cấp cho cả cụm)</label>
            <input value={amName} onChange={(e) => setAmName(e.target.value)} placeholder="vd AM Can Tho" />
          </div>
          <div className="field">
            <label>...hoặc mã chi nhánh (phân tách bởi dấu phẩy)</label>
            <input value={branchCodesRaw} onChange={(e) => setBranchCodesRaw(e.target.value)} placeholder="CT01,CT02" />
          </div>
        </div>
        <button className="btn" type="submit" disabled={submitting || user?.role !== "admin"}>
          {submitting ? "Đang cấp..." : "Cấp lô"}
        </button>
      </form>
    </div>
  );
}

