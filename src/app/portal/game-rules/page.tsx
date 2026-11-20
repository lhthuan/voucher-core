"use client";

import { useEffect, useState, type FormEvent } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";
import { formatDateTimeVN as fmtDateTime, toDateOnlyValue, startOfDayVNIso, endOfDayVNIso } from "@/lib/format-datetime";

interface GameRule {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  active: boolean;
  maxPlaysPerCustomerPerDay: number | null;
  maxPlaysPerCustomerTotal: number | null;
  messages: Record<string, string>;
  createdBy: string | null;
  createdAt: string;
}

const MESSAGE_FIELDS: Array<{ key: string; label: string; placeholder: string }> = [
  { key: "invalid_phone_format", label: "SĐT không hợp lệ", placeholder: "Số điện thoại không hợp lệ" },
  { key: "daily_limit_exceeded", label: "Hết lượt trong ngày", placeholder: "Đã hết số lượt chơi trong ngày" },
  { key: "total_limit_exceeded", label: "Hết lượt toàn chương trình", placeholder: "Đã hết số lượt chơi trong chương trình" },
  { key: "game_rule_inactive", label: "Chương trình không hoạt động", placeholder: "Chương trình hiện không hoạt động" },
  {
    key: "daily_remaining_message",
    label: "Còn lượt hôm nay (dùng {remaining})",
    placeholder: "Số lần chơi của bạn còn lại trong ngày là {remaining} lượt",
  },
];

function emptyMessages(): Record<string, string> {
  return Object.fromEntries(MESSAGE_FIELDS.map((f) => [f.key, ""]));
}

export default function GameRulesPage() {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [active, setActive] = useState(true);
  const [maxPerDay, setMaxPerDay] = useState("");
  const [maxTotal, setMaxTotal] = useState("");
  const [messages, setMessages] = useState<Record<string, string>>(emptyMessages());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  function resetForm() {
    setEditingId(null);
    setName("");
    setStartsAt("");
    setEndsAt("");
    setActive(true);
    setMaxPerDay("");
    setMaxTotal("");
    setMessages(emptyMessages());
  }

  function loadForEdit(rule: GameRule) {
    setEditingId(rule.id);
    setName(rule.name);
    setStartsAt(toDateOnlyValue(rule.startsAt));
    setEndsAt(toDateOnlyValue(rule.endsAt));
    setActive(rule.active);
    setMaxPerDay(rule.maxPlaysPerCustomerPerDay?.toString() ?? "");
    setMaxTotal(rule.maxPlaysPerCustomerTotal?.toString() ?? "");
    setMessages({ ...emptyMessages(), ...rule.messages });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    const body = {
      name: name.trim(),
      starts_at: startOfDayVNIso(startsAt),
      ends_at: endOfDayVNIso(endsAt),
      active,
      ...(maxPerDay.trim() ? { max_plays_per_customer_per_day: Number(maxPerDay) } : {}),
      ...(maxTotal.trim() ? { max_plays_per_customer_total: Number(maxTotal) } : {}),
      messages: Object.fromEntries(Object.entries(messages).filter(([, v]) => v.trim())),
    };
    try {
      if (editingId) {
        await adminFetch(`/api/v1/game-rules/${editingId}`, { method: "PATCH", body: JSON.stringify(body) });
        setNotice(`Đã lưu "${name}".`);
      } else {
        await adminFetch("/api/v1/game-rules", { method: "POST", body: JSON.stringify(body) });
        setNotice(`Đã tạo "${name}".`);
      }
      resetForm();
      setRefreshToken((t) => t + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Lưu thất bại");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page">
      <h1>Game Rule</h1>
      <p className="subtitle">
        Lớp kiểm tra luật chơi đứng TRƯỚC campaign trong <span className="mono">POST /api/v1/issue</span> — số lượt
        chơi/ngày, số lượt toàn chương trình (tính theo SĐT), định dạng SĐT hợp lệ. 1 Game Rule dùng chung được cho
        NHIỀU campaign (gắn ở khối &quot;Cấu hình&quot; trang chi tiết campaign) — khi 1 campaign gắn rule, rule{" "}
        <strong>ghi đè hoàn toàn</strong> giới hạn <span className="mono">max_per_customer</span> của đúng campaign đó
        và velocity-limit hệ thống (3 mã/SĐT/ngày). Để trống 2 ô giới hạn = không giới hạn. &quot;Ngày&quot; tính theo
        giờ lịch Việt Nam (reset 0h), không phải cửa sổ trượt 24h. Ngày bắt đầu tự hiểu là 00:00:00, ngày kết thúc tự
        hiểu là 23:59:59 (giờ VN) — chỉ cần chọn ngày, không cần chọn giờ.
      </p>

      <form className="card" onSubmit={handleSubmit}>
        <h2>{editingId ? "Sửa Game Rule" : "Tạo Game Rule"}</h2>
        {error && <div className="alert alert-error">{error}</div>}
        {notice && <div className="alert alert-ok">{notice}</div>}
        <div className="field-row">
          <div className="field" style={{ flex: 1 }}>
            <label>Tên</label>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              Hoạt động
            </label>
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label>Bắt đầu</label>
            <input type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} required />
          </div>
          <div className="field">
            <label>Kết thúc</label>
            <input type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} required />
          </div>
        </div>
        <div className="field-row">
          <div className="field">
            <label>Số lượt tối đa/ngày mỗi SĐT (để trống = không giới hạn)</label>
            <input type="number" min={1} value={maxPerDay} onChange={(e) => setMaxPerDay(e.target.value)} placeholder="vd 3" />
          </div>
          <div className="field">
            <label>Số lượt tối đa toàn chương trình mỗi SĐT (để trống = không giới hạn)</label>
            <input type="number" min={1} value={maxTotal} onChange={(e) => setMaxTotal(e.target.value)} placeholder="vd 10" />
          </div>
        </div>

        <h2 style={{ fontSize: 14, marginTop: 16 }}>Message tuỳ biến (để trống = dùng message mặc định)</h2>
        <div className="stack">
          {MESSAGE_FIELDS.map((f) => (
            <div className="field" key={f.key} style={{ marginBottom: 0 }}>
              <label>{f.label}</label>
              <input
                value={messages[f.key] ?? ""}
                onChange={(e) => setMessages({ ...messages, [f.key]: e.target.value })}
                placeholder={f.placeholder}
              />
            </div>
          ))}
        </div>

        <div className="row" style={{ marginTop: 14 }}>
          {editingId && (
            <button type="button" className="btn btn-secondary" onClick={resetForm}>
              Huỷ sửa, tạo mới
            </button>
          )}
          <button className="btn" type="submit" disabled={saving}>
            {saving ? "Đang lưu..." : editingId ? "Lưu thay đổi" : "Tạo Game Rule"}
          </button>
        </div>
      </form>

      <GameRuleList refreshToken={refreshToken} onEdit={loadForEdit} />
    </div>
  );
}

