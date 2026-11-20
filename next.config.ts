import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // Cố định workspace root vào thư mục dự án — tránh Next.js tự đoán nhầm
  // do có package-lock.json khác nằm ở thư mục cha (ngoài dự án này).
  turbopack: {
    root: path.resolve(__dirname),
  },
};

export default nextConfig;
