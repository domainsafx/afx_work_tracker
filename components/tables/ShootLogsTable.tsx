"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  AlertTriangle,
  Ban,
  ChevronDown,
  ChevronUp,
  MapPin,
  PackageCheck,
  Pencil,
  RotateCcw,
  Users,
} from "lucide-react";
import { ShootReturnForm } from "@/components/forms/ShootReturnForm";
import { ShootLogForm } from "@/components/forms/ShootLogForm";
import { useUpdateShootLog } from "@/hooks/useShoots";
import type { IShootLog } from "@/types";

const CONDITION_TONE: Record<string, "success" | "destructive" | "warning"> = {
  OK: "success",
  DAMAGED: "destructive",
  MISSING: "warning",
};

function formatBookingWindow(log: IShootLog): string {
  if (!log.startAt || !log.endAt) {
    return formatDate(log.shootDate);
  }
  const startStr = formatDateTime(log.startAt);
  const inclusiveEndMs = new Date(log.endAt).getTime() - 1;
  const startDay = formatDate(log.startAt);
  const endDay = formatDate(new Date(inclusiveEndMs));
  if (startDay === endDay) {
    return `${startDay} (${startStr.split(", ").slice(1).join(", ")} – ${formatDateTime(log.endAt).split(", ").slice(1).join(", ")} IST)`;
  }
  return `${startDay} – ${endDay} (IST)`;
}

