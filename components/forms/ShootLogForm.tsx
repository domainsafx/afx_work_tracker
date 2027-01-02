"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useEquipmentAvailability } from "@/hooks/useEquipment";
import { useDopCategories } from "@/hooks/useDopCategories";
import {
  useCreateShootLog,
  useEligibleCrew,
  useUpdateShootLog,
} from "@/hooks/useShoots";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  AlertCircle,
  Loader2,
  Minus,
  Plus,
  Users,
  X,
} from "lucide-react";
import type { IEquipment, IShootLog } from "@/types";

interface EquipmentSelection {
  quantity: number;
  takeNote: string;
}

interface CrewAssignmentDraft {
  userId: string;
  userName: string;
  dopCategoryId: string;
  dopCategoryName: string;
  dopCategoryCode?: string;
  roleNote: string;
}

function toIstDateInput(iso?: string): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

function toIstTimeInput(iso?: string): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function buildInitialSchedule(shoot?: IShootLog, defaultDate?: string) {
  if (!shoot) {
    return {
      shootDate: defaultDate ?? "",
      endDate: defaultDate ?? "",
      startTime: "",
      endTime: "",
    };
  }
  const startDate = shoot.shootDateKey || toIstDateInput(shoot.startAt || shoot.shootDate);
  const startTime = toIstTimeInput(shoot.startAt);
  const endTime = toIstTimeInput(shoot.endAt);
  if (shoot.startAt && shoot.endAt && startTime === "00:00" && endTime === "00:00") {
    // Half-open date-only booking [start, end): subtract 1ms from endAt to get inclusive endDate
    const inclusiveEnd = new Date(new Date(shoot.endAt).getTime() - 1).toISOString();
    return {
      shootDate: startDate,
      endDate: toIstDateInput(inclusiveEnd),
      startTime: "",
      endTime: "",
    };
  }
  return {
    shootDate: startDate,
    endDate: shoot.endAt ? toIstDateInput(shoot.endAt) : startDate,
    startTime: startTime || "",
    endTime: endTime || "",
  };
}

