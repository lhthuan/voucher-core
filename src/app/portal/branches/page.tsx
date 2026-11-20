"use client";

import { useEffect, useState, type FormEvent } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { FileUploadImport } from "@/components/file-upload-import";
import { exportToCsv, type ParsedRow } from "@/lib/portal-file-import";

interface Row {
  code: string;
  name: string;
  phone: string;
  address: string;
  amName: string;
  amPhone: string;
}

interface Branch {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  address: string | null;
  amName: string | null;
  amPhone: string | null;
  active: boolean;
  createdAt: string;
}

const PAGE_SIZE = 20;

function emptyRow(): Row {
  return { code: "", name: "", phone: "", address: "", amName: "", amPhone: "" };
}

export default function BranchesPage() {
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [imported, setImported] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  function handleFileRows(parsed: ParsedRow[]) {
    setRows(
      parsed.map((r) => ({
        code: r.code ?? "",
        name: r.name ?? "",
        phone: r.phone ?? "",
        address: r.address ?? "",
        amName: r.am_name ?? "",
        amPhone: r.am_phone ?? "",
      })),
    );
  }

  function updateRow(i: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setImported(null);
    try {
      const data = await adminFetch<{ importedCount: number }>("/api/v1/branches/import", {
        method: "POST",
        body: JSON.stringify({
          branches: rows.map((r) => ({
            code: r.code.trim(),
            name: r.name.trim(),
            ...(r.phone.trim() ? { phone: r.phone.trim() } : {}),
            ...(r.address.trim() ? { address: r.address.trim() } : {}),
            ...(r.amName.trim() ? { am_name: r.amName.trim() } : {}),
            ...(r.amPhone.trim() ? { am_phone: r.amPhone.trim() } : {}),
          })),
        }),
      });
      setImported(data.importedCount);
      setRows([emptyRow()]);
      setRefreshToken((t) => t + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Import thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page">
      <h1>Chi nhánh</h1>
      <p className="subtitle">
        Dữ liệu nền chi nhánh (nhà thuốc) — mã, tên, SĐT, địa chỉ, AM (nhân viên quản lý) phụ trách. &quot;Cụm&quot;
        dùng khi cấp lô voucher theo AM (Mode 2) = tập hợp các chi nhánh cùng tên AM. Upsert theo mã chi nhánh — import
        lại cùng mã sẽ cập nhật đè.
      </p>

      <form className="card" onSubmit={handleSubmit}>
        <h2>Danh sách chi nhánh</h2>
        {error && <div className="alert alert-error">{error}</div>}
        {imported !== null && <div className="alert alert-ok">Đã đồng bộ {imported} chi nhánh.</div>}
        <FileUploadImport
          requiredColumns={["code", "name"]}
          templateHeaders={["code", "name", "phone", "address", "am_name", "am_phone"]}
          templateSample={[["CT01", "Nhà thuốc Cần Thơ 01", "0900000001", "123 Nguyễn Văn Cừ, Cần Thơ", "Nguyen Van AM", "0900000002"]]}
          templateFilename="mau-import-chi-nhanh.csv"
          onUse={handleFileRows}
        />
        <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>...hoặc thêm nhanh từng dòng bên dưới</p>
        <div className="stack">
          {rows.map((row, i) => (
            <div key={i} className="row" style={{ alignItems: "flex-end" }}>
              <div className="field" style={{ width: 110, marginBottom: 0 }}>
                <label>Mã</label>
                <input value={row.code} onChange={(e) => updateRow(i, { code: e.target.value })} required />
              </div>
              <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                <label>Tên</label>
                <input value={row.name} onChange={(e) => updateRow(i, { name: e.target.value })} required />
              </div>
              <div className="field" style={{ width: 130, marginBottom: 0 }}>
                <label>SĐT</label>
                <input value={row.phone} onChange={(e) => updateRow(i, { phone: e.target.value })} />
              </div>
              <div className="field" style={{ flex: 1, marginBottom: 0 }}>
                <label>Địa chỉ</label>
                <input value={row.address} onChange={(e) => updateRow(i, { address: e.target.value })} />
              </div>
              <div className="field" style={{ width: 150, marginBottom: 0 }}>
                <label>AM quản lý</label>
                <input value={row.amName} onChange={(e) => updateRow(i, { amName: e.target.value })} />
              </div>
              <div className="field" style={{ width: 130, marginBottom: 0 }}>
                <label>SĐT AM</label>
                <input value={row.amPhone} onChange={(e) => updateRow(i, { amPhone: e.target.value })} />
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
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRows((rs) => [...rs, emptyRow()])}>
            + Thêm dòng
          </button>
          <button className="btn" type="submit" disabled={submitting}>
            {submitting ? "Đang đồng bộ..." : "Đồng bộ"}
          </button>
        </div>
      </form>

      <BranchBrowseList refreshToken={refreshToken} />
    </div>
  );
}

function BranchBrowseList({ refreshToken }: { refreshToken: number }) {
  const [rows, setRows] = useState<Branch[]>([]);
  const [offset, setOffset] = useState(0);
  const [amName, setAmName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{ amName: string; phone: string; active: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [localRefresh, setLocalRefresh] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    if (amName.trim()) params.set("am_name", amName.trim());
    setLoading(true);
    setError(null);
    adminFetch<{ branches: Branch[] }>(`/api/v1/branches?${params.toString()}`)
      .then((data) => setRows(data.branches))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách"))
      .finally(() => setLoading(false));
  }, [offset, amName, refreshToken, localRefresh]);

  function startEdit(b: Branch) {
    setEditingId(b.id);
    setEditForm({ amName: b.amName ?? "", phone: b.phone ?? "", active: b.active });
  }

  async function saveEdit(id: string) {
    if (!editForm) return;
    setSaving(true);
    setError(null);
    try {
      await adminFetch(`/api/v1/branches/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          am_name: editForm.amName.trim() || undefined,
          phone: editForm.phone.trim() || undefined,
          active: editForm.active,
        }),
      });
      setEditingId(null);
      setLocalRefresh((t) => t + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Lưu thất bại");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <h2 style={{ margin: 0 }}>Danh sách chi nhánh</h2>
        <button
          className="btn btn-secondary btn-sm"
          disabled={rows.length === 0}
          onClick={() =>
            exportToCsv(
              rows,
              [
                { header: "code", value: (b) => b.code },
                { header: "name", value: (b) => b.name },
                { header: "phone", value: (b) => b.phone },
                { header: "address", value: (b) => b.address },
                { header: "am_name", value: (b) => b.amName },
                { header: "am_phone", value: (b) => b.amPhone },
                { header: "active", value: (b) => (b.active ? "true" : "false") },
              ],
              "chi-nhanh.csv",
            )
          }
        >
          Xuất CSV
        </button>
      </div>
      <div className="filter-bar">
        <div className="field">
          <label>AM quản lý</label>
          <input
            value={amName}
            onChange={(e) => {
              setOffset(0);
              setAmName(e.target.value);
            }}
            placeholder="vd Nguyen Van AM"
          />
        </div>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {loading ? (
        <p className="muted">Đang tải...</p>
      ) : rows.length === 0 ? (
        <div className="empty-state">Chưa có chi nhánh nào.</div>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Mã</th>
                <th>Tên</th>
                <th>SĐT</th>
                <th>AM quản lý</th>
                <th>Trạng thái</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) =>
                editingId === b.id && editForm ? (
                  <tr key={b.id}>
                    <td className="mono">{b.code}</td>
                    <td>{b.name}</td>
                    <td>
                      <input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
                    </td>
                    <td>
                      <input value={editForm.amName} onChange={(e) => setEditForm({ ...editForm, amName: e.target.value })} />
                    </td>
                    <td>
                      <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <input
                          type="checkbox"
                          checked={editForm.active}
                          onChange={(e) => setEditForm({ ...editForm, active: e.target.checked })}
                        />
                        Hoạt động
                      </label>
                    </td>
                    <td>
                      <div className="row">
                        <button className="btn btn-sm" disabled={saving} onClick={() => saveEdit(b.id)}>
                          Lưu
                        </button>
                        <button className="btn btn-secondary btn-sm" onClick={() => setEditingId(null)}>
                          Huỷ
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <tr key={b.id}>
                    <td className="mono">{b.code}</td>
                    <td>{b.name}</td>
                    <td>{b.phone ?? "—"}</td>
                    <td>{b.amName ?? "—"}</td>
                    <td>
                      <span className={`badge ${b.active ? "badge-active" : "badge-voided"}`}>
                        {b.active ? "Hoạt động" : "Tắt"}
                      </span>
                    </td>
                    <td>
                      <button className="btn btn-secondary btn-sm" onClick={() => startEdit(b)}>
                        Sửa
                      </button>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
          <div className="pager">
            <span>Hiển thị {offset + 1}–{offset + rows.length}</span>
            <div className="row">
              <button className="btn btn-secondary btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                ← Trước
              </button>
              <button className="btn btn-secondary btn-sm" disabled={rows.length < PAGE_SIZE} onClick={() => setOffset(offset + PAGE_SIZE)}>
                Sau →
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
