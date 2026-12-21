"use client";

import { useEffect, useState } from "react";
import { adminFetch, ApiError } from "@/lib/admin-portal-client";

export interface CampaignChoice {
  id: string;
  code: string;
  name: string;
  status: string;
  type: string;
  distributionMode: "direct" | "branch_pool" | "weighted_random";
}

export interface BranchChoice {
  id: string;
  code: string;
  name: string;
  active: boolean;
  amName: string | null;
}

export async function loadChoicePages<T>(loadPage: (offset: number) => Promise<T[]>, pageSize: number): Promise<T[]> {
  const all: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await loadPage(offset);
    all.push(...page);
    if (page.length < pageSize) return all;
  }
}

function useChoices<T>(endpoint: string, field: string, pageSize: number) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const choices = await loadChoicePages(async (offset) => {
          const separator = endpoint.includes("?") ? "&" : "?";
          const data = await adminFetch<Record<string, T[]>>(`${endpoint}${separator}limit=${pageSize}&offset=${offset}`, { signal: controller.signal });
          return data[field];
        }, pageSize);
        if (!controller.signal.aborted) setItems(choices);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof ApiError ? err.message : "Không tải được danh sách. Vui lòng thử lại.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    load();
    return () => controller.abort();
  }, [endpoint, field, pageSize, reloadKey]);

  return { items, loading, error, reload: () => setReloadKey((key) => key + 1) };
}

export function useCampaignChoices() {
  return useChoices<CampaignChoice>("/api/v1/campaigns", "campaigns", 200);
}

export function useBranchChoices() {
  return useChoices<BranchChoice>("/api/v1/branches?active=true", "branches", 500);
}
