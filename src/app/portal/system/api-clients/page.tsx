"use client";

import { useEffect, useState, type FormEvent } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";

const ALL_SCOPES = ["import", "redeem", "issue", "report"] as const;

interface ApiClient {
  id: string;
  name: string;
  scopes: string[];
  rateLimitPerMin: number;
  active: boolean;
}

interface CreatedSecret extends ApiClient {
  apiKey: string;
  hmacSecret: string;
}

function copy(text: string) {
  navigator.clipboard?.writeText(text).catch(() => {});
}

export default function ApiClientsPage() {
  const [clients, setClients] = useState<ApiClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [created, setCreated] = useState<CreatedSecret | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await adminFetch<{ apiClients: ApiClient[] }>("/api/v1/api-clients");
      setClients(data.apiClients);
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
      <div className="spread" style={{ marginBottom: 20 }}>
        <div>
          <h1>Tích hợp API</h1>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Quản lý API key/HMAC secret cho các hệ thống gọi vào (ERP, POS, game/event)
          </p>
        </div>
        <button className="btn" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Đóng" : "+ Tạo tích hợp mới"}
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {created && (
        <div className="secret-reveal">
          <div className="secret-title">
            ⚠️ Lưu lại ngay — sẽ KHÔNG hiển thị lại lần nào nữa (tích hợp &quot;{created.name}&quot;)
          </div>
          <div className="secret-field">
            <span className="hint" style={{ width: 90, flex: "none" }}>API key</span>
            <code>{created.apiKey}</code>
            <button className="btn btn-secondary btn-sm" onClick={() => copy(created.apiKey)}>Copy</button>
          </div>
          <div className="secret-field">
            <span className="hint" style={{ width: 90, flex: "none" }}>HMAC secret</span>
            <code>{created.hmacSecret}</code>
            <button className="btn btn-secondary btn-sm" onClick={() => copy(created.hmacSecret)}>Copy</button>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={() => setCreated(null)}>Đã lưu, đóng lại</button>
        </div>
      )}

      {showForm && (
        <CreateForm
          onCreated={(c) => {
            setCreated(c);
            setShowForm(false);
            load();
          }}
        />
      )}

      <div className="card">
        {loading ? (
          <p className="muted">Đang tải...</p>
        ) : clients.length === 0 ? (
          <div className="empty-state">Chưa có tích hợp nào. Tạo tích hợp đầu tiên ở trên.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Tên</th>
                <th>Scope</th>
                <th>Rate limit</th>
                <th>Trạng thái</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {clients.map((c) =>
                editingId === c.id ? (
                  <EditRow key={c.id} client={c} onDone={() => { setEditingId(null); load(); }} onCancel={() => setEditingId(null)} />
                ) : (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>
                      {c.scopes.map((s) => (
                        <span key={s} className="badge badge-imported" style={{ marginRight: 4 }}>{s}</span>
                      ))}
                    </td>
                    <td>{c.rateLimitPerMin}/phút</td>
                    <td>
                      <span className={`badge ${c.active ? "badge-active" : "badge-voided"}`}>{c.active ? "ACTIVE" : "TẮT"}</span>
                    </td>
                    <td>
                      <button className="btn btn-secondary btn-sm" onClick={() => setEditingId(c.id)}>Sửa</button>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function CreateForm({ onCreated }: { onCreated: (c: CreatedSecret) => void }) {
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [rateLimit, setRateLimit] = useState("300");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function toggleScope(s: string) {
    setScopes((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (scopes.length === 0) {
      setError("Chọn ít nhất 1 scope");
      return;
    }
    setSaving(true);
    try {
      const data = await adminFetch<CreatedSecret>("/api/v1/api-clients", {
        method: "POST",
        body: JSON.stringify({ name, scopes, rate_limit_per_min: Number(rateLimit) }),
      });
      onCreated(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Tạo thất bại");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card" onSubmit={handleSubmit}>
      <h2>Tạo tích hợp mới</h2>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="field">
        <label>Tên hệ thống</label>
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="POS - Chi nhánh Ninh Kiều" />
      </div>
      <div className="field">
        <label>Scope được phép</label>
        <div className="row" style={{ flexWrap: "wrap", gap: 14 }}>
          {ALL_SCOPES.map((s) => (
            <label key={s} className="switch">
              <input type="checkbox" checked={scopes.includes(s)} onChange={() => toggleScope(s)} />
              {s}
            </label>
          ))}
        </div>
      </div>
      <div className="field" style={{ maxWidth: 220 }}>
        <label>Rate limit (request/phút)</label>
        <input type="number" min={1} value={rateLimit} onChange={(e) => setRateLimit(e.target.value)} />
      </div>
      <button className="btn" type="submit" disabled={saving}>
        {saving ? "Đang tạo..." : "Tạo & sinh API key"}
      </button>
    </form>
  );
}

function EditRow({ client, onDone, onCancel }: { client: ApiClient; onDone: () => void; onCancel: () => void }) {
  const [scopes, setScopes] = useState<string[]>(client.scopes);
  const [rateLimit, setRateLimit] = useState(String(client.rateLimitPerMin));
  const [active, setActive] = useState(client.active);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function toggleScope(s: string) {
    setScopes((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));
  }

  async function handleSave() {
    setError(null);
    setSaving(true);
    try {
      await adminFetch(`/api/v1/api-clients/${client.id}`, {
        method: "PATCH",
        body: JSON.stringify({ scopes, rate_limit_per_min: Number(rateLimit), active }),
      });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Lưu thất bại");
      setSaving(false);
    }
  }

  return (
    <tr>
      <td colSpan={5}>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="row" style={{ flexWrap: "wrap", gap: 16, alignItems: "center" }}>
          <strong>{client.name}</strong>
          <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
            {ALL_SCOPES.map((s) => (
              <label key={s} className="switch">
                <input type="checkbox" checked={scopes.includes(s)} onChange={() => toggleScope(s)} />
                {s}
              </label>
            ))}
          </div>
          <input
            type="number"
            min={1}
            value={rateLimit}
            onChange={(e) => setRateLimit(e.target.value)}
            style={{ width: 100, padding: "6px 8px", border: "1px solid var(--border)", borderRadius: 6 }}
          />
          <label className="switch">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            active
          </label>
          <button className="btn btn-sm" onClick={handleSave} disabled={saving}>
            {saving ? "Đang lưu..." : "Lưu"}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={onCancel}>Huỷ</button>
        </div>
      </td>
    </tr>
  );
}
