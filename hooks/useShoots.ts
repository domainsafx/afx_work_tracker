"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/apiClient";
import type { CreateShootLogInput, ReturnShootLogInput } from "@/lib/validations";
import type { IShootLog } from "@/types";

export function useShootLogs(scope: "mine" | "team" | "unreturned" = "mine") {
  return useQuery({
    queryKey: ["shoots", scope],
    queryFn: () => apiClient.get<{ items: IShootLog[] }>(`/api/shoots?scope=${scope}`),
  });
}

/** Admin / Super Admin only — month view for the Shoots calendar. */
export function useShootCalendar(year: number, month: number) {
  return useQuery({
    queryKey: ["shoots", "calendar", year, month],
    queryFn: () =>
      apiClient.get<{ year: number; month: number; items: IShootLog[] }>(
        `/api/shoots/calendar?year=${year}&month=${month}`
      ),
  });
}

export interface EligibleCrewMember {
  _id: string;
  id: string;
  name: string;
  role: string;
  email?: string;
  department?: string;
  designation?: string;
  dopCategories: Array<{ id: string; name: string; code: string }>;
  hasConflict: boolean;
  isEligible: boolean;
  conflictingShoots?: Array<{
    shootLogId: string;
    shootTitle: string;
    startAt: string;
    endAt: string;
  }>;
}

export function useEligibleCrew(
  params: {
    startDate?: string;
    endDate?: string;
    startAt?: string;
    endAt?: string;
    dopCategoryIds?: string[];
    excludeShootId?: string;
  },
  enabled = true
) {
  const qs = new URLSearchParams();
  if (params.startAt && params.endAt) {
    qs.set("startAt", params.startAt);
    qs.set("endAt", params.endAt);
  } else if (params.startDate) {
    qs.set("startDate", params.startDate);
    if (params.endDate) qs.set("endDate", params.endDate);
  }
  if (params.dopCategoryIds && params.dopCategoryIds.length > 0) {
    qs.set("dopCategoryIds", params.dopCategoryIds.join(","));
  }
  if (params.excludeShootId) {
    qs.set("excludeShootId", params.excludeShootId);
  }
  const hasWindow = Boolean((params.startAt && params.endAt) || params.startDate);
  const queryStr = qs.toString();

  return useQuery({
    queryKey: ["shoots", "eligible-members", queryStr],
    enabled: enabled && hasWindow,
    queryFn: () =>
      apiClient.get<{
        items: EligibleCrewMember[];
      }>(`/api/shoots/eligible-members?${queryStr}`),
  });
}

export function useCreateShootLog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateShootLogInput) => apiClient.post<IShootLog>("/api/shoots", input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shoots"] });
      qc.invalidateQueries({ queryKey: ["equipment"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

export function useUpdateShootLog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: {
        shootTitle?: string;
        shootDate?: string;
        endDate?: string;
        startAt?: string;
        endAt?: string;
        location?: string;
        assignments?: Array<{ userId: string; dopCategoryId: string; roleNote?: string }>;
        cancel?: boolean;
        cancelReason?: string;
      };
    }) => apiClient.patch<IShootLog>(`/api/shoots/${id}`, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shoots"] });
      qc.invalidateQueries({ queryKey: ["equipment"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
}

export function useReturnShootLog() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: ReturnShootLogInput }) =>
      apiClient.patch(`/api/shoots/${id}/return`, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shoots"] });
      qc.invalidateQueries({ queryKey: ["equipment"] });
    },
  });
}
