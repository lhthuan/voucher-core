"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { adminFetch, ApiError, getUser } from "@/lib/admin-portal-client";
import { FileUploadImport } from "@/components/file-upload-import";
import { type ParsedRow } from "@/lib/portal-file-import";
import { startOfDayVNIso, endOfDayVNIso } from "@/lib/format-datetime";
import { useBranchChoices } from "@/lib/portal-choices";
import { BranchTargetSelect } from "@/components/branch-target-select";

type DistributionMode = "direct" | "branch_pool" | "weighted_random";

interface WizardCampaign {
  id: string;
  code: string;
  name: string;
  type: string;
  distributionMode: DistributionMode;
}

const STEP_LABELS = [
  "Thông tin cơ bản",
  "Kiểu phát hành",
  "Mệnh giá / đầu mã",
  "Rule loại trừ",
  "HSD",
  "Phạm vi chi nhánh",
  "Xem lại",
];

function Stepper({ step, onJump }: { step: number; onJump: (s: number) => void }) {
  return (
    <div className="stepper">
      {STEP_LABELS.map((label, i) => {
        const n = i + 1;
        const state = n === step ? "current" : n < step ? "done" : "locked";
        return (
          <div
            key={n}
            className={`stepper-item ${state}`}
            onClick={() => state === "done" && onJump(n)}
            title={state === "done" ? "Quay lại bước này" : undefined}
          >
            <span className="num">{n}</span>
            {label}
          </div>
        );
      })}
    </div>
  );
}

export default function NewCampaignWizardPage() {
  const [step, setStep] = useState(1);
  const [campaign, setCampaign] = useState<WizardCampaign | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="page">
      <Link href="/portal/campaigns">&larr; Campaigns</Link>
      <h1 style={{ marginTop: 12 }}>Tạo campaign mới</h1>
      <p className="subtitle">
        Đi theo từng bước để tránh khởi tạo thiếu/sai — mỗi bước lưu ngay, có thể quay lại bước trước nhưng không bấm
        tắt được bước sau khi chưa hoàn thành bước hiện tại.
      </p>

      <Stepper step={step} onJump={setStep} />
      {error && <div className="alert alert-error" style={{ whiteSpace: "pre-line" }}>{error}</div>}

      {step === 1 && (
        <Step1Basics
          onDone={(c) => {
            setCampaign(c);
            setError(null);
            setStep(2);
          }}
          onError={setError}
        />
      )}
      {step === 2 && campaign && (
        <Step2Mode
          campaign={campaign}
          onDone={(mode) => {
            setCampaign({ ...campaign, distributionMode: mode });
            setError(null);
            setStep(3);
          }}
          onBack={() => setStep(1)}
          onError={setError}
        />
      )}
      {step === 3 && campaign && (
        <Step3Tiers campaign={campaign} onNext={() => setStep(4)} onBack={() => setStep(2)} onError={setError} />
      )}
      {step === 4 && campaign && (
        <Step4RuleSet campaign={campaign} onNext={() => setStep(5)} onBack={() => setStep(3)} onError={setError} />
      )}
      {step === 5 && campaign && (
        <Step5Validity campaign={campaign} onNext={() => setStep(6)} onBack={() => setStep(4)} onError={setError} />
      )}
      {step === 6 && campaign && (
        <Step6BranchScope campaign={campaign} onNext={() => setStep(7)} onBack={() => setStep(5)} onError={setError} />
      )}
      {step === 7 && campaign && <Step7Review campaign={campaign} onBack={() => setStep(6)} />}
    </div>
  );
}

