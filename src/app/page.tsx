"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { getUser } from "@/lib/admin-portal-client";

export default function RootPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace(getUser() ? "/portal" : "/login");
  }, [router]);

  return null;
}
