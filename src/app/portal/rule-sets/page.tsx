"use client";

import { useEffect, useState, type FormEvent } from "react";
import { adminFetch, ApiError, getUser } from "@/lib/admin-portal-client";
import { formatDateTimeVN as fmt } from "@/lib/format-datetime";

interface RuleSet {
  id: string;
  version: number;
  excludedCategories: string[];
  excludedBrands: string[];
  notes: string | null;
  active: boolean;
  createdAt: string;
}

export default function RuleSetsPage() {
  const user = getUser();
  const [ruleSets, setRuleSets] = useState<RuleSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await adminFetch<{ ruleSets: RuleSet[] }>("/api/v1/eligibility-rule-sets");
      setRuleSets(data.ruleSets);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không tải được danh sách");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="page">
      <h1>Eligibility rule sets</h1>
      <p className="subtitle">
        Danh mục/nhãn hàng bị loại trừ giảm trừ voucher (Thuốc, Ecogreen, Thái Minh Miền Nam, Á Âu, Nhất Nhất...) — mỗi
        lần tạo mới sẽ tự động thay thế version đang active, các version cũ vẫn giữ lại để đối chiếu.
      </p>

      {error && <div className="alert alert-error">{error}</div>}

      {user?.role === "admin" ? (
        <CreateRuleSetForm onCreated={load} />
      ) : (
        <div className="alert alert-error">Chỉ tài khoản role admin mới được tạo rule set mới.</div>
      )}

      <div className="card">
        <h2>Lịch sử version</h2>
        {loading ? (
          <p className="muted">Đang tải...</p>
        ) : ruleSets.length === 0 ? (
          <div className="empty-state">Chưa có rule set nào.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Version</th>
                <th>Trạng thái</th>
                <th>Danh mục loại trừ</th>
                <th>Nhãn hàng loại trừ</th>
                <th>Ghi chú</th>
                <th>Tạo lúc</th>
              </tr>
            </thead>
            <tbody>
              {ruleSets.map((rs) => (
                <tr key={rs.id}>
                  <td>v{rs.version}</td>
                  <td>
                    <span className={`badge ${rs.active ? "badge-active" : "badge-closed"}`}>
                      {rs.active ? "ACTIVE" : "cũ"}
                    </span>
                  </td>
                  <td>{rs.excludedCategories.join(", ") || "—"}</td>
                  <td>{rs.excludedBrands.join(", ") || "—"}</td>
                  <td className="muted">{rs.notes ?? "—"}</td>
                  <td className="muted">{fmt(rs.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function CreateRuleSetForm({ onCreated }: { onCreated: () => void }) {
  const [categories, setCategories] = useState("Thuốc kê đơn, Thuốc không kê đơn");
  const [brands, setBrands] = useState("Ecogreen, Thái Minh Miền Nam, Á Âu, Nhất Nhất");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await adminFetch("/api/v1/eligibility-rule-sets", {
        method: "POST",
        body: JSON.stringify({
          excluded_categories: categories
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          excluded_brands: brands
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          notes: notes.trim() || undefined,
        }),
      });
      setNotes("");
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Tạo rule set thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="card" onSubmit={handleSubmit}>
      <h2>Tạo version mới</h2>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="field">
        <label>Danh mục loại trừ (phân tách bởi dấu phẩy)</label>
        <input value={categories} onChange={(e) => setCategories(e.target.value)} required />
      </div>
      <div className="field">
        <label>Nhãn hàng loại trừ (phân tách bởi dấu phẩy)</label>
        <input value={brands} onChange={(e) => setBrands(e.target.value)} required />
      </div>
      <div className="field">
        <label>Ghi chú (tuỳ chọn)</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Lý do thay đổi..." />
      </div>
      <button className="btn" type="submit" disabled={submitting}>
        {submitting ? "Đang tạo..." : "Tạo version mới (tự active, version cũ tự tắt)"}
      </button>
    </form>
  );
}