function Step1Basics({ onDone, onError }: { onDone: (c: WizardCampaign) => void; onError: (msg: string) => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [type, setType] = useState("ctkm");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [quotaTotal, setQuotaTotal] = useState("");
  const [maxPerCustomer, setMaxPerCustomer] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    onError("");
    try {
      const data = await adminFetch<{ id: string; code: string; name: string; type: string; distributionMode: DistributionMode }>(
        "/api/v1/campaigns",
        {
          method: "POST",
          body: JSON.stringify({
            code,
            name,
            type,
            starts_at: startOfDayVNIso(startsAt),
            ends_at: endOfDayVNIso(endsAt),
            quota_total: quotaTotal ? Number(quotaTotal) : undefined,
            max_per_customer: maxPerCustomer ? Number(maxPerCustomer) : undefined,
          }),
        },
      );
      onDone({ id: data.id, code: data.code, name: data.name, type: data.type, distributionMode: data.distributionMode ?? "direct" });
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Tạo campaign thất bại");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card" onSubmit={handleSubmit}>
      <h2>Bước 1: Thông tin cơ bản</h2>
      <div className="field-row">
        <div className="field">
          <label>Code</label>
          <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="LUCKYSPIN-2026-08" />
        </div>
        <div className="field">
          <label>Tên</label>
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Lucky Spin tháng 8" />
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label>Loại</label>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="birthday">Sinh nhật (birthday)</option>
            <option value="game">Trò chơi (game)</option>
            <option value="event">Sự kiện (event)</option>
            <option value="ctkm">Chương trình khuyến mãi (ctkm)</option>
          </select>
        </div>
        <div className="field">
          <label>Quota tổng (để trống = không giới hạn)</label>
          <input type="number" min={1} value={quotaTotal} onChange={(e) => setQuotaTotal(e.target.value)} />
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label>Bắt đầu</label>
          <input type="date" required value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          <p className="hint">Tự hiểu là 00:00:00 giờ VN ngày này.</p>
        </div>
        <div className="field">
          <label>Kết thúc</label>
          <input type="date" required value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
          <p className="hint">Tự hiểu là 23:59:59 giờ VN ngày này.</p>
        </div>
      </div>
      <div className="field" style={{ maxWidth: 340 }}>
        <label>Tối đa mã/SĐT (để trống = 1)</label>
        <input type="number" min={1} value={maxPerCustomer} onChange={(e) => setMaxPerCustomer(e.target.value)} />
        <p className="hint">Áp dụng khi cấp voucher qua API /issue cho loại game, event hoặc ctkm.</p>
      </div>
      <div style={{ background: "var(--bg)", borderRadius: 8, padding: "14px 16px", marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Chọn loại chương trình như thế nào?</h3>
        <p className="hint">Chọn theo mục đích chính của chương trình; cách phát voucher sẽ được chọn ở bước tiếp theo.</p>
        <ul style={{ paddingLeft: 20, marginBottom: 8 }}>
          <li><strong>Sinh nhật (birthday):</strong> tặng voucher cho khách nhân dịp sinh nhật. Ví dụ: gửi quà sinh nhật trong tháng.</li>
          <li><strong>Trò chơi (game):</strong> tặng voucher khi khách tham gia trò chơi. Ví dụ: quay vòng quay may mắn để nhận mã.</li>
          <li><strong>Sự kiện (event):</strong> tặng voucher gắn với một sự kiện. Ví dụ: khách nhận mã khi tham dự ngày hội.</li>
          <li><strong>Chương trình khuyến mãi (ctkm):</strong> các chương trình ưu đãi khác. Ví dụ: đổi điểm CarePoint lấy voucher hoặc tặng mã theo đợt.</li>
        </ul>
        <p className="hint" style={{ marginBottom: 0 }}>
          Loại sinh nhật không dùng API cấp mã /issue; khi gửi voucher sinh nhật qua hệ thống mà chưa có hạn dùng,
          hệ thống mặc định hạn 7 ngày từ lúc gửi. Các loại còn lại có thể dùng /issue.
        </p>
      </div>
      <button className="btn" type="submit" disabled={saving}>
        {saving ? "Đang tạo..." : "Tạo & tiếp tục"}
      </button>
    </form>
  );
}

function Step2Mode({
  campaign,
  onDone,
  onBack,
  onError,
}: {
  campaign: WizardCampaign;
  onDone: (mode: DistributionMode) => void;
  onBack: () => void;
  onError: (msg: string) => void;
}) {
  const [mode, setMode] = useState<DistributionMode>(campaign.distributionMode);
  const [requireCustomerId, setRequireCustomerId] = useState(false);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    onError("");
    try {
      await adminFetch(`/api/v1/campaigns/${campaign.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          distribution_mode: mode,
          mode_config: mode === "branch_pool" ? { requireCustomerIdAtClaim: requireCustomerId } : {},
        }),
      });
      onDone(mode);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Lưu kiểu phát hành thất bại");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card" onSubmit={handleSubmit}>
      <h2>Bước 2: Kiểu phát hành</h2>
      <p className="hint">
        Chọn cách voucher đến tay khách hàng. Nếu có trò chơi hoặc quay thưởng, hãy xác định thêm ai chọn mệnh giá:
        hệ thống trò chơi hay hệ thống voucher này.
      </p>
      <div className="stack" style={{ gap: 16 }}>
        <label className="row" style={{ alignItems: "flex-start", gap: 8 }}>
          <input type="radio" name="mode" checked={mode === "direct"} onChange={() => setMode("direct")} />
          <span>
            <strong>Trực tiếp</strong>
            <br />
            Chọn khi mã có sẵn từ ERP hoặc một hệ thống khác đã quyết định voucher khách sẽ nhận. Cũng dùng lựa chọn
            này nếu trò chơi tự chọn mệnh giá trúng thưởng và yêu cầu hệ thống lấy mã theo mệnh giá đó.
            <br />
            <span className="hint">Ví dụ: khách đổi điểm CarePoint lấy voucher có mệnh giá do ERP xác định.</span>
          </span>
        </label>
        <label className="row" style={{ alignItems: "flex-start", gap: 8 }}>
          <input type="radio" name="mode" checked={mode === "branch_pool"} onChange={() => setMode("branch_pool")} />
          <span>
            <strong>Theo cụm chi nhánh</strong>
            <br />
            Chọn khi bạn muốn chia một lô mã cho một hoặc nhiều chi nhánh; chi nhánh lấy mã từ lô được giao khi bán hàng.
            <br />
            <span className="hint">Ví dụ: cấp 500 mã cho một nhóm nhà thuốc để nhân viên phát tại quầy.</span>
          </span>
        </label>
        {mode === "branch_pool" && (
          <label className="row" style={{ marginLeft: 24, gap: 6, alignItems: "flex-start" }}>
            <input type="checkbox" checked={requireCustomerId} onChange={(e) => setRequireCustomerId(e.target.checked)} />
            <span>Bắt buộc nhập mã khách hàng hoặc số điện thoại khi chi nhánh lấy mã. Để trống nếu có thể phát cho khách vãng lai.</span>
          </label>
        )}
        <label className="row" style={{ alignItems: "flex-start", gap: 8 }}>
          <input type="radio" name="mode" checked={mode === "weighted_random"} onChange={() => setMode("weighted_random")} />
          <span>
            <strong>Quay số theo tỷ lệ</strong>
            <br />
            Chọn khi hệ thống voucher này tự chọn mệnh giá trúng thưởng. Bạn sẽ nhập tỷ trọng cho từng nhóm mã ở bước 3.
            Khi một nhóm hết mã, hệ thống sẽ tính lại tỷ lệ cho các nhóm còn mã.
            <br />
            <span className="hint">Ví dụ: cấu hình hai nhóm có tỷ trọng 30 và 70 để hệ thống chọn thưởng theo tỷ lệ 30% và 70% khi cả hai nhóm còn mã.</span>
          </span>
        </label>
      </div>
      <p className="hint" style={{ marginTop: 16 }}>
        <strong>Chưa chắc chọn mục nào?</strong> Với chương trình đổi điểm có mã từ ERP, chọn <strong>Trực tiếp</strong>.
        Với trò chơi, hỏi người phụ trách trò chơi: nếu trò chơi tự chọn mệnh giá thì chọn <strong>Trực tiếp</strong>;
        nếu muốn hệ thống voucher chọn theo tỷ lệ thì chọn <strong>Quay số theo tỷ lệ</strong>.
      </p>
      <div className="row" style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          ← Quay lại
        </button>
        <button className="btn" type="submit" disabled={saving}>
          {saving ? "Đang lưu..." : "Lưu & tiếp tục"}
        </button>
      </div>
    </form>
  );
}

type TierMode = "generate" | "import";

interface TierRow {
  codePrefix: string;
  denomination: string;
  quantity: string;
  requiresCustomerId: boolean;
  oddsWeight: string;
  minBasketValue: string;
}

interface SavedTier {
  codePrefix: string;
  denomination: number;
  quantityTotal: number;
  generatedCount: number;
  remaining: number;
  oddsWeight: number | null;
  requiresCustomerId: boolean;
}

function emptyTierRow(): TierRow {
  return { codePrefix: "", denomination: "", quantity: "", requiresCustomerId: false, oddsWeight: "", minBasketValue: "" };
}

function Step3Tiers({
  campaign,
  onNext,
  onBack,
  onError,
}: {
  campaign: WizardCampaign;
  onNext: () => void;
  onBack: () => void;
  onError: (msg: string) => void;
}) {
  const isWeighted = campaign.distributionMode === "weighted_random";
  // Cách thêm áp dụng cho các dòng đang khai báo trong lần lưu này.
  const [tierMode, setTierMode] = useState<TierMode>("generate");
  const [rows, setRows] = useState<TierRow[]>([emptyTierRow()]);
  const [savedTiers, setSavedTiers] = useState<SavedTier[]>([]);
  const [loadingTiers, setLoadingTiers] = useState(true);
  const [tiersLoadError, setTiersLoadError] = useState(false);
  const [tiersReloadKey, setTiersReloadKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const [erpBatchRef, setErpBatchRef] = useState("");
  const [importRows, setImportRows] = useState<Array<{ code: string; denomination: string; customerId: string }>>([]);
  const [importResult, setImportResult] = useState<{ importedCount: number; skipped: Array<{ code: string; reason: string }>; idempotentReplay: boolean } | null>(
    null,
  );
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");

  useEffect(() => {
    let active = true;
    adminFetch<{ tiers: SavedTier[] }>(`/api/v1/campaigns/${campaign.id}/prize-tiers`)
      .then((data) => { if (active) setSavedTiers(data.tiers); })
      .catch(() => { if (active) setTiersLoadError(true); })
      .finally(() => { if (active) setLoadingTiers(false); });
    return () => { active = false; };
  }, [campaign.id, tiersReloadKey]);

  function updateRow(i: number, patch: Partial<TierRow>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  function handleChangeTierMode(next: TierMode) {
    setTierMode(next);
    // Đổi chế độ giữa chừng dễ gây hiểu nhầm dữ liệu import cũ vẫn còn hiệu
    // lực — dọn sạch khối import khi rời khỏi chế độ "import".
    if (next === "generate") {
      setImportRows([]);
      setImportResult(null);
      setImportError("");
      setErpBatchRef("");
    }
  }

  const hasUnsavedRowData = rows.some(
    (r) => r.codePrefix.trim() || r.denomination.trim() || r.quantity.trim() || r.minBasketValue.trim() || r.oddsWeight.trim() || r.requiresCustomerId,
  );

  function handleContinue() {
    if (loadingTiers || tiersLoadError) {
      onError("Không thể kiểm tra các nhóm mã đã lưu. Vui lòng tải lại danh sách trước khi tiếp tục.");
      return;
    }
    if (isWeighted && savedTiers.length === 0) {
      onError("Campaign quay số cần ít nhất một nhóm mã có tỷ trọng trước khi tiếp tục.");
      return;
    }
    if (isWeighted && savedTiers.some((tier) => !tier.oddsWeight)) {
      onError("Một số nhóm chưa có tỷ trọng. Hãy cập nhật tỷ trọng ở trang chi tiết campaign trước khi sử dụng quay số.");
      return;
    }
    if (hasUnsavedRowData) {
      const proceed = window.confirm(
        'Bạn đã nhập dữ liệu ở bảng mệnh giá/đầu mã nhưng CHƯA bấm "Lưu mệnh giá" — nếu tiếp tục, dữ liệu vừa nhập sẽ bị MẤT (không tự lưu). Vẫn tiếp tục?',
      );
      if (!proceed) return;
    }
    if (importRows.length > 0 && !window.confirm("Danh sách mã đã chọn chưa được import. Nếu tiếp tục, bạn sẽ cần chọn lại file. Vẫn tiếp tục?")) return;
    onNext();
  }

  async function handleSubmitTiers(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    onError("");
    try {
      await adminFetch<{ outcomes: Array<{ codePrefix: string; requested: number; generated: number }> }>(
        `/api/v1/campaigns/${campaign.id}/prize-tiers`,
        {
          method: "POST",
          body: JSON.stringify({
            tiers: rows.map((r) => ({
              code_prefix: r.codePrefix.trim().toUpperCase(),
              denomination: Number(r.denomination),
              // Chế độ "import" KHÔNG tự sinh mã nào — luôn gửi quantity=0,
              // mã thật mang lên ở bước 3b bên dưới.
              quantity: tierMode === "generate" ? Number(r.quantity) : 0,
              ...(tierMode === "import" ? { requires_customer_id: r.requiresCustomerId } : {}),
              ...(isWeighted && r.oddsWeight ? { odds_weight: Number(r.oddsWeight) } : {}),
              ...(r.minBasketValue ? { min_basket_value: Number(r.minBasketValue) } : {}),
            })),
          }),
        },
      );
      setRows([emptyTierRow()]);
      try {
        const data = await adminFetch<{ tiers: SavedTier[] }>(`/api/v1/campaigns/${campaign.id}/prize-tiers`);
        setSavedTiers(data.tiers);
        setTiersLoadError(false);
      } catch {
        setTiersLoadError(true);
        onError("Đã lưu nhóm mã nhưng không tải lại được danh sách. Vui lòng tải lại danh sách để kiểm tra trước khi tiếp tục.");
      }
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Khai báo mệnh giá thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  function handleImportFileRows(parsed: ParsedRow[]) {
    const errors: string[] = [];
    const rows = parsed.map((r, i) => {
      const code = (r.code ?? "").trim();
      const denomination = (r.denomination ?? "").trim();
      const customerId = (r.customer_id ?? "").trim();
      if (!code) errors.push(`Dòng dữ liệu ${i + 1}: thiếu mã voucher.`);
      if (!/^[1-9]\d*$/.test(denomination) || !Number.isSafeInteger(Number(denomination))) {
        errors.push(`Dòng dữ liệu ${i + 1}: mệnh giá phải là số nguyên dương, không có dấu phân cách.`);
      }
      return { code, denomination, customerId };
    });
    if (errors.length) {
      setImportRows([]);
      setImportError(`Chưa dùng file. Hãy sửa các dòng sau:\n${errors.join("\n")}`);
      return false;
    }
    setImportError("");
    onError("");
    setImportRows(rows);
    return true;
  }

  async function handleImport(e: FormEvent) {
    e.preventDefault();
    setImporting(true);
    onError("");
    setImportError("");
    try {
      const data = await adminFetch<{ importedCount: number; skipped: Array<{ code: string; reason: string }>; idempotentReplay: boolean }>(
        "/api/v1/batches/import",
        {
          method: "POST",
          body: JSON.stringify({
            erp_batch_ref: erpBatchRef.trim(),
            strict: true,
            vouchers: importRows.map((r) => ({
              code: r.code.trim(),
              denomination: Number(r.denomination),
              campaign_code: campaign.code,
              ...(r.customerId.trim() ? { customer_id: r.customerId.trim() } : {}),
            })),
          }),
        },
      );
      setImportResult(data);
      setImportRows([]);
      setErpBatchRef("");
      setLoadingTiers(true);
      setTiersReloadKey((key) => key + 1);
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : "Import thất bại");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="stack">
      <form className="card" onSubmit={handleSubmitTiers}>
        <h2>Bước 3: Mệnh giá / đầu mã</h2>
        <p className="hint">
          Khai báo giá trị voucher và phần đầu của mã để phân biệt từng nhóm. Ví dụ: mã bắt đầu bằng{" "}
          <span className="mono">DD38-</span> có mệnh giá 38.000đ, còn <span className="mono">DD68-</span> có mệnh giá 68.000đ.
        </p>
        <p className="hint">
          <strong>Khi nào có thể bỏ qua?</strong> Nếu campaign không quay số theo tỷ lệ, chỉ có một mệnh giá và không cần chia nhóm mã,
          bạn có thể bấm &quot;Tiếp tục&quot; và khai &quot;Mệnh giá mặc định&quot; tại trang chi tiết campaign để cấp phát sau.
        </p>
        <div className="field" style={{ maxWidth: 420 }}>
          <label>1. Chọn cách thêm nhóm mã</label>
          <select value={tierMode} onChange={(e) => handleChangeTierMode(e.target.value as TierMode)}>
            <option value="generate">Tự sinh mã — hệ thống tạo mã mới</option>
            <option value="import">Import mã có sẵn — tải mã từ ERP lên</option>
          </select>
        </div>
        {tierMode === "generate" ? (
          <p className="hint">
            Chọn cách này nếu bạn chưa có mã. Nhập số lượng cần tạo ở mỗi dòng; khi lưu, hệ thống thêm 5 ký tự chữ và số
            ngẫu nhiên sau đầu mã. Ví dụ: <span className="mono">DD38-</span> → <span className="mono">DD38-7K2QX</span>.
          </p>
        ) : (
          <p className="hint">
            Chọn cách này nếu ERP đã có sẵn mã. Trước tiên khai báo và lưu đầu mã cùng mệnh giá bên dưới; sau đó tải
            danh sách mã lên ở bước 3b. Mỗi mã trong file phải bắt đầu bằng một trong các đầu mã đã lưu, và mệnh giá
            trong file phải khớp với nhóm đó. Mã đã gắn khách hàng được lưu để tra cứu theo mã khách và không đưa vào
            kho phát mã tự động.
          </p>
        )}
        <p className="hint">
          <strong>2. Điền một dòng cho mỗi nhóm mã.</strong> Ví dụ, nhập đầu mã <span className="mono">DD38-</span> và
          mệnh giá <span className="mono">38000</span> cho voucher 38.000đ. Bấm &quot;+ Thêm mệnh giá&quot; nếu có nhóm khác.
        </p>
        {tierMode === "import" && (
          <p className="hint">
            <strong>Bắt buộc mã khách hàng:</strong> chỉ tích nếu mỗi mã trong nhóm đã được gán cho một khách cụ thể.
            Khi đó, dòng tương ứng trong file phải có <span className="mono">customer_id</span>; dòng thiếu sẽ làm cả file không được import.
          </p>
        )}
        {isWeighted && (
          <p className="hint">
            <strong>Tỷ trọng %</strong>: tỷ lệ % mệnh giá này được chọn khi quay ngẫu nhiên — vd 3 mệnh giá tỷ trọng
            30/40/30 nghĩa là ~30%/40%/30% số lượt quay trúng đúng mệnh giá tương ứng (không cần tổng đúng 100, Core
            tự tính theo tỷ lệ tương đối). <strong>Game gọi API xin mã (POST /api/v1/issue) KHÔNG được truyền tham số
            mệnh giá (denomination)</strong> cho campaign quay ngẫu nhiên — Core tự chọn mệnh giá theo đúng tỷ trọng
            đã khai ở đây, game tự truyền mệnh giá sẽ bị từ chối.
          </p>
        )}
        <p className="hint">
          <strong>Bill tối thiểu</strong> là giá trị hóa đơn tối thiểu của nhóm mã, có thể để trống. Ví dụ: nhập 200000
          cho hóa đơn từ 200.000đ. Thông tin này <strong>chỉ để tra cứu/báo cáo</strong>; API kiểm tra và sử dụng voucher
          hiện không tự kiểm tra điều kiện này.
        </p>
        {loadingTiers ? <p className="hint">Đang tải các nhóm đã lưu...</p> : tiersLoadError ? (
          <div className="alert alert-error">
            Không tải được các nhóm đã lưu. {" "}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setLoadingTiers(true); setTiersLoadError(false); setTiersReloadKey((key) => key + 1); }}>Tải lại danh sách</button>
          </div>
        ) : savedTiers.length > 0 ? (
          <div style={{ overflowX: "auto", marginBottom: 16 }}>
            <strong>Nhóm mã đã lưu</strong>
            <table>
              <thead><tr><th>Đầu mã</th><th>Mệnh giá</th><th>Tổng số mã</th><th>Trạng thái IMPORTED</th>{isWeighted && <th>Tỷ trọng</th>}</tr></thead>
              <tbody>{savedTiers.map((tier) => (
                <tr key={tier.codePrefix}><td className="mono">{tier.codePrefix}</td><td>{tier.denomination.toLocaleString("vi-VN")}đ</td><td>{tier.generatedCount}</td><td>{tier.remaining}</td>{isWeighted && <td>{tier.oddsWeight ?? "Chưa khai"}</td>}</tr>
              ))}</tbody>
            </table>
            <p className="hint">Mã IMPORTED đã gắn khách hàng được lưu để tra cứu và không được rút từ kho cấp phát tự động.</p>
          </div>
        ) : <p className="hint">Chưa có nhóm mã nào được lưu.</p>}
        <div className="stack">
          {rows.map((row, i) => (
            <div key={i} className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
              <div className="field" style={{ flex: 1, minWidth: 100, marginBottom: 0 }}>
                <label>Đầu mã (prefix)</label>
                <input value={row.codePrefix} onChange={(e) => updateRow(i, { codePrefix: e.target.value })} placeholder="DD38-" required />
              </div>
              <div className="field" style={{ width: 140, marginBottom: 0 }}>
                <label>Mệnh giá (VND)</label>
                <input type="number" min={1} value={row.denomination} onChange={(e) => updateRow(i, { denomination: e.target.value })} required />
              </div>
              {tierMode === "generate" && (
                <div className="field" style={{ width: 110, marginBottom: 0 }}>
                  <label>Số lượng</label>
                  <input
                    type="number"
                    min={1}
                    value={row.quantity}
                    onChange={(e) => updateRow(i, { quantity: e.target.value })}
                    placeholder="vd 500"
                    required
                  />
                </div>
              )}
              <div className="field" style={{ width: 140, marginBottom: 0 }}>
                <label>Bill tối thiểu</label>
                <input
                  type="number"
                  min={0}
                  value={row.minBasketValue}
                  onChange={(e) => updateRow(i, { minBasketValue: e.target.value })}
                  placeholder="vd 200000"
                />
              </div>
              {isWeighted && (
                <div className="field" style={{ width: 110, marginBottom: 0 }}>
                  <label>Tỷ trọng %</label>
                  <input type="number" min={1} value={row.oddsWeight} onChange={(e) => updateRow(i, { oddsWeight: e.target.value })} placeholder="vd 30" required />
                </div>
              )}
              {tierMode === "import" && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
                    <input type="checkbox" checked={row.requiresCustomerId} onChange={(e) => updateRow(i, { requiresCustomerId: e.target.checked })} />
                    Bắt buộc mã khách hàng
                  </label>
                </div>
              )}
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
          <button className="btn btn-secondary" type="submit" disabled={submitting || loadingTiers || tiersLoadError}>
            {submitting ? "Đang lưu..." : "Lưu mệnh giá"}
          </button>
        </div>
        <p className="hint" style={{ marginTop: 12 }}>
          <strong>3.</strong> Bấm <strong>Lưu mệnh giá</strong> sau khi nhập xong các dòng.
          {tierMode === "import" ? " Sau đó tiếp tục với bước 3b bên dưới." : " Hệ thống sẽ tạo mã theo số lượng đã nhập."}
        </p>
      </form>

      {tierMode === "import" && (
        <form className="card" onSubmit={handleImport}>
          <h2>Bước 3b: Import mã có sẵn từ ERP (Excel/CSV)</h2>
          <p className="hint">
            Sau khi lưu đầu mã ở trên, thực hiện lần lượt:
          </p>
          <ol className="hint" style={{ paddingLeft: 20 }}>
            <li>Nhập mã lô theo ngày tạo mã trên ERP. Mỗi lô cần một mã riêng; mã lô đã dùng sẽ bị từ chối.</li>
            <li>Tải file mẫu, thay dòng ví dụ bằng danh sách mã của bạn rồi chọn file .csv hoặc .xlsx để tải lên.</li>
            <li>Kiểm tra bảng xem trước, bấm <strong>Dùng các dòng này</strong>, rồi bấm <strong>Import</strong>.</li>
          </ol>
          <p className="hint">
            Trong file, <span className="mono">code</span> là <strong>mã voucher đầy đủ</strong> và{" "}
            <span className="mono">denomination</span> là mệnh giá bằng đồng; cả hai đều bắt buộc. <strong>Không cần
            cột prefix riêng</strong> vì đầu mã đã nằm trong cột <span className="mono">code</span>.
          </p>
          <p className="hint">
            Ví dụ: nếu đã lưu <span className="mono">DD38-</span> = 38.000đ và <span className="mono">DD68-</span> =
            68.000đ, file có thể chứa <span className="mono">DD38-00001</span> với mệnh giá <span className="mono">38000</span>{" "}
            và <span className="mono">DD68-00001</span> với mệnh giá <span className="mono">68000</span>. Mã không
            bắt đầu bằng một đầu mã đã lưu hoặc có mệnh giá không khớp sẽ khiến cả file bị từ chối.
          </p>
          <p className="hint">
            Cột <span className="mono">customer_id</span> chỉ bắt buộc với nhóm đã tích &quot;Bắt buộc mã khách hàng&quot;.
            ERP quản lý hiệu lực của các mã đã gắn khách hàng. Nếu có bất kỳ dòng nào sai, cả file sẽ không được import.
            Trong Excel, hãy định dạng mã voucher và mã khách hàng là văn bản để giữ các số 0 ở đầu.
          </p>
          {importError && <div className="alert alert-error" style={{ whiteSpace: "pre-line" }}>{importError}</div>}
          {importResult && (
            <div className={importResult.skipped.length || importResult.idempotentReplay ? "alert alert-error" : "alert alert-ok"}>
              {importResult.idempotentReplay
                ? `Mã lô này đã được import trước đó (${importResult.importedCount} mã). Lần này không import thêm mã nào.`
                : `Đã import ${importResult.importedCount} mã${importResult.skipped.length > 0 ? `, bỏ qua ${importResult.skipped.length}` : ""}.`}
              {importResult.skipped.length > 0 && (
                <ul>
                  {importResult.skipped.map((item, i) => <li key={`${item.code}-${i}`}><span className="mono">{item.code}</span>: {({ DUPLICATE_IN_PAYLOAD: "Mã bị lặp trong file", CODE_ALREADY_EXISTS: "Mã đã tồn tại", PREFIX_NOT_DECLARED: "Chưa khai báo đầu mã", MISSING_REQUIRED_CUSTOMER_ID: "Thiếu mã khách hàng" } as Record<string, string>)[item.reason] ?? item.reason}</li>)}
                </ul>
              )}
            </div>
          )}
          <div className="field" style={{ maxWidth: 320 }}>
            <label>Lô mã theo ngày tạo trên ERP</label>
            <input value={erpBatchRef} onChange={(e) => setErpBatchRef(e.target.value)} placeholder="ERP-20261221-01" />
            <p className="hint">Nhập mã để nhận diện nhóm voucher được tạo cùng ngày trên ERP. Ví dụ: ERP-20261221-01 cho lô tạo ngày 21/12/2026. Nếu một ngày có nhiều lô, dùng số cuối khác nhau: -01, -02...</p>
          </div>
          <FileUploadImport
            requiredColumns={["code", "denomination"]}
            templateHeaders={["code", "denomination", "customer_id"]}
            templateSample={[[`${savedTiers[0]?.codePrefix ?? "DD38-"}00001`, String(savedTiers[0]?.denomination ?? 38000), savedTiers[0]?.requiresCustomerId ? "KH001" : ""]]}
            templateFilename="mau-import-ma-co-san.csv"
            onUse={handleImportFileRows}
            onReset={() => { setImportRows([]); setImportResult(null); setImportError(""); }}
          />
          <button className="btn btn-secondary" type="submit" disabled={importing || loadingTiers || tiersLoadError || savedTiers.length === 0 || importRows.length === 0 || !erpBatchRef.trim()} style={{ marginTop: 12 }}>
            {importing ? "Đang import..." : `Import ${importRows.length} dòng`}
          </button>
        </form>
      )}

      <p className="hint">
        Đã nhập dữ liệu vào bảng mệnh giá phía trên? Nhớ bấm <strong>&quot;Lưu mệnh giá&quot;</strong> trước — bấm
        &quot;Tiếp tục&quot; khi chưa lưu sẽ hỏi lại vì dữ liệu chưa lưu sẽ bị mất.
      </p>
      <div className="row">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          ← Quay lại
        </button>
        <button type="button" className="btn" onClick={handleContinue}>
          Tiếp tục →
        </button>
      </div>
    </div>
  );
}

interface RuleSet {
  id: string;
  version: number;
  excludedCategories: string[];
  excludedBrands: string[];
  active: boolean;
}

function Step4RuleSet({
  campaign,
  onNext,
  onBack,
  onError,
}: {
  campaign: WizardCampaign;
  onNext: () => void;
  onBack: () => void;
  onError: (msg: string) => void;
}) {
  const [ruleSets, setRuleSets] = useState<RuleSet[]>([]);
  const [selected, setSelected] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    adminFetch<{ ruleSets: RuleSet[] }>("/api/v1/eligibility-rule-sets")
      .then((data) => setRuleSets(data.ruleSets))
      .catch(() => {});
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    onError("");
    try {
      if (selected) {
        await adminFetch(`/api/v1/campaigns/${campaign.id}`, {
          method: "PATCH",
          body: JSON.stringify({ rule_set_id: selected }),
        });
      }
      onNext();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Lưu rule loại trừ thất bại");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card" onSubmit={handleSubmit}>
      <h2>Bước 4: Rule loại trừ</h2>
      <div className="field" style={{ maxWidth: 420 }}>
        <label>Rule set áp dụng</label>
        <select value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Không áp dụng</option>
          {ruleSets.map((rs) => (
            <option key={rs.id} value={rs.id}>
              v{rs.version}
              {rs.active ? " (đang active)" : ""} — loại trừ {rs.excludedCategories.length} ngành hàng, {rs.excludedBrands.length} nhãn
            </option>
          ))}
        </select>
        <p className="hint">
          Quản lý rule set ở trang <Link href="/portal/rule-sets">Rule loại trừ</Link>.
        </p>
      </div>
      <div className="row" style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          ← Quay lại
        </button>
        <button className="btn" type="submit" disabled={saving}>
          {saving ? "Đang lưu..." : "Tiếp tục"}
        </button>
      </div>
    </form>
  );
}

function Step5Validity({
  campaign,
  onNext,
  onBack,
  onError,
}: {
  campaign: WizardCampaign;
  onNext: () => void;
  onBack: () => void;
  onError: (msg: string) => void;
}) {
  const [days, setDays] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    onError("");
    try {
      if (days) {
        await adminFetch(`/api/v1/campaigns/${campaign.id}`, {
          method: "PATCH",
          body: JSON.stringify({ default_validity_days: Number(days) }),
        });
      }
      onNext();
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Lưu HSD thất bại");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card" onSubmit={handleSubmit}>
      <h2>Bước 5: Hạn sử dụng mặc định</h2>
      <p className="hint">
        Số ngày kể từ lúc phát — dùng cho voucher rút qua POST /issue hoặc POST /branches/claim. Với mã ERP đã gắn
        khách hàng, hiệu lực được quản lý tại ERP.
      </p>
      <div className="field" style={{ maxWidth: 260 }}>
        <label>Số ngày</label>
        <input type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} placeholder="vd 7" />
      </div>
      <div className="row" style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          ← Quay lại
        </button>
        <button className="btn" type="submit" disabled={saving}>
          {saving ? "Đang lưu..." : "Tiếp tục"}
        </button>
      </div>
    </form>
  );
}

function Step6BranchScope(props: {
  campaign: WizardCampaign;
  onNext: () => void;
  onBack: () => void;
  onError: (msg: string) => void;
}) {
  if (props.campaign.distributionMode !== "branch_pool") {
    return (
      <div className="card">
        <h2>Bước 6: Phạm vi chi nhánh</h2>
        <p className="hint">Campaign này không dùng kiểu phát hành theo cụm chi nhánh. Bạn có thể tiếp tục sang bước xem lại.</p>
        <div className="row" style={{ marginTop: 16 }}>
          <button type="button" className="btn btn-secondary" onClick={props.onBack}>← Quay lại</button>
          <button type="button" className="btn" onClick={props.onNext}>Tiếp tục →</button>
        </div>
      </div>
    );
  }
  return <Step6BranchPool {...props} />;
}

function Step6BranchPool({
  campaign,
  onNext,
  onBack,
  onError,
}: {
  campaign: WizardCampaign;
  onNext: () => void;
  onBack: () => void;
  onError: (msg: string) => void;
}) {
  const branches = useBranchChoices();
  const [tiers, setTiers] = useState<Array<{ id: string; codePrefix: string; denomination: number }>>([]);
  const [loadingTiers, setLoadingTiers] = useState(true);
  const [tiersError, setTiersError] = useState(false);
  const [tiersReloadKey, setTiersReloadKey] = useState(0);
  const [codePrefix, setCodePrefix] = useState("");
  const [quantity, setQuantity] = useState("");
  const [amName, setAmName] = useState("");
  const [targetMode, setTargetMode] = useState<"am" | "branches">("am");
  const [branchCodes, setBranchCodes] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [allocated, setAllocated] = useState<{ branchCodes: string[]; allocated: number } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    adminFetch<{ tiers: Array<{ id: string; codePrefix: string; denomination: number }> }>(`/api/v1/campaigns/${campaign.id}/prize-tiers`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setTiers(data.tiers); })
      .catch(() => { if (!controller.signal.aborted) setTiersError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoadingTiers(false); });
    return () => controller.abort();
  }, [campaign.id, tiersReloadKey]);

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
    onError("");
    try {
      const data = await adminFetch<{ branchCodes: string[]; allocated: number }>(`/api/v1/campaigns/${campaign.id}/branch-lots`, {
        method: "POST",
        body: JSON.stringify({
          code_prefix: codePrefix.trim().toUpperCase(),
          quantity: Number(quantity),
          ...(targetMode === "am" ? { am_name: amName } : { branch_codes: branchCodes }),
        }),
      });
      setAllocated(data);
      setCodePrefix("");
      setQuantity("");
      setAmName("");
      setBranchCodes([]);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Cấp lô thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="stack">
      <form className="card" onSubmit={handleSubmit}>
        <h2>Bước 6: Cấp lô cho cụm chi nhánh</h2>
        <p className="hint">
          Lấy mã từ pool đã khai ở bước 3, gán cho 1 cụm chi nhánh (theo AM quản lý hoặc chỉ định thẳng mã chi nhánh).
          Có thể cấp nhiều lô cho nhiều cụm khác nhau — lặp lại form này.
        </p>
        {allocated && (
          <div className="alert alert-ok">
            Đã cấp {allocated.allocated} mã cho {allocated.branchCodes.length} chi nhánh: {allocated.branchCodes.join(", ")}
          </div>
        )}
        <div className="field-row">
          <div className="field">
            <label htmlFor="wizard-branch-prefix">Chọn nhóm mã đã khai báo ở bước 3</label>
            <select id="wizard-branch-prefix" value={codePrefix} onChange={(e) => setCodePrefix(e.target.value)} disabled={loadingTiers || tiersError} required>
              <option value="">{loadingTiers ? "Đang tải nhóm mã..." : "— Chọn đầu mã và mệnh giá —"}</option>
              {tiers.map((tier) => <option key={tier.id} value={tier.codePrefix}>{tier.codePrefix} — {tier.denomination.toLocaleString("vi-VN")}đ</option>)}
            </select>
            {tiersError && <p className="hint">Không tải được nhóm mã. <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setLoadingTiers(true); setTiersError(false); setTiersReloadKey((key) => key + 1); }}>Thử lại</button></p>}
            {!loadingTiers && !tiersError && tiers.length === 0 && <p className="hint">Hãy quay lại bước 3 để khai báo nhóm mã trước.</p>}
          </div>
          <div className="field">
            <label>Số lượng</label>
            <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
          </div>
        </div>
        <BranchTargetSelect name="wizard-branch-target" branches={branches.items} loading={branches.loading} error={branches.error} onRetry={branches.reload} mode={targetMode} onModeChange={setTargetMode} amName={amName} onAmChange={setAmName} branchCodes={branchCodes} onBranchesChange={setBranchCodes} />
        <button className="btn btn-secondary" type="submit" disabled={submitting || loadingTiers || tiersError || branches.loading || !!branches.error}>
          {submitting ? "Đang cấp..." : "Cấp lô"}
        </button>
      </form>
      <div className="row">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          ← Quay lại
        </button>
        <button type="button" className="btn" onClick={onNext}>
          Tiếp tục →
        </button>
      </div>
    </div>
  );
}

function Step7Review({ campaign, onBack }: { campaign: WizardCampaign; onBack: () => void }) {
  const user = getUser();
  return (
    <div className="card">
      <h2>Bước 7: Xem lại & hoàn tất</h2>
      <p>
        Đã tạo campaign <span className="mono">{campaign.code}</span> — <strong>{campaign.name}</strong>, kiểu phát
        hành <span className="badge badge-active">{campaign.distributionMode}</span>.
      </p>
      <p className="hint">
        Campaign đang ở trạng thái <span className="mono">draft</span>. Cần role admin{" "}
        {user?.role === "admin" ? "(bạn có quyền)" : "khác người tạo"} bấm &quot;Duyệt campaign&quot; ở trang chi tiết
        trước khi phát hành thật.
      </p>
      <div className="row" style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          ← Quay lại
        </button>
        <Link className="btn" href={`/portal/campaigns/${campaign.id}`}>
          Xem chi tiết campaign
        </Link>
      </div>
    </div>
  );
}
