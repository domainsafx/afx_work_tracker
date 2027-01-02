"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useCreateDopCategory,
  useDeleteDopCategory,
  useDopCategories,
  useSetUserDopCategories,
  useUpdateDopCategory,
  useUserDopCategories,
} from "@/hooks/useDopCategories";
import { useEmployees } from "@/hooks/useEmployees";
import { cn } from "@/lib/utils";
import { Check, Loader2, Pencil, Plus, Trash2, Users, X } from "lucide-react";
import type { IDopCategory } from "@/types";

export function DopCategoryManager() {
  const { data, isLoading } = useDopCategories(true);
  const createCategory = useCreateDopCategory();
  const updateCategory = useUpdateDopCategory();
  const deleteCategory = useDeleteDopCategory();

  const { data: employeesData } = useEmployees({ status: "ACTIVE" });
  const employees = employeesData?.items ?? [];

  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editCode, setEditCode] = useState("");
  const [editDescription, setEditDescription] = useState("");

  const [selectedUserId, setSelectedUserId] = useState<string>("");
  const { data: userCatData, isLoading: userCatLoading } = useUserDopCategories(
    selectedUserId || undefined
  );
  const setUserCats = useSetUserDopCategories();
  const [draftUserCatIds, setDraftUserCatIds] = useState<string[]>([]);

  useEffect(() => {
    if (userCatData?.items) {
      setDraftUserCatIds(userCatData.items.map((c) => c.id));
    } else if (!selectedUserId) {
      setDraftUserCatIds([]);
    }
  }, [userCatData, selectedUserId]);

  const categories = data?.items ?? [];

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !code.trim()) {
      toast.error("Category name and code are required");
      return;
    }
    try {
      await createCategory.mutateAsync({
        name: name.trim(),
        code: code.trim().toUpperCase(),
        description: description.trim() || undefined,
      });
      toast.success("DOP category created");
      setName("");
      setCode("");
      setDescription("");
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to create category");
    }
  }

  function startEdit(cat: IDopCategory) {
    setEditingId(cat.id);
    setEditName(cat.name);
    setEditCode(cat.code);
    setEditDescription(cat.description ?? "");
  }

  async function saveEdit(id: string) {
    if (!editName.trim() || !editCode.trim()) {
      toast.error("Name and code are required");
      return;
    }
    try {
      await updateCategory.mutateAsync({
        id,
        input: {
          name: editName.trim(),
          code: editCode.trim().toUpperCase(),
          description: editDescription.trim() || undefined,
        },
      });
      toast.success("Category updated");
      setEditingId(null);
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to update category");
    }
  }

  async function toggleActive(cat: IDopCategory) {
    try {
      await updateCategory.mutateAsync({
        id: cat.id,
        input: { isActive: !cat.isActive },
      });
      toast.success(cat.isActive ? "Category deactivated" : "Category activated");
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to update status");
    }
  }

  async function handleDelete(cat: IDopCategory) {
    if (!window.confirm(`Delete DOP category "${cat.name}" (${cat.code})?`)) {
      return;
    }
    try {
      await deleteCategory.mutateAsync(cat.id);
      toast.success("Category deleted");
    } catch (err: any) {
      toast.error(err?.message ?? "Cannot delete category");
    }
  }

  function toggleUserCategory(catId: string) {
    setDraftUserCatIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  }

  async function saveUserCategories() {
    if (!selectedUserId) return;
    try {
      await setUserCats.mutateAsync({
        userId: selectedUserId,
        categoryIds: draftUserCatIds,
      });
      toast.success("Employee DOP categories updated");
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to update employee categories");
    }
  }

  return (
    <div className="space-y-6">
      {/* Create category */}
      <form onSubmit={handleCreate} className="space-y-3 rounded-xl border border-border p-3.5 bg-secondary/20">
        <p className="text-sm font-medium">Add DOP category</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <Label htmlFor="dop-cat-name" className="text-xs">Name</Label>
            <Input
              id="dop-cat-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. A-Cam Operator"
              className="h-9 text-sm"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="dop-cat-code" className="text-xs">Code</Label>
            <Input
              id="dop-cat-code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. A_CAM"
              className="h-9 text-sm"
            />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="dop-cat-desc" className="text-xs">Description (optional)</Label>
          <Input
            id="dop-cat-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Primary cinema camera operation"
            className="h-9 text-sm"
          />
        </div>
        <Button type="submit" size="sm" disabled={createCategory.isPending}>
          {createCategory.isPending ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="mr-1.5 h-3.5 w-3.5" />
          )}
          Create category
        </Button>
      </form>

      {/* Existing categories */}
      <div className="space-y-2">
        <p className="text-sm font-medium">Configured categories</p>
        {isLoading && (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        )}
        {!isLoading && categories.length === 0 && (
          <p className="text-sm text-muted-foreground">No DOP categories created yet.</p>
        )}
        <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
          {categories.map((cat) => {
            const isEditing = editingId === cat.id;
            return (
              <div
                key={cat.id}
                className="rounded-lg border border-border bg-card p-3 text-sm space-y-2"
              >
                {isEditing ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Name"
                        className="h-8 text-xs"
                      />
                      <Input
                        value={editCode}
                        onChange={(e) => setEditCode(e.target.value.toUpperCase())}
                        placeholder="Code"
                        className="h-8 text-xs"
                      />
                    </div>
                    <Input
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      placeholder="Description"
                      className="h-8 text-xs"
                    />
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        disabled={updateCategory.isPending}
                        onClick={() => saveEdit(cat.id)}
                      >
                        <Check className="mr-1 h-3 w-3" /> Save
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setEditingId(null)}
                      >
                        <X className="mr-1 h-3 w-3" /> Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium truncate">{cat.name}</span>
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                          {cat.code}
                        </Badge>
                        <Badge
                          variant={cat.isActive ? "success" : "secondary"}
                          className="text-[10px] px-1.5 py-0"
                        >
                          {cat.isActive ? "Active" : "Inactive"}
                        </Badge>
                      </div>
                      {cat.description && (
                        <p className="text-xs text-muted-foreground mt-0.5 truncate">
                          {cat.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => startEdit(cat)}
                      >
                        <Pencil className="h-3 w-3" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => toggleActive(cat)}
                      >
                        {cat.isActive ? "Deactivate" : "Activate"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                        onClick={() => handleDelete(cat)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Employee DOP category mapping */}
      <div className="space-y-3 border-t border-border pt-4">
        <div className="flex items-center gap-1.5">
          <Users className="h-4 w-4 text-muted-foreground" />
          <p className="text-sm font-medium">Assign categories to employee</p>
        </div>
        <Select value={selectedUserId} onValueChange={setSelectedUserId}>
          <SelectTrigger>
            <SelectValue placeholder="Select an active employee..." />
          </SelectTrigger>
          <SelectContent>
            {employees.map((emp) => (
              <SelectItem key={emp._id} value={emp._id}>
                {emp.name} {emp.department ? `(${emp.department})` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {selectedUserId && (
          <div className="space-y-2.5 rounded-xl border border-border p-3">
            {userCatLoading ? (
              <Skeleton className="h-12" />
            ) : categories.filter((c) => c.isActive).length === 0 ? (
              <p className="text-xs text-muted-foreground">No active categories available.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {categories
                    .filter((c) => c.isActive)
                    .map((cat) => {
                      const checked = draftUserCatIds.includes(cat.id);
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => toggleUserCategory(cat.id)}
                          className={cn(
                            "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                            checked
                              ? "border-primary bg-primary/15 text-primary"
                              : "border-border bg-secondary/30 text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {cat.name} ({cat.code})
                        </button>
                      );
                    })}
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={setUserCats.isPending}
                  onClick={saveUserCategories}
                >
                  {setUserCats.isPending && (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  )}
                  Save employee categories
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