const PAGE_SIZE = 20;

function GameRuleList({ refreshToken, onEdit }: { refreshToken: number; onEdit: (rule: GameRule) => void }) {
  const [rows, setRows] = useState<GameRule[]>([]);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
    setLoading(true);
    setError(null);
    adminFetch<{ gameRules: GameRule[] }>(`/api/v1/game-rules?${params.toString()}`)
      .then((data) => setRows(data.gameRules))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Không tải được danh sách"))
      .finally(() => setLoading(false));
  }, [offset, refreshToken]);

  return (
    <div className="card">
      <h2>Danh sách Game Rule</h2>
      {error && <div className="alert alert-error">{error}</div>}
      {loading ? (
        <p className="muted">Đang tải...</p>
      ) : rows.length === 0 ? (
        <div className="empty-state">Chưa có Game Rule nào.</div>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Tên</th>
                <th>Hiệu lực</th>
                <th>Giới hạn/ngày</th>
                <th>Giới hạn tổng</th>
                <th>Trạng thái</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td className="muted">
                    {fmtDateTime(r.startsAt)} → {fmtDateTime(r.endsAt)}
                  </td>
                  <td>{r.maxPlaysPerCustomerPerDay ?? "Không giới hạn"}</td>
                  <td>{r.maxPlaysPerCustomerTotal ?? "Không giới hạn"}</td>
                  <td>
                    <span className={`badge ${r.active ? "badge-active" : "badge-voided"}`}>
                      {r.active ? "Hoạt động" : "Tắt"}
                    </span>
                  </td>
                  <td>
                    <button className="btn btn-secondary btn-sm" onClick={() => onEdit(r)}>
                      Sửa
                    </button>
                  </td>
                </tr>
              ))}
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
