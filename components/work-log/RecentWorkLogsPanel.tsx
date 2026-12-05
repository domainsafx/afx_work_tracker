"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import {
  useRecentWorkLogs,
  type RecentWorkLogItem,
} from "@/hooks/useWorkLogs";
import { formatISTDateTime, formatDateKeyLong } from "@/lib/timezone";
import WorkLogCalendar from "@/components/dashboard/WorkLogCalendar";

import { Card, CardHeader, CardTitle, CardContent, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Search,
  RefreshCw,
  Calendar,
  Clock,
  X,
  ClipboardList,
  Eye,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

const DEPARTMENTS = [
  "ALL",
  "Editing",
  "Sound",
  "Production",
  "Graphics",
  "Direction",
  "Camera",
  "Management",
];

interface RecentWorkLogsPanelProps {
  compact?: boolean;
  limit?: number;
}

export function RecentWorkLogsPanel({
  compact = false,
  limit = 20,
}: RecentWorkLogsPanelProps) {
  const { data: session } = useSession();
  const role = (session?.user as any)?.role;

  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("ALL");
  const [date, setDate] = useState("");
  const [page, setPage] = useState(1);

  const [selectedEmployee, setSelectedEmployee] = useState<
    RecentWorkLogItem["employee"] | null
  >(null);
  const [detailLog, setDetailLog] = useState<RecentWorkLogItem | null>(null);

  const { items, pagination, loading, error, mutate } = useRecentWorkLogs({
    search: search.trim() || undefined,
    department: department !== "ALL" ? department : undefined,
    date: date || undefined,
    page,
    limit: compact ? 8 : limit,
  });

  if (role !== "ADMIN" && role !== "SUPER_ADMIN") {
    return null;
  }

  const hasActiveFilters = Boolean(search || department !== "ALL" || date);

  return (
    <>
      <Card className="shadow-xs">
        <CardHeader className="pb-3 border-b border-border/60">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <ClipboardList className="h-5 w-5 text-primary shrink-0" />
                <CardTitle className="text-base sm:text-lg">
                  Recent Worklogs (Employee-wise)
                </CardTitle>
              </div>
              <CardDescription className="mt-0.5 text-xs sm:text-sm">
                Latest daily worklog per employee sorted by recent activity (IST).
              </CardDescription>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {hasActiveFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setDepartment("ALL");
                    setDate("");
                    setPage(1);
                  }}
                  className="h-9 text-xs gap-1"
                >
                  <X className="h-3.5 w-3.5" /> Clear
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => mutate()}
                disabled={loading}
                className="h-9 min-h-[36px] text-xs gap-1.5"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                Refresh
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4 space-y-4">
          {/* Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <Input
                placeholder="Search employee name or ID..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="pl-9 h-10 min-h-[40px] text-sm"
              />
            </div>

            <select
              value={department}
              aria-label="Filter recent worklogs by department"
              onChange={(e) => {
                setDepartment(e.target.value);
                setPage(1);
              }}
              className="h-10 min-h-[40px] px-3 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            >
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {d === "ALL" ? "All Departments" : d}
                </option>
              ))}
            </select>

            <Input
              type="date"
              value={date}
              aria-label="Filter recent worklogs by IST date"
              onChange={(e) => {
                setDate(e.target.value);
                setPage(1);
              }}
              className="h-10 min-h-[40px] text-sm"
            />
          </div>

          {loading ? (
            <div className="space-y-2 py-2">
              {Array.from({ length: compact ? 4 : 6 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full rounded-xl" />
              ))}
            </div>
          ) : error ? (
            <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-6 text-center text-sm text-destructive">
              {error}
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
              No employee worklogs found matching your current filters.
            </div>
          ) : (
            <>
              {/* Mobile Card View (< md) */}
              <div className="space-y-3 md:hidden">
                {items.map((row) => {
                  const log = row.latestWorkLog;
                  return (
                    <div
                      key={row.employee._id}
                      className="rounded-xl border border-border bg-card p-4 space-y-3 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="font-semibold text-sm text-foreground truncate">
                            {row.employee.name}
                          </h4>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground mt-0.5">
                            {row.employee.employeeId && (
                              <span className="font-mono text-[11px]">
                                {row.employee.employeeId}
                              </span>
                            )}
                            <span>•</span>
                            <span>{row.employee.department || "Unassigned"}</span>
                          </div>
                        </div>

                        {log ? (
                          <Badge variant="success" className="text-[10px] shrink-0">
                            {log.dateKey}
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="text-[10px] shrink-0">
                            No logs
                          </Badge>
                        )}
                      </div>

                      {log ? (
                        <div className="space-y-1.5 text-xs border-y border-border/60 py-2">
                          <p className="text-foreground line-clamp-2 whitespace-pre-wrap">
                            {log.summary}
                          </p>
                          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                            <Clock className="h-3 w-3 shrink-0" />
                            <span>
                              Updated {formatISTDateTime(log.lastUpdatedAt)} IST
                            </span>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground italic border-y border-border/60 py-2">
                          No daily worklog submitted yet.
                        </p>
                      )}

                      <div className="flex items-center gap-2">
                        {log && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="flex-1 text-xs h-10 min-h-[44px]"
                            onClick={() => setDetailLog(row)}
                          >
                            <Eye className="h-3.5 w-3.5 mr-1.5" /> Summary
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          className="flex-1 text-xs h-10 min-h-[44px]"
                          onClick={() => setSelectedEmployee(row.employee)}
                        >
                          <Calendar className="h-3.5 w-3.5 mr-1.5" /> Calendar
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View (>= md) */}
              <div className="hidden md:block rounded-xl border border-border/60 overflow-hidden">
                <Table>
                  <TableHeader className="bg-secondary/30">
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Work Date (IST)</TableHead>
                      <TableHead>Last Updated (IST)</TableHead>
                      <TableHead className="max-w-sm">Work Summary</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((row) => {
                      const log = row.latestWorkLog;
                      return (
                        <TableRow key={row.employee._id}>
                          <TableCell>
                            <div className="font-semibold text-sm text-foreground">
                              {row.employee.name}
                            </div>
                            <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                              {row.employee.employeeId && (
                                <span className="font-mono">{row.employee.employeeId}</span>
                              )}
                              <span>•</span>
                              <span>{row.employee.role.replace("_", " ")}</span>
                            </div>
                          </TableCell>

                          <TableCell className="text-sm">
                            {row.employee.department || "—"}
                          </TableCell>

                          <TableCell className="whitespace-nowrap">
                            {log ? (
                              <div className="space-y-0.5">
                                <span className="text-sm font-medium text-foreground">
                                  {log.dateKey}
                                </span>
                                {log.source === "CORRECTION_REQUEST" && (
                                  <Badge variant="secondary" className="ml-1.5 text-[10px]">
                                    Corrected
                                  </Badge>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground italic">—</span>
                            )}
                          </TableCell>

                          <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                            {log ? `${formatISTDateTime(log.lastUpdatedAt)} IST` : "—"}
                          </TableCell>

                          <TableCell className="max-w-sm">
                            {log ? (
                              <div className="space-y-1">
                                <p className="text-sm text-foreground line-clamp-2">
                                  {log.summary}
                                </p>
                                {log.activities && log.activities.length > 0 && (
                                  <Badge variant="outline" className="text-[10px]">
                                    {log.activities.length}{" "}
                                    {log.activities.length === 1 ? "activity" : "activities"}
                                  </Badge>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground italic">
                                No worklog recorded
                              </span>
                            )}
                          </TableCell>

                          <TableCell className="text-right whitespace-nowrap">
                            <div className="flex justify-end gap-1.5">
                              {log && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 text-xs"
                                  onClick={() => setDetailLog(row)}
                                >
                                  <Eye className="h-3.5 w-3.5 mr-1" /> View
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 text-xs"
                                onClick={() => setSelectedEmployee(row.employee)}
                              >
                                <Calendar className="h-3.5 w-3.5 mr-1" /> Calendar
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Pagination */}
              {!compact && pagination.totalPages > 1 && (
                <div className="flex items-center justify-between pt-3 text-xs text-muted-foreground">
                  <span>
                    Page {pagination.page} of {pagination.totalPages} ({pagination.total} employees)
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="h-8 px-2.5"
                    >
                      <ChevronLeft className="h-3.5 w-3.5 mr-1" /> Prev
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page >= pagination.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className="h-8 px-2.5"
                    >
                      Next <ChevronRight className="h-3.5 w-3.5 ml-1" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Worklog Summary Detail Modal */}
      <Dialog
        open={Boolean(detailLog)}
        onOpenChange={(open) => !open && setDetailLog(null)}
      >
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{detailLog?.employee.name} — Worklog Summary</DialogTitle>
            <DialogDescription>
              {detailLog?.latestWorkLog
                ? `${formatDateKeyLong(detailLog.latestWorkLog.dateKey)} (IST)`
                : ""}
            </DialogDescription>
          </DialogHeader>

          {detailLog?.latestWorkLog && (
            <div className="space-y-4 text-sm py-2">
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                {detailLog.employee.employeeId && (
                  <Badge variant="outline" className="font-mono">
                    {detailLog.employee.employeeId}
                  </Badge>
                )}
                {detailLog.employee.department && (
                  <Badge variant="secondary">{detailLog.employee.department}</Badge>
                )}
                <span>
                  Last Updated: {formatISTDateTime(detailLog.latestWorkLog.lastUpdatedAt)} IST
                </span>
              </div>

              {detailLog.latestWorkLog.activities &&
                detailLog.latestWorkLog.activities.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Activities ({detailLog.latestWorkLog.activities.length})
                    </p>
                    <div className="space-y-1.5">
                      {detailLog.latestWorkLog.activities.map((act, idx) => (
                        <div
                          key={idx}
                          className="rounded-lg border border-border/70 bg-secondary/20 p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2 font-medium text-foreground">
                            <span>{act.title}</span>
                            {act.status && (
                              <Badge variant="outline" className="text-[10px]">
                                {act.status}
                              </Badge>
                            )}
                          </div>
                          {act.description && (
                            <p className="mt-1 text-muted-foreground">{act.description}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                  Summary
                </p>
                <p className="rounded-lg border border-border/60 bg-background p-3 whitespace-pre-wrap">
                  {detailLog.latestWorkLog.summary}
                </p>
              </div>

              {detailLog.latestWorkLog.blockers && (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                    Blockers
                  </p>
                  <p className="rounded-lg border border-border/60 bg-background p-3 whitespace-pre-wrap">
                    {detailLog.latestWorkLog.blockers}
                  </p>
                </div>
              )}

              {detailLog.latestWorkLog.notes && (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                    Notes
                  </p>
                  <p className="rounded-lg border border-border/60 bg-background p-3 whitespace-pre-wrap">
                    {detailLog.latestWorkLog.notes}
                  </p>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Employee Monthly Calendar Drill-down Modal */}
      <Dialog
        open={Boolean(selectedEmployee)}
        onOpenChange={(open) => !open && setSelectedEmployee(null)}
      >
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {selectedEmployee?.name} — Work Log Calendar
            </DialogTitle>
            <DialogDescription>
              {selectedEmployee?.employeeId ? `${selectedEmployee.employeeId} • ` : ""}
              {selectedEmployee?.department || "General"}
            </DialogDescription>
          </DialogHeader>

          {selectedEmployee && (
            <WorkLogCalendar
              employeeId={selectedEmployee._id}
              employeeName={selectedEmployee.name}
              readOnly
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
