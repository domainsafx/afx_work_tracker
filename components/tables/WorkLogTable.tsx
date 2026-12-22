"use client";

import { useState } from "react";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/utils";
import { ClipboardList, Eye, FileText } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

export interface WorkLogEntry {
  _id: string;
  date: string | Date;
  employeeName?: string;
  employeeEmail?: string;
  tasksCompleted?: string;
  blockers?: string;
  notes?: string;
  hoursWorked?: number;
  status?: string;
}

interface WorkLogTableProps {
  logs: WorkLogEntry[];
  loading?: boolean;
  canManage?: boolean;
}

export function WorkLogTable({ logs = [], loading = false, canManage = false }: WorkLogTableProps) {
  const [selectedLog, setSelectedLog] = useState<WorkLogEntry | null>(null);

  if (loading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full rounded-xl" />
        ))}
      </div>
    );
  }

  if (!logs.length) {
    return (
      <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        No work log entries found.
      </div>
    );
  }

  return (
    <>
      {/* Mobile Card View (< md) */}
      <div className="space-y-3 md:hidden">
        {logs.map((log) => (
          <div key={log._id} className="rounded-xl border border-border bg-card p-4 space-y-3 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold text-foreground text-sm block">
                  {formatDate(log.date)}
                </span>
                {log.employeeName && (
                  <span className="text-xs text-muted-foreground block truncate">
                    {log.employeeName}
                  </span>
                )}
              </div>
              <Badge variant="secondary" className="text-[10px] px-2 py-0.5">
                {log.status ?? "Logged"}
              </Badge>
            </div>

            {log.tasksCompleted && (
              <p className="text-xs text-muted-foreground line-clamp-2">
                {log.tasksCompleted}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1 border-t border-border/60">
              <Button
                variant="outline"
                size="sm"
                className="w-full text-xs h-11 min-h-[44px]"
                aria-label={`View work log for ${formatDate(log.date)}`}
                onClick={() => setSelectedLog(log)}
              >
                <Eye className="h-3.5 w-3.5 mr-1.5" /> View Details
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* Desktop Table View (>= md) */}
      <div className="hidden md:block rounded-xl border border-border overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              {canManage && <TableHead>Employee</TableHead>}
              <TableHead>Work Summary</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {logs.map((log) => (
              <TableRow key={log._id}>
                <TableCell className="font-medium whitespace-nowrap">
                  {formatDate(log.date)}
                </TableCell>
                {canManage && (
                  <TableCell className="whitespace-nowrap">
                    {log.employeeName ?? "—"}
                  </TableCell>
                )}
                <TableCell className="max-w-md truncate">
                  {log.tasksCompleted || "—"}
                </TableCell>
                <TableCell>
                  <Badge variant="secondary" className="text-xs">
                    {log.status ?? "Logged"}
                  </Badge>
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 min-h-[36px]"
                    aria-label={`View log for ${formatDate(log.date)}`}
                    onClick={() => setSelectedLog(log)}
                  >
                    <Eye className="h-3.5 w-3.5 mr-1" /> View
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Detail Dialog */}
      {selectedLog && (
        <Dialog open={!!selectedLog} onOpenChange={(open) => !open && setSelectedLog(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-primary" />
                Work Log Details
              </DialogTitle>
              <DialogDescription>
                {formatDate(selectedLog.date)} {selectedLog.employeeName ? `• ${selectedLog.employeeName}` : ""}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3.5 py-2 text-sm">
              <div>
                <span className="text-xs font-semibold uppercase text-muted-foreground block mb-1">
                  Completed Work
                </span>
                <p className="rounded-lg bg-secondary/40 p-3 text-xs leading-relaxed text-foreground whitespace-pre-wrap">
                  {selectedLog.tasksCompleted || "No tasks recorded."}
                </p>
              </div>

              {selectedLog.blockers && (
                <div>
                  <span className="text-xs font-semibold uppercase text-muted-foreground block mb-1">
                    Blockers
                  </span>
                  <p className="rounded-lg bg-destructive/10 p-3 text-xs leading-relaxed text-destructive whitespace-pre-wrap">
                    {selectedLog.blockers}
                  </p>
                </div>
              )}

              {selectedLog.notes && (
                <div>
                  <span className="text-xs font-semibold uppercase text-muted-foreground block mb-1">
                    Additional Notes
                  </span>
                  <p className="rounded-lg bg-secondary/40 p-3 text-xs leading-relaxed text-foreground whitespace-pre-wrap">
                    {selectedLog.notes}
                  </p>
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
