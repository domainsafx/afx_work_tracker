"use client";

import { useState } from "react";
import Link from "next/link";
import {
  CalendarDays,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ClipboardCheck,
  FileWarning,
  ArrowRight,
} from "lucide-react";
import { StatCard } from "@/components/dashboard/StatCard";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboardStats } from "@/hooks/useDashboardStats";
import { useTasks } from "@/hooks/useTasks";
import { useMyAttendance, useTodayWorkLog } from "@/hooks/useWorkLogs";
import { TaskTable } from "@/components/tables/TaskTable";
import { CorrectionRequestsPanel } from "@/components/work-log/CorrectionRequestsPanel";
import { CorrectionRequestModal } from "@/components/work-log/CorrectionRequestModal";
import { formatISTDateTime, getISTTodayDateKey } from "@/lib/timezone";

export function EmployeeOverview() {
  const { data: stats, isLoading } = useDashboardStats();
  const { data: myTasks, isLoading: tasksLoading } = useTasks({ limit: "8" });
  const { workLog: todayWorkLog, loading: workLogLoading } = useTodayWorkLog();
  const { data: myAttendance, mutate: mutateAttendance } = useMyAttendance();

  const [correctionDate, setCorrectionDate] = useState<string | null>(null);

  if (isLoading || !stats) {
    return (
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-20 sm:h-24 rounded-xl" />
        ))}
      </div>
    );
  }

  const todayKey = myAttendance?.todayKey ?? getISTTodayDateKey();
  const autoLeaves = myAttendance?.autoMarkedLeaveDates ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">My dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Here&apos;s what&apos;s on your plate today, welcome back to AFX Digital.
        </p>
      </div>

      {/* Today's Worklog & Attendance Status Card (IST) */}
      <Card className="border-primary/20 bg-card shadow-xs">
        <CardContent className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                todayWorkLog
                  ? "bg-success/10 text-success"
                  : "bg-warning/10 text-warning"
              }`}
            >
              <ClipboardCheck className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-semibold text-foreground">
                  Today&apos;s Worklog &amp; Attendance ({todayKey} IST)
                </h2>
                {workLogLoading ? (
                  <Skeleton className="h-5 w-20" />
                ) : todayWorkLog ? (
                  <Badge variant="success">Submitted • Present</Badge>
                ) : (
                  <Badge variant="warning">Pending Submission</Badge>
                )}
              </div>
              <p className="text-xs sm:text-sm text-muted-foreground">
                {todayWorkLog
                  ? `Submitted at ${formatISTDateTime(
                      todayWorkLog.lastUpdatedAt || todayWorkLog.submittedAt || todayWorkLog.createdAt
                    )} IST. Missing a day marks automatic Leave after IST day close.`
                  : "Submit your daily worklog before the IST calendar day ends to be marked Present."}
              </p>
            </div>
          </div>

          <Link href="/dashboard/work-log" className="shrink-0">
            <Button size="sm" variant={todayWorkLog ? "outline" : "default"} className="w-full sm:w-auto gap-1.5 h-10">
              <span>{todayWorkLog ? "View / Update Today's Log" : "Submit Worklog"}</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </CardContent>
      </Card>

      {/* Automatic Leave Alert Banner for Applicable Past Dates */}
      {autoLeaves.length > 0 && (
        <Card className="border-destructive/30 bg-destructive/5 shadow-xs">
          <CardContent className="p-4 sm:p-5 space-y-3">
            <div className="flex items-center gap-2 text-destructive font-semibold text-sm">
              <FileWarning className="h-4 w-4 shrink-0" />
              <span>
                Automatic Leave Marked ({autoLeaves.length}{" "}
                {autoLeaves.length === 1 ? "date" : "dates"})
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              No daily worklog was recorded on the IST dates below. If you worked on any of these days, submit a Correction Request for Admin approval.
            </p>
            <div className="flex flex-wrap gap-2">
              {autoLeaves.slice(0, 6).map((lv) => (
                <div
                  key={lv._id}
                  className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-background px-3 py-1.5 text-xs"
                >
                  <span className="font-mono font-semibold text-foreground">{lv.dateKey}</span>
                  <Badge variant="destructive" className="text-[10px]">
                    AUTO LEAVE
                  </Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => setCorrectionDate(lv.dateKey)}
                  >
                    Request Correction
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-4">
        <StatCard label="Today's tasks" value={stats.today} icon={CalendarDays} />
        <StatCard label="Pending" value={stats.pending} icon={Clock} tone="warning" />
        <StatCard label="Completed" value={stats.completed} icon={CheckCircle2} tone="success" />
        <StatCard label="Delayed" value={stats.delayed} icon={AlertTriangle} tone="destructive" />
      </div>

      {/* Correction Request History & Status */}
      <CorrectionRequestsPanel
        mode="employee"
        compact
        onChanged={() => mutateAttendance()}
      />

      <Card>
        <CardHeader>
          <CardTitle>My tasks</CardTitle>
        </CardHeader>
        <CardContent>
          <TaskTable tasks={myTasks?.items ?? []} loading={tasksLoading} />
        </CardContent>
      </Card>

      <CorrectionRequestModal
        open={Boolean(correctionDate)}
        onOpenChange={(open) => !open && setCorrectionDate(null)}
        defaultDate={correctionDate || undefined}
        onSuccess={() => {
          setCorrectionDate(null);
          mutateAttendance();
        }}
      />
    </div>
  );
}
