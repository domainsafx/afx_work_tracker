"use client";

import { useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import {
  addDays,
  addMonths,
  addWeeks,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  startOfMonth,
  startOfWeek,
  subDays,
  subMonths,
  subWeeks,
} from "date-fns";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  MapPin,
  Pencil,
  Plus,
  Users,
} from "lucide-react";
import { useShootCalendar, useUpdateShootLog } from "@/hooks/useShoots";
import { ShootLogForm } from "@/components/forms/ShootLogForm";
import { ShootReturnForm } from "@/components/forms/ShootReturnForm";
import { canViewShootLogOf } from "@/utils/permissions";
import type { IShootLog } from "@/types";

function toIstDateKey(date: Date | string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(date));
}

function toIstTimeLabel(date: Date | string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(date));
}

function formatBookingSummary(shoot: IShootLog): string {
  if (!shoot.startAt || !shoot.endAt) {
    return formatDate(shoot.shootDate);
  }
  const startKey = toIstDateKey(shoot.startAt);
  const inclusiveEndMs = new Date(shoot.endAt).getTime() - 1;
  const endKey = toIstDateKey(new Date(inclusiveEndMs));
  const startT = toIstTimeLabel(shoot.startAt);
  const endT = toIstTimeLabel(shoot.endAt);
  const isFullDayBoundary =
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(shoot.startAt)) === "00:00" &&
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(shoot.endAt)) === "00:00";

  if (isFullDayBoundary) {
    return startKey === endKey
      ? `${formatDate(shoot.startAt)} (All day IST)`
      : `${formatDate(shoot.startAt)} – ${formatDate(new Date(inclusiveEndMs))} (IST)`;
  }

  if (startKey === endKey) {
    return `${formatDate(shoot.startAt)} · ${startT} – ${endT} IST`;
  }
  return `${formatDateTime(shoot.startAt)} – ${formatDateTime(shoot.endAt)} IST`;
}

function getShootIstDayKeys(shoot: IShootLog): string[] {
  if (!shoot.startAt || !shoot.endAt) {
    return [shoot.shootDateKey || toIstDateKey(shoot.shootDate)];
  }
  const startKey = toIstDateKey(shoot.startAt);
  const inclusiveEndMs = Math.max(
    new Date(shoot.startAt).getTime(),
    new Date(shoot.endAt).getTime() - 1
  );
  const endKey = toIstDateKey(new Date(inclusiveEndMs));

  const keys: string[] = [];
  let cursor = new Date(`${startKey}T00:00:00.000Z`);
  const endCursor = new Date(`${endKey}T00:00:00.000Z`);
  let guard = 0;
  while (cursor <= endCursor && guard < 62) {
    keys.push(cursor.toISOString().slice(0, 10));
    cursor = new Date(cursor.getTime() + 86400000);
    guard += 1;
  }
  return keys;
}

