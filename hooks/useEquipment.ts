"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/apiClient";
import type { CreateEquipmentInput, UpdateEquipmentInput } from "@/lib/validations";
import type { IEquipment } from "@/types";

export function useEquipmentCatalog(all = false) {
  return useQuery({
    queryKey: ["equipment", all],
    queryFn: () => apiClient.get<{ items: IEquipment[] }>(`/api/equipment${all ? "?all=1" : ""}`),
  });
}

export function useEquipmentAvailability(params: {
  startDate?: string;
  endDate?: string;
  startAt?: string;
  endAt?: string;
  excludeShootId?: string;
}) {
  const qs = new URLSearchParams();
  if (params.startAt && params.endAt) {
    qs.set("startAt", params.startAt);
    qs.set("endAt", params.endAt);
  } else if (params.startDate) {
    qs.set("startDate", params.startDate);
    if (params.endDate) qs.set("endDate", params.endDate);
  }
  if (params.excludeShootId) {
    qs.set("excludeShootId", params.excludeShootId);
  }
  const queryStr = qs.toString();
  return useQuery({
    queryKey: ["equipment", "availability", queryStr],
    queryFn: () =>
      apiClient.get<{ items: IEquipment[] }>(
        `/api/equipment${queryStr ? `?${queryStr}` : ""}`
      ),
  });
}

export function useCreateEquipment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEquipmentInput) => apiClient.post("/api/equipment", input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["equipment"] }),
  });
}

export function useUpdateEquipment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateEquipmentInput }) =>
      apiClient.patch(`/api/equipment/${id}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["equipment"] }),
  });
}

export function useDeleteEquipment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/equipment/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["equipment"] }),
  });
}
