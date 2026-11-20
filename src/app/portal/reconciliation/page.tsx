"use client";

import { useState, type FormEvent } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { FileUploadImport } from "@/components/file-upload-import";
import type { ParsedRow } from "@/lib/portal-file-import";

interface Row {
  code: string;
  invoiceId: string;
  storeId: string;
  channel: string;
  basketTotal: string;
  appliedAmount: string;
  eligibleTotal: string;
}

type Outcome =
  | { code: string; ok: true; alreadyReconciled: boolean; rewardVoucherCode: string | null }
  | { code: string; ok: false; error: { code: string; message: string } };

function emptyRow(): Row {
  return { code: "", invoiceId: "", storeId: "", channel: "pos", basketTotal: "", appliedAmount: "", eligibleTotal: "" };
}

export default function ReconciliationPage() {
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [results, setResults] = useState<Outcome[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function updateRow(i: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  function handleFileRows(parsed: ParsedRow[]) {
    setRows(
      parsed.map((r) => ({
        code: r.code ?? "",
        invoiceId: r.invoice_id ?? "",
        storeId: r.store_id ?? "",
        channel: r.channel ?? "pos",
        basketTotal: r.basket_total ?? "",
        appliedAmount: r.applied_amount ?? "",
        eligibleTotal: r.eligible_total ?? "",
      })),
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setResults(null);
    try {
      const data = await adminFetch<{ results: Outcome[] }>("/api/v1/reconciliation/redemptions/import", {
        method: "POST",
        body: JSON.stringify({
          entries: rows.map((r) => ({
            code: r.code.trim(),
            invoice_id: r.invoiceId.trim(),
            store_id: r.storeId.trim(),
            channel: r.channel.trim(),
            basket_total: Number(r.basketTotal),
            applied_amount: Number(r.appliedAmount),
            ...(r.eligibleTotal.trim() ? { eligible_total: Number(r.eligibleTotal) } : {}),
          })),
        }),
      });
      setResults(data.results);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Đối soát thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page">
      <h1>Đối soát redemption (ERP)</h1>
      <p className="subtitle">
        Nhận báo cáo voucher đã dùng ngoài luồng /reserve+/redeem của Core (case giới thiệu khách mới — khách mới
        dùng mã ở hệ thống ngoài Core), ghi nhận REDEEMED và tự thưởng 1 voucher cùng loại cho người giới thiệu nếu
        có. Idempotent theo (mã voucher, invoice_id) — chạy lại cùng invoice không thưởng trùng.
      </p>

      <form className="card" onSubmit={handleSubmit}>
        <h2>Danh sách giao dịch</h2>
        {error && <div className="alert alert-error">{error}</div>}
        <FileUploadImport
          requiredColumns={["code", "invoice_id", "store_id", "channel", "basket_total", "applied_amount"]}
          templateHeaders={["code", "invoice_id", "store_id", "channel", "basket_total", "applied_amount", "eligible_total"]}
          templateSample={[["REF-KH0099-01", "INV-2026-0001", "S01", "pos", "150000", "50000", ""]]}
          templateFilename="mau-doi-soat-redemption.csv"
          onUse={handleFileRows}
        />
        <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>...hoặc thêm nhanh từng dòng bên dưới</p>
        <div className="stack">
          {rows.map((row, i) => (
            <div key={i} className="card" style={{ background: "var(--bg)", marginBottom: 0, padding: 14 }}>
              <div className="row" style={{ alignItems: "flex-end", flexWrap: "wrap", rowGap: 10 }}>
                <div className="field" style={{ width: 170, marginBottom: 0 }}>
                  <label>Mã voucher</label>
                  <input value={row.code} onChange={(e) => updateRow(i, { code: e.target.value })} required />
                </div>
                <div className="field" style={{ width: 150, marginBottom: 0 }}>
                  <label>Invoice ID</label>
                  <input value={row.invoiceId} onChange={(e) => updateRow(i, { invoiceId: e.target.value })} required />
                </div>
                <div className="field" style={{ width: 130, marginBottom: 0 }}>
                  <label>Store ID</label>
                  <input value={row.storeId} onChange={(e) => updateRow(i, { storeId: e.target.value })} required />
                </div>
                <div className="field" style={{ width: 110, marginBottom: 0 }}>
                  <label>Kênh</label>
                  <input value={row.channel} onChange={(e) => updateRow(i, { channel: e.target.value })} required />
                </div>
                <div className="field" style={{ width: 140, marginBottom: 0 }}>
                  <label>Basket total</label>
                  <input type="number" min={0} value={row.basketTotal} onChange={(e) => updateRow(i, { basketTotal: e.target.value })} required />
                </div>
                <div className="field" style={{ width: 140, marginBottom: 0 }}>
                  <label>Applied amount</label>
                  <input type="number" min={0} value={row.appliedAmount} onChange={(e) => updateRow(i, { appliedAmount: e.target.value })} required />
                </div>
                <div className="field" style={{ width: 140, marginBottom: 0 }}>
                  <label>Eligible total (tuỳ chọn)</label>
                  <input type="number" min={0} value={row.eligibleTotal} onChange={(e) => updateRow(i, { eligibleTotal: e.target.value })} />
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
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRows((rs) => [...rs, emptyRow()])}>
            + Thêm giao dịch
          </button>
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? "Đang đối soát..." : "Đối soát"}
          </button>
        </div>
      </form>

      {results && (
        <div className="card">
          <h2>Kết quả</h2>
          <table>
            <thead>
              <tr>
                <th>Mã</th>
                <th>Kết quả</th>
                <th>Chi tiết</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r, i) => (
                <tr key={i}>
                  <td className="mono">{r.code}</td>
                  <td>
                    <span className={`badge ${r.ok ? "badge-redeemed" : "badge-voided"}`}>{r.ok ? "REDEEMED" : r.error.code}</span>
                  </td>
                  <td className="muted">
                    {r.ok
                      ? r.alreadyReconciled
                        ? "Đã đối soát trước đó (idempotent)"
                        : r.rewardVoucherCode
                          ? `Đã thưởng người giới thiệu: ${r.rewardVoucherCode}`
                          : "Không có người giới thiệu để thưởng"
                      : r.error.message}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