export function ShootCalendar({ canAdd = false }: { canAdd?: boolean }) {
  const { data: session } = useSession();
  const role = (session?.user as any)?.role;
  const userId = session?.user?.id as string | undefined;

  const [anchor, setAnchor] = useState(new Date());
  const [viewMode, setViewMode] = useState<"month" | "week" | "day">("month");
  const year = anchor.getFullYear();
  const month = anchor.getMonth() + 1;

  const { data, isLoading } = useShootCalendar(year, month);
  const updateShoot = useUpdateShootLog();

  // Deduplicate shoots by ID in case the API returns any overlapping records
  const shoots = useMemo(() => {
    const seen = new Set<string>();
    const unique: IShootLog[] = [];
    for (const s of data?.items ?? []) {
      if (!seen.has(s._id)) {
        seen.add(s._id);
        unique.push(s);
      }
    }
    return unique;
  }, [data]);

  const [addingDate, setAddingDate] = useState<string | null>(null);
  const [viewing, setViewing] = useState<IShootLog | null>(null);
  const [editing, setEditing] = useState<IShootLog | null>(null);
  const [mobileMode, setMobileMode] = useState<"agenda" | "grid">("agenda");

  const days = useMemo(() => {
    if (viewMode === "day") {
      return [anchor];
    }
    if (viewMode === "week") {
      return eachDayOfInterval({
        start: startOfWeek(anchor),
        end: endOfWeek(anchor),
      });
    }
    return eachDayOfInterval({
      start: startOfWeek(startOfMonth(anchor)),
      end: endOfWeek(endOfMonth(anchor)),
    });
  }, [anchor, viewMode]);

  const shootsByDay = useMemo(() => {
    const map = new Map<string, IShootLog[]>();
    const seenPerDay = new Map<string, Set<string>>();
    for (const shoot of shoots) {
      for (const key of getShootIstDayKeys(shoot)) {
        if (!seenPerDay.has(key)) seenPerDay.set(key, new Set());
        if (seenPerDay.get(key)!.has(shoot._id)) continue;
        seenPerDay.get(key)!.add(shoot._id);
        if (!map.has(key)) map.set(key, []);
        map.get(key)!.push(shoot);
      }
    }
    return map;
  }, [shoots]);

  const sortedShoots = useMemo(() => {
    return [...shoots].sort(
      (a, b) =>
        new Date(a.startAt ?? a.shootDate).getTime() -
        new Date(b.startAt ?? b.shootDate).getTime()
    );
  }, [shoots]);

  const canManageViewing =
    !!viewing && userId
      ? canViewShootLogOf(role, userId, viewing.takenBy, viewing.takenByRole)
      : false;

  function stepPrev() {
    setAnchor((a) =>
      viewMode === "month"
        ? subMonths(a, 1)
        : viewMode === "week"
          ? subWeeks(a, 1)
          : subDays(a, 1)
    );
  }

  function stepNext() {
    setAnchor((a) =>
      viewMode === "month"
        ? addMonths(a, 1)
        : viewMode === "week"
          ? addWeeks(a, 1)
          : addDays(a, 1)
    );
  }

  const headerTitle =
    viewMode === "month"
      ? format(anchor, "MMMM yyyy")
      : viewMode === "week"
        ? `${format(startOfWeek(anchor), "MMM d")} – ${format(endOfWeek(anchor), "MMM d, yyyy")}`
        : format(anchor, "EEEE, MMM d, yyyy");

  async function handleCancelViewing(shoot: IShootLog) {
    const confirmed = window.confirm(
      `Cancel shoot "${shoot.shootTitle}"? Pending linked tasks will be cancelled and reservations released.`
    );
    if (!confirmed) return;
    try {
      const updated = await updateShoot.mutateAsync({
        id: shoot._id,
        input: { cancel: true, cancelReason: "Cancelled from calendar" },
      });
      toast.success("Shoot cancelled");
      setViewing(updated);
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to cancel shoot");
    }
  }

  if (isLoading) {
    return (
      <div className="grid grid-cols-2 gap-2 md:grid-cols-7">
        {Array.from({ length: 14 }).map((_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Calendar Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 sm:gap-2">
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9"
            aria-label="Previous period"
            onClick={stepPrev}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="min-w-36 sm:min-w-48 text-center text-sm font-semibold">
            {headerTitle}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9"
            aria-label="Next period"
            onClick={stepNext}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-9 text-xs"
            onClick={() => setAnchor(new Date())}
          >
            Today
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Month / Week / Day switcher */}
          <div className="flex rounded-lg border border-border bg-secondary/30 p-0.5 text-xs">
            {(["month", "week", "day"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={cn(
                  "rounded px-2.5 py-1 font-medium capitalize transition-colors",
                  viewMode === mode
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {mode}
              </button>
            ))}
          </div>

          {/* Mobile Agenda vs Grid Toggle (Month view) */}
          {viewMode === "month" && (
            <div className="flex md:hidden rounded-lg border border-border bg-secondary/30 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMobileMode("agenda")}
                className={cn(
                  "rounded px-2.5 py-1 font-medium transition-colors",
                  mobileMode === "agenda"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground"
                )}
              >
                Agenda
              </button>
              <button
                type="button"
                onClick={() => setMobileMode("grid")}
                className={cn(
                  "rounded px-2.5 py-1 font-medium transition-colors",
                  mobileMode === "grid"
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground"
                )}
              >
                Grid
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Day View */}
      {viewMode === "day" && (
        <div className="space-y-2.5">
          {(() => {
            const key = format(anchor, "yyyy-MM-dd");
            const dayShoots = shootsByDay.get(key) ?? [];
            return (
              <>
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted-foreground">
                    {dayShoots.length} shoot(s) on {format(anchor, "MMMM d, yyyy")}
                  </p>
                  {canAdd && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => setAddingDate(key)}
                    >
                      <Plus className="mr-1 h-3.5 w-3.5" /> Add shoot
                    </Button>
                  )}
                </div>
                {dayShoots.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                    No shoots scheduled for this day.
                  </div>
                ) : (
                  dayShoots.map((shoot) => {
                    const isCancelled = Boolean(shoot.cancelledAt);
                    return (
                      <div
                        key={shoot._id}
                        onClick={() => setViewing(shoot)}
                        className={cn(
                          "cursor-pointer rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40",
                          isCancelled && "opacity-70"
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={cn(
                              "font-semibold text-sm",
                              isCancelled && "line-through text-muted-foreground"
                            )}
                          >
                            {shoot.shootTitle}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {isCancelled ? (
                              <Badge variant="secondary">Cancelled</Badge>
                            ) : (
                              <Badge variant={shoot.status === "OUT" ? "warning" : "success"}>
                                {shoot.status === "OUT" ? "Out" : "Returned"}
                              </Badge>
                            )}
                          </div>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {formatBookingSummary(shoot)}
                        </p>
                        {(shoot.assignments?.length ?? 0) > 0 && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Crew:{" "}
                            {shoot.assignments!
                              .map((a) => `${a.userName ?? "Crew"} (${a.dopCategoryCode ?? "DOP"})`)
                              .join(", ")}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
              </>
            );
          })()}
        </div>
      )}

      {/* Week View */}
      {viewMode === "week" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2">
          {days.map((day) => {
            const key = format(day, "yyyy-MM-dd");
            const dayShoots = shootsByDay.get(key) ?? [];
            const isToday = isSameDay(day, new Date());
            return (
              <div
                key={key}
                className={cn(
                  "flex flex-col gap-2 rounded-xl border border-border p-2.5 min-h-[130px]",
                  isToday && "border-primary/60 bg-primary/5"
                )}
              >
                <div className="flex items-center justify-between">
                  <span className={cn("text-xs font-semibold", isToday && "text-primary")}>
                    {format(day, "EEE d")}
                  </span>
                  {canAdd && (
                    <button
                      type="button"
                      onClick={() => setAddingDate(key)}
                      className="text-muted-foreground hover:text-primary"
                      title="Add shoot"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {dayShoots.length === 0 ? (
                  <span className="text-[11px] text-muted-foreground">No shoots</span>
                ) : (
                  <div className="space-y-1.5">
                    {dayShoots.map((shoot) => {
                      const isCancelled = Boolean(shoot.cancelledAt);
                      return (
                        <button
                          key={shoot._id}
                          type="button"
                          onClick={() => setViewing(shoot)}
                          className={cn(
                            "w-full rounded-lg p-1.5 text-left text-[11px] transition-colors",
                            isCancelled
                              ? "bg-secondary/50 text-muted-foreground line-through"
                              : "bg-primary/10 text-primary hover:bg-primary/20"
                          )}
                        >
                          <div className="font-medium truncate">{shoot.shootTitle}</div>
                          {(shoot.assignments?.length ?? 0) > 0 && (
                            <div className="truncate text-[10px] opacity-80">
                              {shoot.assignments!.map((a) => a.userName).join(", ")}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Mobile Agenda List View (Month view on < md) */}
      {viewMode === "month" && (
        <div className={cn("space-y-2 md:hidden", mobileMode !== "agenda" && "hidden")}>
          {sortedShoots.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No shoots scheduled for {format(anchor, "MMMM yyyy")}.
            </div>
          ) : (
            sortedShoots.map((shoot) => {
              const isCancelled = Boolean(shoot.cancelledAt);
              return (
                <div
                  key={shoot._id}
                  onClick={() => setViewing(shoot)}
                  className={cn(
                    "flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-card-foreground shadow-sm active:bg-secondary/40 cursor-pointer",
                    isCancelled && "opacity-75"
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-primary">
                        {formatBookingSummary(shoot)}
                      </span>
                      {isCancelled ? (
                        <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                          Cancelled
                        </Badge>
                      ) : (
                        <Badge
                          variant={shoot.status === "OUT" ? "warning" : "success"}
                          className="text-[10px] px-1.5 py-0"
                        >
                          {shoot.status === "OUT" ? "Out" : "Returned"}
                        </Badge>
                      )}
                    </div>
                    <div
                      className={cn(
                        "mt-1 font-medium text-sm truncate",
                        isCancelled && "line-through text-muted-foreground"
                      )}
                    >
                      {shoot.shootTitle}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground flex flex-wrap items-center gap-x-2">
                      <span>{shoot.takenByName}</span>
                      {shoot.location && <span>· {shoot.location}</span>}
                      <span>· {shoot.items.length} items</span>
                      {(shoot.assignments?.length ?? 0) > 0 && (
                        <span>· {shoot.assignments!.length} crew</span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Month Grid View */}
      {viewMode === "month" && (
        <div className={cn("w-full", mobileMode !== "grid" && "hidden md:block")}>
          <div className="w-full space-y-1.5">
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center text-xs font-medium text-muted-foreground">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                <div key={d} className="py-1">
                  {d}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1 sm:gap-1.5 auto-rows-[4.5rem] sm:auto-rows-[6.5rem] md:auto-rows-[7.5rem]">
              {days.map((day) => {
                const key = format(day, "yyyy-MM-dd");
                const dayShoots = shootsByDay.get(key) ?? [];
                const inMonth = isSameMonth(day, anchor);
                const isToday = isSameDay(day, new Date());

                return (
                  <div
                    key={key}
                    className={cn(
                      "group relative flex flex-col gap-1 overflow-hidden rounded-xl border border-border p-1 text-left",
                      !inMonth && "opacity-40",
                      isToday && "border-primary/60 bg-primary/5",
                      dayShoots.length > 0 && "border-primary/40 bg-primary/5"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className={cn("text-xs font-medium", isToday && "text-primary")}>
                        {format(day, "d")}
                      </span>
                      {canAdd && (
                        <button
                          type="button"
                          onClick={() => setAddingDate(key)}
                          className="hidden text-muted-foreground hover:text-primary group-hover:block"
                          title="Add shoot"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <div className="flex-1 space-y-1 overflow-y-auto">
                      {dayShoots.map((shoot) => {
                        const isCancelled = Boolean(shoot.cancelledAt);
                        return (
                          <button
                            key={shoot._id}
                            type="button"
                            onClick={() => setViewing(shoot)}
                            title={shoot.shootTitle}
                            className={cn(
                              "flex w-full items-center gap-1 rounded-lg p-1 text-left font-medium leading-tight",
                              isCancelled
                                ? "bg-secondary/60 text-muted-foreground line-through"
                                : "bg-primary/10 text-primary hover:bg-primary/20"
                            )}
                          >
                            <Clapperboard className="h-2.5 w-2.5 shrink-0 hidden sm:inline" />
                            <span className="flex-1 truncate text-[10px] sm:text-[11px]">
                              {shoot.shootTitle}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Add a shoot directly from the calendar */}
      <Dialog open={!!addingDate} onOpenChange={(open) => !open && setAddingDate(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Schedule shoot & equipment checkout</DialogTitle>
            <DialogDescription>
              {addingDate
                ? format(new Date(`${addingDate}T00:00:00`), "MMMM d, yyyy")
                : "Select equipment and crew for the shoot."}
            </DialogDescription>
          </DialogHeader>
          {addingDate && (
            <ShootLogForm defaultDate={addingDate} onSuccess={() => setAddingDate(null)} />
          )}
        </DialogContent>
      </Dialog>

      {/* Shoot detail / edit / cancel / mark returned */}
      <Dialog open={!!viewing} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className={cn(viewing?.cancelledAt && "line-through text-muted-foreground")}>
              {viewing?.shootTitle}
            </DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-2">
              {viewing && (
                <span className="flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  {formatBookingSummary(viewing)}
                </span>
              )}
              {viewing?.location && (
                <span className="flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" />
                  {viewing.location}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          {viewing && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>Booked by {viewing.takenByName}</span>
                <div className="flex items-center gap-1.5">
                  {viewing.cancelledAt ? (
                    <Badge variant="secondary">Cancelled</Badge>
                  ) : (
                    <Badge variant={viewing.status === "OUT" ? "warning" : "success"}>
                      {viewing.status === "OUT" ? "Out" : "Returned"}
                    </Badge>
                  )}
                </div>
              </div>

              {viewing.cancelledAt && (
                <div className="flex items-center gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
                  <Ban className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Cancelled {formatDateTime(viewing.cancelledAt)}
                    {viewing.cancelReason ? ` — ${viewing.cancelReason}` : ""}
                  </span>
                </div>
              )}

              {/* Equipment list */}
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">Equipment booked</p>
                {viewing.items.map((item) => (
                  <div
                    key={item.equipment}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 px-3 py-2 text-xs"
                  >
                    <span className="font-medium">
                      {item.equipmentName} × {item.quantity}
                    </span>
                    {viewing.status === "RETURNED" && item.returnCondition && (
                      <Badge
                        variant={
                          item.returnCondition === "OK"
                            ? "success"
                            : item.returnCondition === "DAMAGED"
                              ? "destructive"
                              : "warning"
                        }
                      >
                        {item.returnCondition}
                      </Badge>
                    )}
                  </div>
                ))}
              </div>

              {/* Assigned crew */}
              {(viewing.assignments?.length ?? 0) > 0 && (
                <div className="space-y-1.5">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Users className="h-3.5 w-3.5" /> Assigned crew
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {viewing.assignments!.map((a) => (
                      <Badge key={a.id} variant="outline" className="text-xs font-normal">
                        {a.userName ?? "Crew"}
                        {a.dopCategoryCode ? ` (${a.dopCategoryCode})` : ""}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {/* Admin actions: Edit / Reschedule & Cancel */}
              {canAdd && !viewing.cancelledAt && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const target = viewing;
                      setViewing(null);
                      setEditing(target);
                    }}
                  >
                    <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit / Reschedule
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    disabled={updateShoot.isPending}
                    onClick={() => handleCancelViewing(viewing)}
                  >
                    <Ban className="mr-1.5 h-3.5 w-3.5" /> Cancel shoot
                  </Button>
                </div>
              )}

              {/* Return form if OUT and authorized */}
              {viewing.status === "OUT" && !viewing.cancelledAt && canManageViewing && (
                <div className="border-t border-border pt-3">
                  <ShootReturnForm log={viewing} onSuccess={() => setViewing(null)} />
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit / Reschedule Shoot from Calendar */}
      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit & reschedule shoot</DialogTitle>
            <DialogDescription>{editing?.shootTitle}</DialogDescription>
          </DialogHeader>
          {editing && <ShootLogForm shoot={editing} onSuccess={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
