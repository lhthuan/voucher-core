"use client";

import { useEffect, useState, type FormEvent } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { FileUploadImport } from "@/components/file-upload-import";
import { exportToCsv, type ParsedRow } from "@/lib/portal-file-import";
import { formatDateTimeVN as fmtDateTime } from "@/lib/format-datetime";

interface CategoryRow {
  code: string;
  name: string;
  active: boolean;
}
interface ProductRow {
  sku: string;
  category: string;
  brand: string;
}
interface CategoryListRow {
  code: string;
  name: string;
  active: boolean;
  syncedAt: string;
}
interface ProductListRow {
  sku: string;
  category: string;
  brand: string | null;
  syncedAt: string;
}

const PAGE_SIZE = 20;

export default function CatalogPage() {
  return (
    <div className="page">
      <h1>Master data (ERP)</h1>
      <p className="subtitle">
        Đồng bộ danh mục ngành hàng và SKU→category/brand từ ERP — dữ liệu SKU/nhãn hàng phục vụ rule engine loại trừ
        giảm trừ (mục 6.1 SPEC). Upsert theo mã, chạy lại an toàn.
      </p>
      <div className="field-row">
        <CategoriesForm />
        <ProductsForm />
      </div>
    </div>
  );
}

function CategoriesForm() {
  const [rows, setRows] = useState<CategoryRow[]>([{ code: "", name: "", active: true }]);
  const [synced, setSynced] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  function updateRow(i: number, patch: Partial<CategoryRow>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  function handleFileRows(parsed: ParsedRow[]) {
    setRows(
      parsed.map((r) => ({
        code: r.code ?? "",
        name: r.name ?? "",
        active: (r.active ?? "").toLowerCase() !== "false" && r.active !== "0",
      })),
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSynced(null);
    try {
      const data = await adminFetch<{ syncedCount: number }>("/api/v1/catalog/categories/sync", {
        method: "POST",
        body: JSON.stringify({
          categories: rows.map((r) => ({ code: r.code.trim(), name: r.name.trim(), active: r.active })),
        }),
      });
      setSynced(data.syncedCount);
      setRows([{ code: "", name: "", active: true }]);
      setRefreshToken((t) => t + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Đồng bộ thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={{ flex: 1 }}>
    <form className="card" onSubmit={handleSubmit}>
      <h2>Danh mục ngành hàng</h2>
      {error && <div className="alert alert-error">{error}</div>}
      {synced !== null && <div className="alert alert-ok">Đã đồng bộ {synced} danh mục.</div>}
      <FileUploadImport
        requiredColumns={["code", "name"]}
        templateHeaders={["code", "name", "active"]}
        templateSample={[["THUOC-KE-DON", "Thuốc kê đơn", "true"]]}
        templateFilename="mau-import-danh-muc.csv"
        onUse={handleFileRows}
      />
      <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>...hoặc thêm nhanh từng dòng bên dưới</p>
      <div className="stack">
        {rows.map((row, i) => (
          <div key={i} className="row" style={{ alignItems: "flex-end" }}>
            <div className="field" style={{ flex: 1, marginBottom: 0 }}>
              <label>Mã</label>
              <input value={row.code} onChange={(e) => updateRow(i, { code: e.target.value })} required />
            </div>
            <div className="field" style={{ flex: 2, marginBottom: 0 }}>
              <label>Tên hiển thị</label>
              <input value={row.name} onChange={(e) => updateRow(i, { name: e.target.value })} required />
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
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRows((rs) => [...rs, { code: "", name: "", active: true }])}>
          + Thêm dòng
        </button>
        <button className="btn" type="submit" disabled={submitting}>
          {submitting ? "Đang đồng bộ..." : "Đồng bộ danh mục"}
        </button>
      </div>
    </form>
    <CategoryBrowseList refreshToken={refreshToken} />
    </div>
  );
}

function CategoryBrowseList({ refreshToken }: { refreshToken: number }) {
  const [rows, setRows] = useState<CategoryListRow[]>([]);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    adminFetch<{ categories: CategoryListRow[] }>(`/api/v1/catalog/categories?limit=${PAGE_SIZE}&offset=${offset}`)
      .then((data) => setRows(data.categories))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách"))
      .finally(() => setLoading(false));
  }, [offset, refreshToken]);

  return (
    <div className="card">
      <div className="card-header">
        <h2 style={{ margin: 0 }}>Đã đồng bộ</h2>
        <button
          className="btn btn-secondary btn-sm"
          disabled={rows.length === 0}
          onClick={() =>
            exportToCsv(
              rows,
              [
                { header: "code", value: (r) => r.code },
                { header: "name", value: (r) => r.name },
                { header: "active", value: (r) => (r.active ? "true" : "false") },
                { header: "synced_at", value: (r) => r.syncedAt },
              ],
              "danh-muc-nganh-hang.csv",
            )
          }
        >
          Xuất CSV
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {loading ? (
        <p className="muted">Đang tải...</p>
      ) : rows.length === 0 ? (
        <div className="empty-state">Chưa có danh mục nào.</div>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Mã</th>
                <th>Tên</th>
                <th>Trạng thái</th>
                <th>Đồng bộ lúc</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.code}>
                  <td className="mono">{c.code}</td>
                  <td>{c.name}</td>
                  <td>
                    <span className={`badge ${c.active ? "badge-active" : "badge-voided"}`}>{c.active ? "ACTIVE" : "TẮT"}</span>
                  </td>
                  <td className="muted">{fmtDateTime(c.syncedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pager">
            <span>Hiển thị {offset + 1}–{offset + rows.length}</span>
            <div className="row">
              <button className="btn btn-secondary btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>← Trước</button>
              <button className="btn btn-secondary btn-sm" disabled={rows.length < PAGE_SIZE} onClick={() => setOffset(offset + PAGE_SIZE)}>Sau →</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function ProductsForm() {
  const [rows, setRows] = useState<ProductRow[]>([{ sku: "", category: "", brand: "" }]);
  const [synced, setSynced] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  function updateRow(i: number, patch: Partial<ProductRow>) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  function handleFileRows(parsed: ParsedRow[]) {
    setRows(
      parsed.map((r) => ({
        sku: r.sku ?? "",
        category: r.category ?? "",
        brand: r.brand ?? "",
      })),
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSynced(null);
    try {
      const data = await adminFetch<{ syncedCount: number }>("/api/v1/catalog/products/sync", {
        method: "POST",
        body: JSON.stringify({
          products: rows.map((r) => ({
            sku: r.sku.trim(),
            category: r.category.trim(),
            ...(r.brand.trim() ? { brand: r.brand.trim() } : {}),
          })),
        }),
      });
      setSynced(data.syncedCount);
      setRows([{ sku: "", category: "", brand: "" }]);
      setRefreshToken((t) => t + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Đồng bộ thất bại");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={{ flex: 1 }}>
    <form className="card" onSubmit={handleSubmit}>
      <h2>SKU → category / brand</h2>
      {error && <div className="alert alert-error">{error}</div>}
      {synced !== null && <div className="alert alert-ok">Đã đồng bộ {synced} SKU.</div>}
      <FileUploadImport
        requiredColumns={["sku", "category"]}
        templateHeaders={["sku", "category", "brand"]}
        templateSample={[["SKU00123", "Thực phẩm chức năng", "Ecogreen"]]}
        templateFilename="mau-import-sku.csv"
        onUse={handleFileRows}
      />
      <p className="hint" style={{ marginTop: -6, marginBottom: 10 }}>...hoặc thêm nhanh từng dòng bên dưới</p>
      <div className="stack">
        {rows.map((row, i) => (
          <div key={i} className="row" style={{ alignItems: "flex-end" }}>
            <div className="field" style={{ flex: 1, marginBottom: 0 }}>
              <label>SKU</label>
              <input value={row.sku} onChange={(e) => updateRow(i, { sku: e.target.value })} required />
            </div>
            <div className="field" style={{ flex: 1, marginBottom: 0 }}>
              <label>Category</label>
              <input value={row.category} onChange={(e) => updateRow(i, { category: e.target.value })} required />
            </div>
            <div className="field" style={{ flex: 1, marginBottom: 0 }}>
              <label>Brand (tuỳ chọn)</label>
              <input value={row.brand} onChange={(e) => updateRow(i, { brand: e.target.value })} />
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
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRows((rs) => [...rs, { sku: "", category: "", brand: "" }])}>
          + Thêm dòng
        </button>
        <button className="btn" type="submit" disabled={submitting}>
          {submitting ? "Đang đồng bộ..." : "Đồng bộ SKU"}
        </button>
      </div>
    </form>
    <ProductBrowseList refreshToken={refreshToken} />
    </div>
  );
}

function ProductBrowseList({ refreshToken }: { refreshToken: number }) {
  const [rows, setRows] = useState<ProductListRow[]>([]);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    adminFetch<{ products: ProductListRow[] }>(`/api/v1/catalog/products?limit=${PAGE_SIZE}&offset=${offset}`)
      .then((data) => setRows(data.products))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách"))
      .finally(() => setLoading(false));
  }, [offset, refreshToken]);

  return (
    <div className="card">
      <div className="card-header">
        <h2 style={{ margin: 0 }}>Đã đồng bộ</h2>
        <button
          className="btn btn-secondary btn-sm"
          disabled={rows.length === 0}
          onClick={() =>
            exportToCsv(
              rows,
              [
                { header: "sku", value: (r) => r.sku },
                { header: "category", value: (r) => r.category },
                { header: "brand", value: (r) => r.brand },
                { header: "synced_at", value: (r) => r.syncedAt },
              ],
              "sku-catalog.csv",
            )
          }
        >
          Xuất CSV
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      {loading ? (
        <p className="muted">Đang tải...</p>
      ) : rows.length === 0 ? (
        <div className="empty-state">Chưa có SKU nào.</div>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>SKU</th>
                <th>Category</th>
                <th>Brand</th>
                <th>Đồng bộ lúc</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.sku}>
                  <td className="mono">{p.sku}</td>
                  <td>{p.category}</td>
                  <td>{p.brand ?? "—"}</td>
                  <td className="muted">{fmtDateTime(p.syncedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pager">
            <span>Hiển thị {offset + 1}–{offset + rows.length}</span>
            <div className="row">
              <button className="btn btn-secondary btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>← Trước</button>
              <button className="btn btn-secondary btn-sm" disabled={rows.length < PAGE_SIZE} onClick={() => setOffset(offset + PAGE_SIZE)}>Sau →</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
