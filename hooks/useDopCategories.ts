"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "@/lib/apiClient";
import type { IDopCategory } from "@/types";

export function useDopCategories(all = false) {
  return useQuery({
    queryKey: ["dop-categories", all],
    queryFn: () =>
      apiClient.get<{ items: IDopCategory[] }>(
        `/api/dop-categories${all ? "?all=1" : ""}`
      ),
  });
}

export function useCreateDopCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; code: string; description?: string }) =>
      apiClient.post<IDopCategory>("/api/dop-categories", input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["dop-categories"] }),
  });
}

export function useUpdateDopCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: { name?: string; code?: string; description?: string; isActive?: boolean };
    }) => apiClient.patch<IDopCategory>(`/api/dop-categories/${id}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["dop-categories"] }),
  });
}

export function useDeleteDopCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/dop-categories/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["dop-categories"] }),
  });
}

export function useUserDopCategories(userId?: string) {
  return useQuery({
    queryKey: ["user-dop-categories", userId],
    enabled: !!userId,
    queryFn: () =>
      apiClient.get<{
        items: Array<{
          _id: string;
          id: string;
          name: string;
          code: string;
          description?: string;
          isActive: boolean;
        }>;
      }>(`/api/users/${userId}/dop-categories`),
  });
}

export function useSetUserDopCategories() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, categoryIds }: { userId: string; categoryIds: string[] }) =>
      apiClient.put(`/api/users/${userId}/dop-categories`, { categoryIds }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["user-dop-categories", vars.userId] });
      qc.invalidateQueries({ queryKey: ["dop-categories"] });
      qc.invalidateQueries({ queryKey: ["shoots", "eligible-members"] });
    },
  });
}
