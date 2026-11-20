"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { adminFetch, ApiError, getUser } from "@/lib/admin-portal-client";
import { FileUploadImport } from "@/components/file-upload-import";
import { type ParsedRow } from "@/lib/portal-file-import";
import { toDateOnlyValue, startOfDayVNIso, endOfDayVNIso } from "@/lib/format-datetime";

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
      {error && <div className="alert alert-error">{error}</div>}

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
            <option value="birthday">birthday</option>
            <option value="game">game</option>
            <option value="event">event</option>
            <option value="ctkm">ctkm</option>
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
        <p className="hint">Chỉ áp dụng cho voucher phát qua POST /api/v1/issue (game/event).</p>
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
        Nếu campaign là game/quay số có <strong>nhiều mệnh giá</strong>: câu hỏi quan trọng nhất ở bước này là{" "}
        <strong>ai quyết định mệnh giá trúng thưởng — code game của bạn, hay hệ thống Core này?</strong> Chọn đúng 2
        lựa chọn đầu/cuối bên dưới theo câu trả lời đó.
      </p>
      <div className="stack">
        <label className="row" style={{ alignItems: "flex-start", gap: 8 }}>
          <input type="radio" name="mode" checked={mode === "direct"} onChange={() => setMode("direct")} />
          <span>
            <strong>Trực tiếp (direct)</strong> — 2 case dùng chung mode này:
            <br />
            (a) Gửi ZNS/SMS cho khách đã định danh sẵn, khách đến nhà thuốc dùng (vd SNKHT7VIP);
            <br />
            (b) <strong>Game/quay số mà CODE GAME CỦA BẠN tự quyết định mệnh giá trúng thưởng</strong> (vòng quay xử
            lý logic random ở phía game) — code game gọi API kèm{" "}
            <strong>đích danh mệnh giá</strong> vừa quyết định để lấy mã, Core chỉ phục vụ đúng yêu cầu, KHÔNG tự
            chọn hộ và <strong>không cần khai tỷ trọng</strong>.
          </span>
        </label>
        <label className="row" style={{ alignItems: "flex-start", gap: 8 }}>
          <input type="radio" name="mode" checked={mode === "branch_pool"} onChange={() => setMode("branch_pool")} />
          <span>
            <strong>Theo cụm chi nhánh (branch_pool)</strong> — cấp 1 lô mã cho cụm chi nhánh (theo AM quản lý), chi
            nhánh tự &quot;rút&quot; 1 mã qua POS khi bán hàng.
          </span>
        </label>
        {mode === "branch_pool" && (
          <label className="row" style={{ marginLeft: 24, gap: 6 }}>
            <input type="checkbox" checked={requireCustomerId} onChange={(e) => setRequireCustomerId(e.target.checked)} />
            Bắt buộc gắn mã KH/SĐT khi rút mã (mặc định: cho phép rút vô danh cho khách vãng lai)
          </label>
        )}
        <label className="row" style={{ alignItems: "flex-start", gap: 8 }}>
          <input type="radio" name="mode" checked={mode === "weighted_random"} onChange={() => setMode("weighted_random")} />
          <span>
            <strong>Quay số theo tỷ lệ (weighted_random)</strong> — dùng khi{" "}
            <strong>chính HỆ THỐNG CORE NÀY tự quyết định mệnh giá trúng thưởng</strong>: code game gọi API xin mã,
            KHÔNG kèm mệnh giá, Core tự chọn 1 trong nhiều mệnh giá theo tỷ trọng % bạn khai ở bước 3 (vd 30%/40%/30%).
            Hết mã 1 mệnh giá thì tự phân bổ lại tỷ lệ cho mệnh giá còn lại.
          </span>
        </label>
      </div>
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
  // Cách tạo mã là 1 LỰA CHỌN CHO CẢ CAMPAIGN (quyết định 2026-07-31, phản
  // hồi user: "chọn tự sinh hay import là chọn cho cả campaign, các mệnh
  // giá/prefix tuân theo 1 cách thôi") — không còn chọn riêng theo từng
  // dòng/prefix như bản trước.
  const [tierMode, setTierMode] = useState<TierMode>("generate");
  const [rows, setRows] = useState<TierRow[]>([emptyTierRow()]);
  const [savedTiers, setSavedTiers] = useState<Array<{ codePrefix: string; requested: number; generated: number }> | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [erpBatchRef, setErpBatchRef] = useState("");
  const [importRows, setImportRows] = useState<Array<{ code: string; denomination: string; customerId: string; expiresAt: string }>>([]);
  const [importResult, setImportResult] = useState<{ importedCount: number; skipped: Array<{ code: string; reason: string }> } | null>(
    null,
  );
  const [importing, setImporting] = useState(false);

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
      setErpBatchRef("");
    }
  }

  const hasUnsavedRowData = rows.some(
    (r) => r.codePrefix.trim() || r.denomination.trim() || (tierMode === "generate" && r.quantity.trim()),
  );

  function handleContinue() {
    if (hasUnsavedRowData) {
      const proceed = window.confirm(
        'Bạn đã nhập dữ liệu ở bảng mệnh giá/đầu mã nhưng CHƯA bấm "Lưu mệnh giá" — nếu tiếp tục, dữ liệu vừa nhập sẽ bị MẤT (không tự lưu). Vẫn tiếp tục?',
      );
      if (!proceed) return;
    }
    onNext();
  }

  async function handleSubmitTiers(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    onError("");
    try {
      const data = await adminFetch<{ outcomes: Array<{ codePrefix: string; requested: number; generated: number }> }>(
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
      setSavedTiers(data.outcomes);
      setRows([emptyTierRow()]);
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Khai báo mệnh giá thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  function handleImportFileRows(parsed: ParsedRow[]) {
    setImportRows(
      parsed.map((r) => ({
        code: r.code ?? "",
        denomination: r.denomination ?? "",
        customerId: r.customer_id ?? "",
        expiresAt: toDateOnlyValue(r.expires_at ?? ""),
      })),
    );
  }

  async function handleImport(e: FormEvent) {
    e.preventDefault();
    setImporting(true);
    onError("");
    try {
      const data = await adminFetch<{ importedCount: number; skipped: Array<{ code: string; reason: string }> }>(
        "/api/v1/batches/import",
        {
          method: "POST",
          body: JSON.stringify({
            erp_batch_ref: erpBatchRef.trim(),
            vouchers: importRows.map((r) => ({
              code: r.code.trim(),
              denomination: Number(r.denomination),
              campaign_code: campaign.code,
              ...(r.customerId.trim() ? { customer_id: r.customerId.trim() } : {}),
              ...(r.expiresAt ? { expires_at: endOfDayVNIso(r.expiresAt) } : {}),
            })),
          }),
        },
      );
      setImportResult(data);
      setImportRows([]);
      setErpBatchRef("");
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Import thất bại");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="stack">
      <form className="card" onSubmit={handleSubmitTiers}>
        <h2>Bước 3: Mệnh giá / đầu mã</h2>
        <p className="hint">
          Bước này CÓ THỂ bỏ qua hoàn toàn nếu campaign chỉ dùng <strong>1 mệnh giá duy nhất</strong> (không cần chia
          nhiều đầu mã) — khi đó dùng field &quot;Mệnh giá mặc định&quot; ở trang chi tiết campaign lúc cấp phát/issue,
          không cần khai gì ở đây. Chỉ dùng bước này khi campaign có <strong>NHIỀU mệnh giá</strong> ứng với nhiều đầu
          mã khác nhau (vd Lucky Spin: DD38- = 38.000đ, DD68- = 68.000đ).
        </p>
        <div className="field" style={{ maxWidth: 420 }}>
          <label>Cách tạo mã (áp dụng cho TOÀN BỘ campaign)</label>
          <select value={tierMode} onChange={(e) => handleChangeTierMode(e.target.value as TierMode)}>
            <option value="generate">Tự sinh mã — hệ thống tự random mã theo số lượng khai bên dưới</option>
            <option value="import">Import mã có sẵn — mã đã sinh sẵn từ ERP, tải file lên ở bước 3b</option>
          </select>
        </div>
        {tierMode === "generate" ? (
          <p className="hint">
            <strong>Tự sinh mã</strong>: với mỗi đầu mã (prefix) khai bên dưới, hệ thống tự tạo ngẫu nhiên{" "}
            <strong>5 ký tự chữ+số (A-Z, 0-9)</strong> gắn ngay sau prefix — vd prefix <span className="mono">DD38-</span>{" "}
            sẽ ra các mã như <span className="mono">DD38-7K2QX</span>, <span className="mono">DD38-A91ZM</span>,... Nhập
            đúng <strong>số lượng</strong> mã muốn tạo cho mỗi prefix.
          </p>
        ) : (
          <p className="hint">
            <strong>Import mã có sẵn</strong>: chỉ khai <strong>prefix + mệnh giá</strong> ở đây (không cần số lượng —
            đã ẩn khỏi form vì chế độ này không tự sinh mã). Mã thật mang lên ở khối &quot;Bước 3b&quot; bên dưới, mỗi
            dòng import phải khớp 1 prefix đã khai ở đây, khác thì bị bỏ qua.
          </p>
        )}
        {tierMode === "import" && (
          <p className="hint">
            <strong>Bắt buộc mã KH</strong>: bật lên thì mỗi dòng mã import khớp prefix này bắt buộc phải kèm mã khách
            hàng (customer_id), thiếu sẽ bị bỏ qua khi import. Dùng cho mã đã định danh sẵn cho 1 khách cụ thể (vd
            voucher sinh nhật/VIP mà ERP đã gán sẵn ai dùng mã nào).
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
          <strong>Bill tối thiểu</strong> (tuỳ chọn): giá trị hoá đơn tối thiểu RIÊNG cho mệnh giá này (vd mã 88K cần
          bill tối thiểu cao hơn mã 38K) — <strong>chỉ lưu để tra cứu/báo cáo</strong>, API validate/redeem hiện KHÔNG
          tự kiểm tra ràng buộc này.
        </p>
        {savedTiers && (
          <div className="alert alert-ok">
            Đã lưu: {savedTiers.map((t) => `${t.codePrefix} (${t.generated}/${t.requested} mã)`).join(", ")}
          </div>
        )}
        <div className="stack">
          {rows.map((row, i) => (
            <div key={i} className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
              <div className="field" style={{ flex: 1, minWidth: 100, marginBottom: 0 }}>
                <label>Prefix mã</label>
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
                  <input type="number" min={1} value={row.oddsWeight} onChange={(e) => updateRow(i, { oddsWeight: e.target.value })} placeholder="vd 30" />
                </div>
              )}
              {tierMode === "import" && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
                    <input type="checkbox" checked={row.requiresCustomerId} onChange={(e) => updateRow(i, { requiresCustomerId: e.target.checked })} />
                    Bắt buộc mã KH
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
          <button className="btn btn-secondary" type="submit" disabled={submitting}>
            {submitting ? "Đang lưu..." : "Lưu mệnh giá"}
          </button>
        </div>
      </form>

      {tierMode === "import" && (
        <form className="card" onSubmit={handleImport}>
          <h2>Bước 3b: Import mã có sẵn từ ERP (Excel/CSV)</h2>
          <p className="hint">
            Chỉ dùng được sau khi đã khai báo prefix ở bước 3 phía trên — mã import phải khớp 1 prefix đã khai, khác
            thì bị bỏ qua (PREFIX_NOT_DECLARED). Mỗi mã có thể tự mang HSD riêng (cột expires_at, chỉ cần ghi ngày —
            hệ thống tự hiểu là hạn dùng đến hết 23:59:59 ngày đó) — để trống nếu dùng HSD mặc định của campaign (khai
            ở bước 5).
          </p>
          {importResult && (
            <div className="alert alert-ok">
              Đã import {importResult.importedCount} mã{importResult.skipped.length > 0 ? `, bỏ qua ${importResult.skipped.length}` : ""}.
            </div>
          )}
          <div className="field" style={{ maxWidth: 320 }}>
            <label>Mã lô ERP (erp_batch_ref)</label>
            <input value={erpBatchRef} onChange={(e) => setErpBatchRef(e.target.value)} placeholder={`${campaign.code}-LOT1`} />
          </div>
          <FileUploadImport
            requiredColumns={["code", "denomination"]}
            templateHeaders={["code", "denomination", "customer_id", "expires_at"]}
            templateSample={[[`${campaign.code}-0001`, "38000", "", ""]]}
            templateFilename="mau-import-ma-co-san.csv"
            onUse={handleImportFileRows}
          />
          <button className="btn btn-secondary" type="submit" disabled={importing || importRows.length === 0 || !erpBatchRef.trim()} style={{ marginTop: 12 }}>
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
        Số ngày kể từ lúc phát — dùng cho voucher rút qua POST /issue hoặc POST /branches/claim. Voucher import Excel
        có thể tự mang HSD riêng (cột expires_at), field này chỉ là giá trị mặc định cho mã Core tự quản lý.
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

function Step6BranchScope({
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
  const [codePrefix, setCodePrefix] = useState("");
  const [quantity, setQuantity] = useState("");
  const [amName, setAmName] = useState("");
  const [branchCodesRaw, setBranchCodesRaw] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [allocated, setAllocated] = useState<{ branchCodes: string[]; allocated: number } | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    onError("");
    try {
      const branchCodes = branchCodesRaw.split(",").map((c) => c.trim()).filter(Boolean);
      const data = await adminFetch<{ branchCodes: string[]; allocated: number }>(`/api/v1/campaigns/${campaign.id}/branch-lots`, {
        method: "POST",
        body: JSON.stringify({
          code_prefix: codePrefix.trim().toUpperCase(),
          quantity: Number(quantity),
          ...(amName.trim() ? { am_name: amName.trim() } : {}),
          ...(branchCodes.length > 0 ? { branch_codes: branchCodes } : {}),
        }),
      });
      setAllocated(data);
      setCodePrefix("");
      setQuantity("");
      setAmName("");
      setBranchCodesRaw("");
    } catch (err) {
      onError(err instanceof ApiError ? err.message : "Cấp lô thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  if (campaign.distributionMode !== "branch_pool") {
    return (
      <div className="card">
        <h2>Bước 6: Phạm vi chi nhánh</h2>
        <p className="hint">
          Campaign này không dùng kiểu phát hành &quot;theo cụm chi nhánh&quot; — bỏ qua bước này. Voucher áp dụng cho
          mọi chi nhánh trừ khi bạn tự chỉ định <code>allowed_store_ids</code> theo từng mã lúc import Excel.
        </p>
        <div className="row" style={{ marginTop: 16 }}>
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
            <label>Prefix mã (đã khai báo ở bước 3)</label>
            <input value={codePrefix} onChange={(e) => setCodePrefix(e.target.value)} required />
          </div>
          <div className="field">
            <label>Số lượng</label>
            <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label>AM quản lý</label>
            <input value={amName} onChange={(e) => setAmName(e.target.value)} placeholder="vd AM Can Tho" />
          </div>
          <div className="field">
            <label>...hoặc mã chi nhánh (phân tách bởi dấu phẩy)</label>
            <input value={branchCodesRaw} onChange={(e) => setBranchCodesRaw(e.target.value)} placeholder="CT01,CT02" />
          </div>
        </div>
        <button className="btn btn-secondary" type="submit" disabled={submitting}>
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
