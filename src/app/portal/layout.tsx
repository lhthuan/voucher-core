"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { getUser, clearSession, type AdminUser } from "@/lib/admin-portal-client";

interface NavItem {
  href: string;
  label: string;
  adminOnly?: boolean;
}
interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  { label: "Bắt đầu", items: [{ href: "/portal", label: "Tổng quan công việc" }] },
  {
    label: "1 · Chuẩn bị campaign",
    items: [
      { href: "/portal/campaigns/new", label: "Tạo campaign mới" },
      { href: "/portal/rule-sets", label: "Quy tắc loại trừ sản phẩm" },
      { href: "/portal/game-rules", label: "Luật chơi và giới hạn lượt" },
      { href: "/portal/customer-segments", label: "Nhóm khách hàng CRM" },
      { href: "/portal/catalog", label: "Danh mục sản phẩm" },
      { href: "/portal/branches", label: "Danh sách chi nhánh" },
    ],
  },
  {
    label: "2 · Vận hành campaign",
    items: [
      { href: "/portal/campaigns", label: "Quản lý campaign" },
      { href: "/portal/batches", label: "Nhập / bổ sung mã ERP" },
      { href: "/portal/vouchers", label: "Voucher và lịch sử mã" },
      { href: "/portal/redemptions", label: "Giao dịch sử dụng" },
      { href: "/portal/reports", label: "Báo cáo campaign" },
      { href: "/portal/reconciliation", label: "Đối soát ERP" },
      { href: "/portal/dispatch", label: "Gửi voucher ZNS/SMS" },
      { href: "/portal/blacklist", label: "Danh sách chặn" },
    ],
  },
  {
    label: "3 · Hệ thống & kết nối",
    items: [
      { href: "/portal/docs/api", label: "Tài liệu API" },
      { href: "/portal/issue", label: "Kiểm thử cấp voucher" },
      { href: "/portal/branch-claim", label: "Kiểm thử cấp tại chi nhánh" },
      { href: "/portal/system/api-clients", label: "Kết nối API", adminOnly: true },
      { href: "/portal/system/admin-users", label: "Tài khoản nhân viên", adminOnly: true },
      { href: "/portal/system/audit-log", label: "Nhật ký quản trị", adminOnly: true },
    ],
  },
];

function isActive(pathname: string, href: string) {
  if (href === "/portal") return pathname === "/portal";
  if (href === "/portal/campaigns" && pathname === "/portal/campaigns/new") return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<AdminUser | null | undefined>(undefined);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const u = getUser();
    if (!u) {
      router.replace("/login");
      return;
    }
    setUser(u);
  }, [router]);

  function handleLogout() {
    clearSession();
    router.replace("/login");
  }

  if (user === undefined) return null; // đang kiểm tra đăng nhập
  if (user === null) return null; // đang redirect sang /login

  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.adminOnly || user.role === "admin"),
  }));

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="mark">💊</span> Voucher Core
        </div>
        <button type="button" className="btn btn-secondary btn-sm sidebar-menu-toggle" aria-expanded={mobileMenuOpen} aria-controls="portal-navigation" onClick={() => setMobileMenuOpen((open) => !open)}>
          {mobileMenuOpen ? "Đóng menu" : "Mở menu"}
        </button>
        <nav id="portal-navigation" className="sidebar-menu" data-open={mobileMenuOpen} aria-label="Điều hướng chính">
          {groups.map((group) => (
            <div className="sidebar-group" key={group.label}>
              <p className="sidebar-group-label">{group.label}</p>
              <div className="sidebar-nav">
                {group.items.map((item) => (
                  <Link key={item.href} href={item.href} aria-current={isActive(pathname, item.href) ? "page" : undefined} className={isActive(pathname, item.href) ? "active" : ""} onClick={() => setMobileMenuOpen(false)}>
                    {item.label}
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-user">
            <strong>{user.name}</strong>
            {user.email} · {user.role}
          </div>
          <button className="btn btn-secondary btn-sm" style={{ width: "100%", justifyContent: "center" }} onClick={handleLogout}>
            Đăng xuất
          </button>
        </div>
      </aside>
      <main className="app-main">{children}</main>
    </div>
  );
}
