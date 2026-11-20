import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Voucher Core — Trung Sơn Pharma",
  description: "Admin portal quản lý voucher",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