export function ShootLogForm({
  onSuccess,
  defaultDate,
  shoot,
}: {
  onSuccess?: () => void;
  /** Pre-fills the shoot date, e.g. when logging a checkout from a calendar day. */
  defaultDate?: string;
  /** When provided, switches the form into Edit / Reschedule / Reassign mode. */
  shoot?: IShootLog;
}) {
  const isEdit = Boolean(shoot);
  const initialSchedule = useMemo(
    () => buildInitialSchedule(shoot, defaultDate),
    [shoot, defaultDate]
  );

  const [shootTitle, setShootTitle] = useState(shoot?.shootTitle ?? "");
  const [shootDate, setShootDate] = useState(initialSchedule.shootDate);
  const [endDate, setEndDate] = useState(initialSchedule.endDate);
  const [startTime, setStartTime] = useState(initialSchedule.startTime);
  const [endTime, setEndTime] = useState(initialSchedule.endTime);
  const [location, setLocation] = useState(shoot?.location ?? "");
  const [selected, setSelected] = useState<Record<string, EquipmentSelection>>({});
  const [requiredCategoryIds, setRequiredCategoryIds] = useState<string[]>([]);
  const [assignments, setAssignments] = useState<CrewAssignmentDraft[]>(() =>
    (shoot?.assignments ?? []).map((a) => ({
      userId: a.userId,
      userName: a.userName ?? "Crew member",
      dopCategoryId: a.dopCategoryId,
      dopCategoryName: a.dopCategoryName ?? "Category",
      dopCategoryCode: a.dopCategoryCode,
      roleNote: a.roleNote ?? "",
    }))
  );
  const [formError, setFormError] = useState<string | null>(null);

  const effectiveEndDate = endDate || shootDate;
  const hasPartialTime = Boolean(startTime) !== Boolean(endTime);

  const bookingWindow = useMemo(() => {
    if (!shootDate) return {};
    if (startTime && endTime) {
      return {
        startAt: `${shootDate}T${startTime}:00+05:30`,
        endAt: `${effectiveEndDate}T${endTime}:00+05:30`,
      };
    }
    return {
      startDate: shootDate,
      endDate: effectiveEndDate,
    };
  }, [shootDate, effectiveEndDate, startTime, endTime]);

  const { data: equipData, isLoading: equipLoading } = useEquipmentAvailability({
    ...bookingWindow,
    excludeShootId: shoot?._id,
  });
  const { data: catData, isLoading: catLoading } = useDopCategories(false);
  const {
    data: crewData,
    isLoading: crewLoading,
    error: crewError,
  } = useEligibleCrew(
    {
      ...bookingWindow,
      dopCategoryIds:
        requiredCategoryIds.length > 0 ? requiredCategoryIds : undefined,
      excludeShootId: shoot?._id,
    },
    Boolean(shootDate) && !hasPartialTime
  );

  const createLog = useCreateShootLog();
  const updateLog = useUpdateShootLog();

  // Clamp any selected equipment quantities if availability drops when date/time changes
  useEffect(() => {
    const items = equipData?.items;
    if (!items || isEdit) return;
    const availMap = new Map(
      items.map((i) => [i._id, i.availableQuantity ?? i.totalQuantity])
    );
    setSelected((prev) => {
      let changed = false;
      const next: Record<string, EquipmentSelection> = {};
      for (const [id, sel] of Object.entries(prev)) {
        const avail = availMap.get(id) ?? 0;
        if (avail <= 0) {
          changed = true;
          continue;
        }
        if (sel.quantity > avail) {
          next[id] = { ...sel, quantity: avail };
          changed = true;
        } else {
          next[id] = sel;
        }
      }
      return changed ? next : prev;
    });
  }, [equipData, isEdit]);

  const grouped = useMemo(() => {
    const items = equipData?.items ?? [];
    const map = new Map<string, IEquipment[]>();
    for (const item of items) {
      if (!map.has(item.category)) map.set(item.category, []);
      map.get(item.category)!.push(item);
    }
    return Array.from(map.entries());
  }, [equipData]);

  const categories = catData?.items ?? [];
  const allCrew = crewData?.items ?? [];
  const eligibleCrew = allCrew.filter((m) => m.isEligible);
  const ineligibleCrew = allCrew
    .filter((m) => !m.isEligible)
    .map((m) => ({
      id: m.id,
      name: m.name,
      reason:
        m.conflictingShoots && m.conflictingShoots.length > 0
          ? `Busy on ${m.conflictingShoots.map((c) => c.shootTitle).join(", ")}`
          : "Busy on another shoot",
    }));

  function toggleCategoryFilter(catId: string) {
    setRequiredCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((c) => c !== catId) : [...prev, catId]
    );
  }

  function toggleEquipment(item: IEquipment) {
    setSelected((prev) => {
      const next = { ...prev };
      if (next[item._id]) {
        delete next[item._id];
      } else {
        next[item._id] = { quantity: 1, takeNote: "" };
      }
      return next;
    });
  }

  function setQuantity(id: string, quantity: number, max?: number) {
    const clamped = Math.max(1, max !== undefined ? Math.min(quantity, max) : quantity);
    setSelected((prev) => ({ ...prev, [id]: { ...prev[id], quantity: clamped } }));
  }

  function setNote(id: string, takeNote: string) {
    setSelected((prev) => ({ ...prev, [id]: { ...prev[id], takeNote } }));
  }

  function addCrewMember(member: (typeof eligibleCrew)[number]) {
    if (assignments.some((a) => a.userId === member.id)) return;
    const preferredCat =
      member.dopCategories.find((c) => requiredCategoryIds.includes(c.id)) ??
      member.dopCategories[0];
    if (!preferredCat) {
      toast.error(`${member.name} has no active DOP category assigned`);
      return;
    }
    setAssignments((prev) => [
      ...prev,
      {
        userId: member.id,
        userName: member.name,
        dopCategoryId: preferredCat.id,
        dopCategoryName: preferredCat.name,
        dopCategoryCode: preferredCat.code,
        roleNote: "",
      },
    ]);
  }

  function removeCrewMember(userId: string) {
    setAssignments((prev) => prev.filter((a) => a.userId !== userId));
  }

  function updateCrewCategory(userId: string, dopCategoryId: string) {
    const member = eligibleCrew.find((m) => m.id === userId);
    const cat =
      member?.dopCategories.find((c) => c.id === dopCategoryId) ??
      categories.find((c) => c.id === dopCategoryId);
    setAssignments((prev) =>
      prev.map((a) =>
        a.userId === userId
          ? {
              ...a,
              dopCategoryId,
              dopCategoryName: cat?.name ?? a.dopCategoryName,
              dopCategoryCode: cat?.code ?? a.dopCategoryCode,
            }
          : a
      )
    );
  }

  function updateCrewNote(userId: string, roleNote: string) {
    setAssignments((prev) =>
      prev.map((a) => (a.userId === userId ? { ...a, roleNote } : a))
    );
  }

  async function submit() {
    setFormError(null);
    if (!shootTitle.trim() || !shootDate) {
      const msg = "Please provide a shoot title and start date.";
      setFormError(msg);
      toast.error(msg);
      return;
    }
    if (hasPartialTime) {
      const msg = "Provide both start time and end time, or leave both blank for a full-day booking.";
      setFormError(msg);
      toast.error(msg);
      return;
    }
    if (effectiveEndDate < shootDate) {
      const msg = "End date cannot be earlier than start date.";
      setFormError(msg);
      toast.error(msg);
      return;
    }
    if (
      startTime &&
      endTime &&
      effectiveEndDate === shootDate &&
      endTime <= startTime
    ) {
      const msg = "End time must be after start time on the same day.";
      setFormError(msg);
      toast.error(msg);
      return;
    }

    const assignmentPayload = assignments.map((a) => ({
      userId: a.userId,
      dopCategoryId: a.dopCategoryId,
      roleNote: a.roleNote.trim() || undefined,
    }));

    try {
      if (isEdit && shoot) {
        await updateLog.mutateAsync({
          id: shoot._id,
          input: {
            shootTitle: shootTitle.trim(),
            shootDate,
            endDate: effectiveEndDate,
            ...(startTime && endTime
              ? {
                  startAt: `${shootDate}T${startTime}:00+05:30`,
                  endAt: `${effectiveEndDate}T${endTime}:00+05:30`,
                }
              : {}),
            location: location.trim() || undefined,
            assignments: assignmentPayload,
          },
        });
        toast.success("Shoot updated");
        onSuccess?.();
        return;
      }

      const items = Object.entries(selected).map(([equipmentId, sel]) => ({
        equipmentId,
        quantity: sel.quantity,
        takeNote: sel.takeNote || undefined,
      }));
      if (items.length === 0) {
        const msg = "Select at least one piece of equipment.";
        setFormError(msg);
        toast.error(msg);
        return;
      }

      await createLog.mutateAsync({
        shootTitle: shootTitle.trim(),
        shootDate,
        endDate: effectiveEndDate,
        ...(startTime && endTime
          ? {
              startAt: `${shootDate}T${startTime}:00+05:30`,
              endAt: `${effectiveEndDate}T${endTime}:00+05:30`,
            }
          : {}),
        location: location.trim() || undefined,
        items,
        assignments: assignmentPayload.length > 0 ? assignmentPayload : undefined,
      });
      toast.success("Shoot scheduled and equipment checked out");
      setShootTitle("");
      setShootDate("");
      setEndDate("");
      setStartTime("");
      setEndTime("");
      setLocation("");
      setSelected({});
      setAssignments([]);
      onSuccess?.();
    } catch (err: any) {
      const msg = err?.message ?? "Failed to save shoot";
      setFormError(msg);
      toast.error(msg);
    }
  }

  const selectedCount = Object.keys(selected).length;
  const isSubmitting = createLog.isPending || updateLog.isPending;

  return (
    <div className="space-y-4">
      {formError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="shoot-title">Shoot title</Label>
          <Input
            id="shoot-title"
            value={shootTitle}
            onChange={(e) => setShootTitle(e.target.value)}
            placeholder="e.g. Product shoot — Acme"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="shoot-start-date">Start date</Label>
          <Input
            id="shoot-start-date"
            type="date"
            value={shootDate}
            onChange={(e) => {
              const nextStart = e.target.value;
              setShootDate(nextStart);
              if (!endDate || endDate < nextStart) {
                setEndDate(nextStart);
              }
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="shoot-end-date">End date</Label>
          <Input
            id="shoot-end-date"
            type="date"
            min={shootDate || undefined}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="shoot-start-time">Start time (IST, optional)</Label>
          <Input
            id="shoot-start-time"
            type="time"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="shoot-end-time">End time (IST, optional)</Label>
          <Input
            id="shoot-end-time"
            type="time"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="shoot-location">Location (optional)</Label>
        <Input
          id="shoot-location"
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          placeholder="e.g. Studio 2"
        />
      </div>

      {/* Equipment section */}
      {isEdit && shoot ? (
        <div className="space-y-2">
          <Label>Booked equipment</Label>
          <div className="rounded-xl border border-border bg-secondary/20 p-3 space-y-1.5">
            {shoot.items.map((item) => (
              <div key={item.equipment} className="flex items-center justify-between text-xs">
                <span className="font-medium">{item.equipmentName}</span>
                <span className="text-muted-foreground">Qty: {item.quantity}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <Label>Equipment taken</Label>
            {shootDate && (
              <span className="text-[11px] text-muted-foreground">
                Availability for {shootDate}
                {effectiveEndDate !== shootDate ? ` – ${effectiveEndDate}` : ""}
              </span>
            )}
          </div>
          {equipLoading && (
            <div className="space-y-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          )}
          {!equipLoading && grouped.length === 0 && (
            <p className="text-sm text-muted-foreground">No equipment in the catalog yet.</p>
          )}
          <div className="max-h-56 space-y-3 overflow-y-auto rounded-xl border border-border p-3">
            {grouped.map(([category, items]) => (
              <div key={category} className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {category.charAt(0) + category.slice(1).toLowerCase()}
                </p>
                <div className="space-y-2">
                  {items.map((item) => {
                    const isSelected = !!selected[item._id];
                    const available = item.availableQuantity ?? item.totalQuantity;
                    const outOfStock = available <= 0;
                    return (
                      <div
                        key={item._id}
                        className={cn(
                          "rounded-xl border border-border p-2.5 transition-colors",
                          isSelected && "border-primary/50 bg-primary/5",
                          outOfStock && !isSelected && "opacity-50"
                        )}
                      >
                        <label
                          className={cn(
                            "flex items-center gap-2.5",
                            outOfStock ? "cursor-not-allowed" : "cursor-pointer"
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={outOfStock}
                            onChange={() => toggleEquipment(item)}
                            className="h-4 w-4 accent-primary"
                          />
                          <span className="flex-1 text-sm font-medium">{item.name}</span>
                          {item.code && (
                            <span className="text-xs text-muted-foreground">{item.code}</span>
                          )}
                          <span
                            className={cn(
                              "text-xs",
                              outOfStock ? "text-destructive font-medium" : "text-muted-foreground"
                            )}
                          >
                            {outOfStock
                              ? "Unavailable"
                              : `${available}/${item.totalQuantity} available`}
                          </span>
                        </label>
                        {isSelected && (
                          <div className="mt-2 flex flex-col sm:flex-row sm:items-center gap-2 pl-6">
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                size="icon"
                                variant="outline"
                                className="h-7 w-7"
                                aria-label={`Decrease ${item.name} quantity`}
                                onClick={() =>
                                  setQuantity(item._id, selected[item._id].quantity - 1)
                                }
                              >
                                <Minus className="h-3 w-3" />
                              </Button>
                              <span className="w-8 text-center text-sm font-medium">
                                {selected[item._id].quantity}
                              </span>
                              <Button
                                type="button"
                                size="icon"
                                variant="outline"
                                className="h-7 w-7"
                                aria-label={`Increase ${item.name} quantity`}
                                disabled={selected[item._id].quantity >= available}
                                onClick={() =>
                                  setQuantity(
                                    item._id,
                                    selected[item._id].quantity + 1,
                                    available
                                  )
                                }
                              >
                                <Plus className="h-3 w-3" />
                              </Button>
                            </div>
                            <Input
                              className="h-8 flex-1 text-xs"
                              placeholder="Note (condition, serial, etc.)"
                              value={selected[item._id].takeNote}
                              onChange={(e) => setNote(item._id, e.target.value)}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{selectedCount} item(s) selected</p>
        </div>
      )}

      {/* DOP Categories & Crew Assignment */}
      <div className="space-y-2.5 rounded-xl border border-border p-3">
        <div className="flex items-center justify-between gap-2">
          <Label className="flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-muted-foreground" />
            DOP Crew Assignment (optional)
          </Label>
          <span className="text-[11px] text-muted-foreground">
            {assignments.length} assigned
          </span>
        </div>

        {/* Required DOP Category Filter */}
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">Filter eligible crew by DOP category:</p>
          {catLoading ? (
            <Skeleton className="h-8" />
          ) : categories.length === 0 ? (
            <p className="text-xs text-muted-foreground">No active DOP categories configured.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {categories.map((cat) => {
                const active = requiredCategoryIds.includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => toggleCategoryFilter(cat.id)}
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                      active
                        ? "border-primary bg-primary/15 text-primary"
                        : "border-border bg-secondary/30 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {cat.name} ({cat.code})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Eligible Crew Picker */}
        {!shootDate ? (
          <p className="text-xs text-muted-foreground">
            Select a shoot date above to discover eligible crew members.
          </p>
        ) : hasPartialTime ? (
          <p className="text-xs text-warning">
            Enter both start and end time to check crew availability.
          </p>
        ) : crewLoading ? (
          <Skeleton className="h-14" />
        ) : crewError ? (
          <p className="text-xs text-destructive">
            {(crewError as Error).message || "Unable to load eligible crew."}
          </p>
        ) : (
          <div className="space-y-2">
            {eligibleCrew.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No eligible crew members available for this window.
              </p>
            ) : (
              <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                {eligibleCrew.map((member) => {
                  const isAssigned = assignments.some((a) => a.userId === member.id);
                  return (
                    <div
                      key={member.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-secondary/20 px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-medium">{member.name}</span>
                        {member.department && (
                          <span className="text-muted-foreground"> · {member.department}</span>
                        )}
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {member.dopCategories.map((c) => (
                            <Badge key={c.id} variant="secondary" className="text-[10px] px-1.5 py-0">
                              {c.code}
                            </Badge>
                          ))}
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={isAssigned ? "secondary" : "outline"}
                        className="h-7 px-2 text-xs shrink-0"
                        aria-label={`Add ${member.name}`}
                        disabled={isAssigned}
                        onClick={() => addCrewMember(member)}
                      >
                        {isAssigned ? "Assigned" : "Add"}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

            {ineligibleCrew.length > 0 && (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer hover:text-foreground">
                  {ineligibleCrew.length} unavailable/ineligible member(s)
                </summary>
                <ul className="mt-1 space-y-0.5 pl-3">
                  {ineligibleCrew.map((m) => (
                    <li key={m.id}>
                      <span className="font-medium">{m.name}:</span> {m.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

        {/* Assigned Crew List */}
        {assignments.length > 0 && (
          <div className="space-y-2 pt-1 border-t border-border/60">
            <p className="text-xs font-medium">Assigned crew</p>
            {assignments.map((a) => {
              const member = eligibleCrew.find((m) => m.id === a.userId);
              const memberCats = member?.dopCategories ?? [];
              return (
                <div
                  key={a.userId}
                  className="rounded-lg border border-primary/30 bg-primary/5 p-2 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{a.userName}</span>
                    <div className="flex items-center gap-1.5">
                      {memberCats.length > 1 ? (
                        <select
                          aria-label={`DOP category for ${a.userName}`}
                          value={a.dopCategoryId}
                          onChange={(e) => updateCrewCategory(a.userId, e.target.value)}
                          className="h-6 rounded border border-border bg-background px-1.5 text-[11px]"
                        >
                          {memberCats.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.code})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Badge variant="default" className="text-[10px] px-1.5 py-0">
                          {a.dopCategoryName}
                          {a.dopCategoryCode ? ` (${a.dopCategoryCode})` : ""}
                        </Badge>
                      )}
                      <button
                        type="button"
                        onClick={() => removeCrewMember(a.userId)}
                        aria-label={`Remove ${a.userName}`}
                        className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <Input
                    className="h-7 text-xs"
                    placeholder="Role note (e.g. A-Cam operator)"
                    value={a.roleNote}
                    onChange={(e) => updateCrewNote(a.userId, e.target.value)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Button
        onClick={submit}
        disabled={isSubmitting}
        className="w-full h-10 sm:h-9 font-medium"
      >
        {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {isEdit ? "Save shoot changes" : "Log checkout & schedule"}
      </Button>
    </div>
  );
}
