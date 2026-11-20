"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { getUser, clearSession, type AdminUser } from "@/lib/admin-portal-client";

interface NavItem {
  href: string;
  label: string;
}
interface NavGroup {
  label: string;
  items: NavItem[];
  adminOnly?: boolean;
}

const NAV_GROUPS: NavGroup[] = [
  { label: "Tổng quan", items: [{ href: "/portal", label: "Dashboard" }] },
  {
    label: "Chiến dịch",
    items: [
      { href: "/portal/campaigns", label: "Campaigns" },
      { href: "/portal/reports", label: "Báo cáo campaign" },
      { href: "/portal/game-rules", label: "Game Rule" },
    ],
  },
  {
    label: "Voucher",
    items: [
      { href: "/portal/vouchers", label: "Tra cứu & danh sách" },
      { href: "/portal/redemptions", label: "Giao dịch đã dùng" },
      { href: "/portal/reconciliation", label: "Đối soát" },
    ],
  },
  {
    label: "Nhập liệu",
    items: [
      { href: "/portal/batches", label: "Import lô ERP" },
      { href: "/portal/dispatch", label: "Gửi ZNS/SMS" },
      { href: "/portal/issue", label: "Test issue" },
      { href: "/portal/branch-claim", label: "Test rút mã chi nhánh" },
    ],
  },
  {
    label: "Dữ liệu nền",
    items: [
      { href: "/portal/customer-segments", label: "Segment CRM" },
      { href: "/portal/catalog", label: "Master data" },
      { href: "/portal/branches", label: "Chi nhánh" },
    ],
  },
  {
    label: "Bảo mật & rủi ro",
    items: [
      { href: "/portal/rule-sets", label: "Rule sets" },
      { href: "/portal/blacklist", label: "Blacklist" },
    ],
  },
  {
    label: "Quản trị hệ thống",
    adminOnly: true,
    items: [
      { href: "/portal/system/api-clients", label: "Tích hợp API" },
      { href: "/portal/system/admin-users", label: "Tài khoản nhân viên" },
      { href: "/portal/system/audit-log", label: "Nhật ký audit" },
    ],
  },
  {
    label: "Tài liệu & tích hợp",
    items: [{ href: "/portal/docs/api", label: "API cho bên thứ 3" }],
  },
];

function isActive(pathname: string, href: string) {
  if (href === "/portal") return pathname === "/portal";
  return pathname.startsWith(href);
}

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<AdminUser | null | undefined>(undefined);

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

  const groups = NAV_GROUPS.filter((g) => !g.adminOnly || user.role === "admin");

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="mark">💊</span> Voucher Core
        </div>
        <nav>
          {groups.map((group) => (
            <div className="sidebar-group" key={group.label}>
              <p className="sidebar-group-label">{group.label}</p>
              <div className="sidebar-nav">
                {group.items.map((item) => (
                  <Link key={item.href} href={item.href} className={isActive(pathname, item.href) ? "active" : ""}>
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
