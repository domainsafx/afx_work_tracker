"use client";

import { CalendarOff, Lock } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";
import {
  formatDateKeyLong,
  parseDateKeyToCanonicalDate,
} from "@/lib/timezone";

export interface ApprovedLeaveSummary {
  _id?: string;
  leaveFrom: string;
  leaveTo: string;
  reason: string;
  status: "APPROVED";
}

interface LeaveDetailsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedDate: string | null;
  leave: ApprovedLeaveSummary | null;
}

function getInclusiveDayCount(leaveFrom: string, leaveTo: string): number {
  const start = parseDateKeyToCanonicalDate(leaveFrom);
  const end = parseDateKeyToCanonicalDate(leaveTo);
  const diffDays = Math.round((end.getTime() - start.getTime()) / 86400000);
  return Math.max(1, diffDays + 1);
}

export function LeaveDetailsDialog({
  open,
  onOpenChange,
  selectedDate,
  leave,
}: LeaveDetailsDialogProps) {
  if (!leave || !selectedDate) {
    return null;
  }

  const fromLabel = formatDate(leave.leaveFrom);
  const toLabel = formatDate(leave.leaveTo);
  const totalDays = getInclusiveDayCount(leave.leaveFrom, leave.leaveTo);
  const rangeLabel =
    fromLabel === toLabel
      ? `${fromLabel} (1 day)`
      : `${fromLabel} – ${toLabel} (${totalDays} days)`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
              <CalendarOff className="h-4 w-4 text-amber-600 shrink-0" />
              <span>{formatDateKeyLong(selectedDate)} (IST)</span>
            </DialogTitle>
            <Badge
              variant="warning"
              className="border-amber-300 bg-amber-100 text-amber-800"
            >
              {leave.status}
            </Badge>
          </div>
          <DialogDescription>
            Approved leave details for this calendar date.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wide text-amber-800/80">
                Leave start date
              </p>
              <p className="mt-0.5 font-semibold text-amber-950">{fromLabel}</p>
            </div>
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wide text-amber-800/80">
                Leave end date
              </p>
              <p className="mt-0.5 font-semibold text-amber-950">{toLabel}</p>
            </div>
            <div className="sm:col-span-2 border-t border-amber-200/80 pt-2.5">
              <p className="text-[11px] font-medium uppercase tracking-wide text-amber-800/80">
                Complete leave range
              </p>
              <p className="mt-0.5 font-medium text-amber-950">{rangeLabel}</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Reason
            </p>
            <div className="rounded-xl border border-border bg-secondary/30 p-3 text-sm text-foreground whitespace-pre-wrap">
              {leave.reason || "No reason provided."}
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Work Log submissions and correction requests are disabled on approved
              leave dates. Approved leave cannot be modified or cancelled from this
              calendar.
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