export function ShootLogsTable({
  logs,
  loading,
  canReturn,
  canManage = false,
  showOwner = false,
  emptyMessage = "No shoot equipment logs yet.",
}: {
  logs: IShootLog[];
  loading?: boolean;
  canReturn?: boolean;
  canManage?: boolean;
  showOwner?: boolean;
  emptyMessage?: string;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [returning, setReturning] = useState<IShootLog | null>(null);
  const [editing, setEditing] = useState<IShootLog | null>(null);
  const updateShoot = useUpdateShootLog();

  async function handleCancel(log: IShootLog) {
    const confirmed = window.confirm(
      `Cancel shoot "${log.shootTitle}"? Pending linked tasks will be cancelled and equipment/crew reservations released.`
    );
    if (!confirmed) return;
    try {
      await updateShoot.mutateAsync({
        id: log._id,
        input: { cancel: true, cancelReason: "Cancelled by administrator" },
      });
      toast.success("Shoot cancelled");
    } catch (err: any) {
      toast.error(err?.message ?? "Failed to cancel shoot");
    }
  }

  if (loading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-16" />
        ))}
      </div>
    );
  }

  if (!logs.length) {
    return (
      <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {logs.map((log) => {
        const isOpen = expanded === log._id;
        const isCancelled = Boolean(log.cancelledAt);
        const assignments = log.assignments ?? [];

        return (
          <div
            key={log._id}
            className={cn(
              "rounded-xl border border-border transition-colors",
              isCancelled && "opacity-75 bg-secondary/20"
            )}
          >
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 p-3.5 text-left min-h-[48px]"
              onClick={() => setExpanded(isOpen ? null : log._id)}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p
                    className={cn(
                      "truncate text-sm font-medium",
                      isCancelled && "line-through text-muted-foreground"
                    )}
                  >
                    {log.shootTitle}
                  </p>
                  {log.isUnreturned && !isCancelled && (
                    <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                      Pending Return
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5">
                  <span>{formatBookingWindow(log)}</span>
                  {log.location && <span>· {log.location}</span>}
                  {showOwner && <span>· {log.takenByName}</span>}
                  <span>· {log.items.length} item(s)</span>
                  {assignments.length > 0 && <span>· {assignments.length} crew</span>}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {isCancelled ? (
                  <Badge variant="secondary">Cancelled</Badge>
                ) : (
                  <Badge variant={log.status === "OUT" ? "warning" : "success"}>
                    {log.status === "OUT" ? "Out" : "Returned"}
                  </Badge>
                )}
                {isOpen ? (
                  <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                )}
              </div>
            </button>

            {isOpen && (
              <div className="space-y-3 border-t border-border p-3.5 sm:p-4">
                {isCancelled && (
                  <div className="flex items-center gap-2 rounded-lg border border-border bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
                    <Ban className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Cancelled {formatDateTime(log.cancelledAt!)}
                      {log.cancelReason ? ` — ${log.cancelReason}` : ""}
                    </span>
                  </div>
                )}

                {log.location && (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5" />
                    <span>{log.location}</span>
                  </div>
                )}

                {/* Equipment Breakdown */}
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">Equipment</p>
                  {log.items.map((item) => {
                    const returnedQty =
                      item.returnedQuantity !== undefined
                        ? item.returnedQuantity
                        : log.status === "RETURNED" && item.returnCondition !== "MISSING"
                          ? item.quantity
                          : 0;
                    const missingQty =
                      item.missingQuantity ??
                      (log.status === "RETURNED"
                        ? Math.max(0, item.quantity - returnedQty)
                        : 0);

                    return (
                      <div
                        key={item.equipment}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 px-3 py-2 text-xs"
                      >
                        <div className="space-y-0.5">
                          <span className="font-medium">
                            {item.equipmentName} × {item.quantity} checked out
                          </span>
                          {log.status === "RETURNED" && (
                            <div className="text-muted-foreground flex flex-wrap gap-2">
                              <span>Returned: {returnedQty}</span>
                              {missingQty > 0 && (
                                <span className="text-warning font-medium">
                                  Missing: {missingQty}
                                </span>
                              )}
                              {item.returnCondition === "DAMAGED" && (
                                <span className="text-destructive font-medium">
                                  Damaged
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {item.takeNote && (
                            <span className="text-muted-foreground">Taken: {item.takeNote}</span>
                          )}
                          {log.status === "RETURNED" && item.returnCondition && (
                            <Badge variant={CONDITION_TONE[item.returnCondition]}>
                              {item.returnCondition}
                            </Badge>
                          )}
                          {item.returnNote && (
                            <span className="text-muted-foreground">
                              Return: {item.returnNote}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Assigned Team */}
                {assignments.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Users className="h-3.5 w-3.5" /> Assigned crew
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {assignments.map((a) => (
                        <div
                          key={a.id}
                          className="rounded-lg border border-border bg-card px-2.5 py-1 text-xs"
                        >
                          <span className="font-medium">{a.userName ?? "Crew"}</span>
                          {a.dopCategoryCode && (
                            <span className="text-muted-foreground">
                              {" "}
                              · {a.dopCategoryName ?? a.dopCategoryCode} ({a.dopCategoryCode})
                            </span>
                          )}
                          {a.roleNote && (
                            <span className="text-muted-foreground"> — {a.roleNote}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="text-xs text-muted-foreground space-y-1">
                  <div>Checked out {formatDateTime(log.checkedOutAt)}</div>
                  {log.returnedAt && <div>Returned {formatDateTime(log.returnedAt)}</div>}
                  {log.returnNote && <div>Note: {log.returnNote}</div>}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {log.status === "OUT" && !isCancelled && canReturn && (
                    <Button
                      size="sm"
                      className="h-9"
                      onClick={() => setReturning(log)}
                    >
                      <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Log return
                    </Button>
                  )}
                  {!isCancelled && canManage && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9"
                        onClick={() => setEditing(log)}
                      >
                        <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit / Reschedule
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-9 text-destructive hover:text-destructive"
                        disabled={updateShoot.isPending}
                        onClick={() => handleCancel(log)}
                      >
                        <Ban className="mr-1.5 h-3.5 w-3.5" /> Cancel shoot
                      </Button>
                    </>
                  )}
                  {log.status === "RETURNED" && (
                    <p className="flex items-center gap-1.5 text-xs text-success">
                      <PackageCheck className="h-3.5 w-3.5" /> Return recorded
                    </p>
                  )}
                  {log.isUnreturned && !isCancelled && (
                    <p className="flex items-center gap-1.5 text-xs text-destructive">
                      <AlertTriangle className="h-3.5 w-3.5" /> Booking ended — equipment still unreturned
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}

      <Dialog open={!!returning} onOpenChange={(open) => !open && setReturning(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Log equipment return</DialogTitle>
            <DialogDescription>{returning?.shootTitle}</DialogDescription>
          </DialogHeader>
          {returning && (
            <ShootReturnForm log={returning} onSuccess={() => setReturning(null)} />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit & reschedule shoot</DialogTitle>
            <DialogDescription>{editing?.shootTitle}</DialogDescription>
          </DialogHeader>
          {editing && (
            <ShootLogForm shoot={editing} onSuccess={() => setEditing(null)} />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
