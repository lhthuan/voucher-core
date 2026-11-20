"use client";

import { useEffect, useState, type FormEvent } from "react";
import { adminFetch, ApiError, getUser } from "@/lib/admin-portal-client";
import { formatDateVN as fmtDate } from "@/lib/format-datetime";

interface AdminUserRow {
  id: string;
  email: string;
  name: string;
  role: "staff" | "admin";
  active: boolean;
  createdAt: string;
}

function copy(text: string) {
  navigator.clipboard?.writeText(text).catch(() => {});
}

export default function AdminUsersPage() {
  const me = getUser();
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [tempPassword, setTempPassword] = useState<{ email: string; password: string } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const data = await adminFetch<{ adminUsers: AdminUserRow[] }>("/api/v1/admin-users");
      setUsers(data.adminUsers);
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
          <h1>Tài khoản nhân viên</h1>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Tạo/khoá tài khoản đăng nhập admin portal — chưa có provider email nên mật khẩu tạm hiển thị 1 lần, tự
            thông báo cho nhân viên qua kênh nội bộ.
          </p>
        </div>
        <button className="btn" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Đóng" : "+ Thêm nhân viên"}
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {tempPassword && (
        <div className="secret-reveal">
          <div className="secret-title">⚠️ Mật khẩu tạm cho {tempPassword.email} — sẽ KHÔNG hiển thị lại</div>
          <div className="secret-field">
            <code>{tempPassword.password}</code>
            <button className="btn btn-secondary btn-sm" onClick={() => copy(tempPassword.password)}>Copy</button>
          </div>
          <button className="btn btn-secondary btn-sm" onClick={() => setTempPassword(null)}>Đã lưu, đóng lại</button>
        </div>
      )}

      {showForm && (
        <CreateForm
          onCreated={(u, pw) => {
            setTempPassword({ email: u.email, password: pw });
            setShowForm(false);
            load();
          }}
        />
      )}

      <div className="card">
        {loading ? (
          <p className="muted">Đang tải...</p>
        ) : users.length === 0 ? (
          <div className="empty-state">Chưa có tài khoản nào.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Email</th>
                <th>Tên</th>
                <th>Role</th>
                <th>Trạng thái</th>
                <th>Tạo lúc</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) =>
                editingId === u.id ? (
                  <EditRow
                    key={u.id}
                    user={u}
                    isSelf={u.id === me?.id}
                    onResetPassword={(pw) => setTempPassword({ email: u.email, password: pw })}
                    onDone={() => { setEditingId(null); load(); }}
                    onCancel={() => setEditingId(null)}
                  />
                ) : (
                  <tr key={u.id}>
                    <td>{u.email}</td>
                    <td>{u.name}</td>
                    <td>
                      <span className={`badge ${u.role === "admin" ? "badge-voided" : "badge-imported"}`}>{u.role}</span>
                    </td>
                    <td>
                      <span className={`badge ${u.active ? "badge-active" : "badge-voided"}`}>{u.active ? "ACTIVE" : "KHOÁ"}</span>
                    </td>
                    <td className="muted">{fmtDate(u.createdAt)}</td>
                    <td>
                      <button className="btn btn-secondary btn-sm" onClick={() => setEditingId(u.id)}>Sửa</button>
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

function CreateForm({ onCreated }: { onCreated: (u: AdminUserRow, tempPassword: string) => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<"staff" | "admin">("staff");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const data = await adminFetch<AdminUserRow & { tempPassword: string }>("/api/v1/admin-users", {
        method: "POST",
        body: JSON.stringify({ email, name, role }),
      });
      onCreated(data, data.tempPassword);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Tạo thất bại");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card" onSubmit={handleSubmit}>
      <h2>Thêm nhân viên</h2>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="field-row">
        <div className="field">
          <label>Email</label>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ten@trungson.vn" />
        </div>
        <div className="field">
          <label>Tên hiển thị</label>
          <input required value={name} onChange={(e) => setName(e.target.value)} />
        </div>
      </div>
      <div className="field" style={{ maxWidth: 220 }}>
        <label>Role</label>
        <select value={role} onChange={(e) => setRole(e.target.value as "staff" | "admin")}>
          <option value="staff">staff</option>
          <option value="admin">admin</option>
        </select>
      </div>
      <button className="btn" type="submit" disabled={saving}>
        {saving ? "Đang tạo..." : "Tạo & sinh mật khẩu tạm"}
      </button>
    </form>
  );
}

function EditRow({
  user,
  isSelf,
  onResetPassword,
  onDone,
  onCancel,
}: {
  user: AdminUserRow;
  isSelf: boolean;
  onResetPassword: (pw: string) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [role, setRole] = useState(user.role);
  const [active, setActive] = useState(user.active);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  async function handleSave() {
    setError(null);
    setSaving(true);
    try {
      await adminFetch(`/api/v1/admin-users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify({ role, active }),
      });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Lưu thất bại");
      setSaving(false);
    }
  }

  async function handleResetPassword() {
    setError(null);
    setResetting(true);
    try {
      const data = await adminFetch<{ tempPassword: string }>(`/api/v1/admin-users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify({ reset_password: true }),
      });
      onResetPassword(data.tempPassword);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Đặt lại mật khẩu thất bại");
    } finally {
      setResetting(false);
    }
  }

  return (
    <tr>
      <td colSpan={6}>
        {error && <div className="alert alert-error">{error}</div>}
        <div className="row" style={{ flexWrap: "wrap", gap: 16, alignItems: "center" }}>
          <strong>{user.email}</strong>
          <select value={role} onChange={(e) => setRole(e.target.value as "staff" | "admin")} style={{ padding: "6px 8px" }}>
            <option value="staff">staff</option>
            <option value="admin">admin</option>
          </select>
          <label className="switch" title={isSelf ? "Không thể tự khoá chính mình" : undefined}>
            <input type="checkbox" checked={active} disabled={isSelf} onChange={(e) => setActive(e.target.checked)} />
            active
          </label>
          <button className="btn btn-sm" onClick={handleSave} disabled={saving}>
            {saving ? "Đang lưu..." : "Lưu"}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={handleResetPassword} disabled={resetting}>
            {resetting ? "Đang đặt lại..." : "Đặt lại mật khẩu"}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={onCancel}>Huỷ</button>
        </div>
      </td>
    </tr>
  );
}
