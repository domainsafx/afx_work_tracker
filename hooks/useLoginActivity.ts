"use client";

import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/apiClient";
import type { ILoginActivity, SafeUser } from "@/types";

export interface LoginSummaryItem {
  user: {
    _id: string;
    name: string;
    email: string;
    employeeId?: string | null;
    department?: string | null;
    role: string;
    lastLoginAt?: string | null;
    isActive: boolean;
  };
  latestLogin: {
    _id: string;
    loginAt: string;
    ipAddress: string;
    browser: string;
    os: string;
    device: "desktop" | "mobile" | "tablet" | "unknown";
    status: "SUCCESS";
  } | null;
  totalLogins: number;
}

export interface LoginSummaryResponse {
  success: boolean;
  items: LoginSummaryItem[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
  stats: {
    totalLogins: number;
    activeUsersCount: number;
    totalEmployees: number;
  };
}

export interface LoginHistoryResponse {
  success: boolean;
  items: ILoginActivity[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export function useLoginSummary(params: Record<string, string | number | undefined> = {}) {
  const cleanParams = new URLSearchParams();
  cleanParams.set("view", "summary");
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "") {
      cleanParams.set(k, String(v));
    }
  });

  return useQuery({
    queryKey: ["login-activity", "summary", cleanParams.toString()],
    queryFn: () => apiClient.get<LoginSummaryResponse>(`/api/login-activity?${cleanParams.toString()}`),
  });
}

export function useLoginHistory(params: Record<string, string | number | undefined> = {}) {
  const cleanParams = new URLSearchParams();
  cleanParams.set("view", "history");
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "") {
      cleanParams.set(k, String(v));
    }
  });

  return useQuery({
    queryKey: ["login-activity", "history", cleanParams.toString()],
    queryFn: () => apiClient.get<LoginHistoryResponse>(`/api/login-activity?${cleanParams.toString()}`),
  });
}

export function useEmployeeLoginHistory(userId?: string, page = 1, limit = 10) {
  return useQuery({
    queryKey: ["login-activity", "user-history", userId, page, limit],
    queryFn: () =>
      apiClient.get<LoginHistoryResponse>(
        `/api/login-activity?view=history&userId=${userId}&page=${page}&limit=${limit}`
      ),
    enabled: !!userId,
  });
}
