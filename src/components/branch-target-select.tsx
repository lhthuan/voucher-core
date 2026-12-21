"use client";

import { useState } from "react";
import type { BranchChoice } from "@/lib/portal-choices";

export function BranchTargetSelect({
  branches, loading, error, onRetry, mode, onModeChange, amName, onAmChange, branchCodes, onBranchesChange, name,
}: {
  branches: BranchChoice[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  mode: "am" | "branches";
  onModeChange: (mode: "am" | "branches") => void;
  amName: string;
  onAmChange: (name: string) => void;
  branchCodes: string[];
  onBranchesChange: (codes: string[]) => void;
  name: string;
}) {
  const [search, setSearch] = useState("");
  const amNames = [...new Set(branches.map((branch) => branch.amName).filter((value): value is string => !!value))]
    .sort((a, b) => a.localeCompare(b, "vi"));
  const visibleBranches = branches.filter((branch) => `${branch.name} ${branch.code}`.toLocaleLowerCase("vi").includes(search.trim().toLocaleLowerCase("vi")));

  return (
    <>
      <div className="field">
        <label>Cấp cho</label>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <label className="row" style={{ display: "flex" }}><input type="radio" name={name} checked={mode === "am"} onChange={() => onModeChange("am")} /> Cụm theo AM</label>
          <label className="row" style={{ display: "flex" }}><input type="radio" name={name} checked={mode === "branches"} onChange={() => onModeChange("branches")} /> Chi nhánh được chọn</label>
        </div>
      </div>
      {error && <p className="hint">Không tải được chi nhánh: {error} <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>Thử lại</button></p>}
      {mode === "am" ? (
        <div className="field">
          <label htmlFor={`${name}-am`}>AM quản lý</label>
          <select id={`${name}-am`} value={amName} onChange={(event) => onAmChange(event.target.value)} disabled={loading || !!error} required>
            <option value="">{loading ? "Đang tải..." : "— Chọn AM —"}</option>
            {amName && !loading && !error && !amNames.includes(amName) && <option value={amName} disabled>AM không còn trong danh sách</option>}
            {amNames.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          {!loading && !error && amNames.length === 0 && <p className="hint">Chưa có AM trên các chi nhánh đang hoạt động. Bạn có thể chọn chi nhánh trực tiếp.</p>}
        </div>
      ) : (
        <div className="field">
          <label>Chi nhánh nhận mã</label>
          <details className="branch-picker">
            <summary>{branchCodes.length ? `Đã chọn ${branchCodes.length} chi nhánh` : "Chọn chi nhánh"}</summary>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm theo tên hoặc mã chi nhánh" aria-label="Tìm chi nhánh" />
            <div className="branch-picker-list">
              {visibleBranches.map((branch) => (
                <label className="row" key={branch.id}>
                  <input type="checkbox" checked={branchCodes.includes(branch.code)} onChange={(event) => onBranchesChange(event.target.checked ? [...branchCodes, branch.code] : branchCodes.filter((code) => code !== branch.code))} />
                  {branch.name} — {branch.code}
                </label>
              ))}
              {!loading && !error && visibleBranches.length === 0 && <p className="hint">Không có chi nhánh phù hợp.</p>}
            </div>
          </details>
        </div>
      )}
    </>
  );
}
