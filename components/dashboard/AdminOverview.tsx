"use client";

import {
  Users,
  UserCheck,
  UserX,
  Clock,
  CheckCircle2,
  AlertTriangle,
  AlertOctagon,
  CalendarClock,
  Loader2,
  ShieldCheck,
  FileWarning,
  ClipboardCheck,
  Building2,
} from "lucide-react";
import { StatCard } from "@/components/dashboard/StatCard";
import { TasksByStatusChart } from "@/components/charts/TasksByStatusChart";
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from "@/components/ui/card";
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
import { useDashboardStats } from "@/hooks/useDashboardStats";
import { useTasks } from "@/hooks/useTasks";
import { useAttendanceOverview } from "@/hooks/useWorkLogs";
import { TaskTable } from "@/components/tables/TaskTable";
import { TeamTodayPanel } from "@/components/dashboard/TeamTodayPanel";
import { RecentWorkLogsPanel } from "@/components/work-log/RecentWorkLogsPanel";
import { CorrectionRequestsPanel } from "@/components/work-log/CorrectionRequestsPanel";
import { formatISTDateTime } from "@/lib/timezone";

export function AdminOverview({ role }: { role?: string }) {
  const { data: stats, isLoading } = useDashboardStats();
  const { data: recentTasks, isLoading: tasksLoading } = useTasks({ limit: "6" });
  const {
    data: attendance,
    loading: attendanceLoading,
    mutate: mutateAttendance,
  } = useAttendanceOverview();

  const isSuperAdmin = role === "SUPER_ADMIN";

  if (isLoading || !stats) {
    return (
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-20 sm:h-24 rounded-xl" />
        ))}
      </div>
    );
  }

  const chartData = [
    { name: "Pending", value: stats.pendingTasks },
    { name: "In Progress", value: stats.inProgressTasks },
    { name: "Completed", value: stats.completedTasks },
    { name: "Issues", value: stats.issueTasks ?? 0 },
    { name: "Delayed", value: stats.delayedTasks },
  ];

  const attSummary = attendance?.summary;
  const autoLeaves = attendance?.autoLeaveEmployees ?? [];
  const deptStats = attendance?.departments ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold">
              {isSuperAdmin ? "Super admin overview" : "Admin overview"}
            </h1>
            {isSuperAdmin && (
              <Badge className="gap-1">
                <ShieldCheck className="h-3 w-3" />
                Full access
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {isSuperAdmin
              ? "Organization-wide snapshot with full administrative visibility (IST)."
              : "Company-wide snapshot of people, attendance, and work (IST)."}
          </p>
        </div>
      </div>

      {/* Today's Attendance Overview (IST) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            Today&apos;s Attendance Overview ({attendance?.dateKey ?? "IST"})
          </h2>
        </div>

        {attendanceLoading && !attSummary ? (
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-20 rounded-xl" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-4">
            <StatCard
              label="Present (Worklog)"
              value={attSummary?.presentCount ?? 0}
              icon={ClipboardCheck}
              tone="success"
            />
            <StatCard
              label="Pending Worklog"
              value={attSummary?.pendingSubmissionCount ?? 0}
              icon={Clock}
              tone="warning"
            />
            <StatCard
              label="Approved Leave"
              value={attSummary?.approvedLeaveCount ?? 0}
              icon={CalendarClock}
            />
            <StatCard
              label="Pending Corrections"
              value={attSummary?.pendingCorrectionsCount ?? 0}
              icon={FileWarning}
              tone={(attSummary?.pendingCorrectionsCount ?? 0) > 0 ? "destructive" : "default"}
            />
          </div>
        )}
      </div>

      <TeamTodayPanel />

      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
        <StatCard label="Total employees" value={stats.totalEmployees} icon={Users} />
        <StatCard label="Active employees" value={stats.activeEmployees} icon={UserCheck} tone="success" />
        <StatCard label="Inactive employees" value={stats.inactiveEmployees} icon={UserX} tone="destructive" />
        <StatCard label="Upcoming deadlines" value={stats.upcomingDeadlines} icon={CalendarClock} tone="warning" />
        <StatCard label="Pending tasks" value={stats.pendingTasks} icon={Clock} />
        <StatCard label="In progress" value={stats.inProgressTasks} icon={Loader2} />
        <StatCard label="Completed" value={stats.completedTasks} icon={CheckCircle2} tone="success" />
        <StatCard label="Issues raised" value={stats.issueTasks ?? 0} icon={AlertOctagon} tone="destructive" />
        <StatCard label="Delayed" value={stats.delayedTasks} icon={AlertTriangle} tone="destructive" />
      </div>

      {/* Super Admin Department-wise Attendance & Correction Statistics */}
      {/* {isSuperAdmin && deptStats.length > 0 && (
        <Card className="shadow-xs">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-primary" />
              <CardTitle className="text-base sm:text-lg">
                Department-wise Attendance &amp; Correction Summary (IST)
              </CardTitle>
            </div>
            <CardDescription className="text-xs">
              Organization-wide daily attendance breakdown by department.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 md:hidden">
              {deptStats.map((d) => (
                <div
                  key={d.department}
                  className="rounded-xl border border-border p-3 text-xs space-y-1.5"
                >
                  <div className="font-semibold text-sm text-foreground flex justify-between">
                    <span>{d.department}</span>
                    <Badge variant="outline">{d.totalEmployees} staff</Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-1 text-muted-foreground">
                    <span>Present: <strong className="text-success">{d.present}</strong></span>
                    <span>Pending Log: <strong className="text-warning">{d.pendingWorklog}</strong></span>
                    <span>Approved Leave: <strong>{d.approvedLeave}</strong></span>
                    <span>Pending Fixes: <strong className="text-destructive">{d.pendingCorrections}</strong></span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block rounded-xl border border-border/60 overflow-hidden">
              <Table>
                <TableHeader className="bg-secondary/30">
                  <TableRow>
                    <TableHead>Department</TableHead>
                    <TableHead className="text-center">Active Staff</TableHead>
                    <TableHead className="text-center">Present</TableHead>
                    <TableHead className="text-center">Pending Worklog</TableHead>
                    <TableHead className="text-center">Approved Leave</TableHead>
                    <TableHead className="text-center">Pending Corrections</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deptStats.map((d) => (
                    <TableRow key={d.department}>
                      <TableCell className="font-medium">{d.department}</TableCell>
                      <TableCell className="text-center">{d.totalEmployees}</TableCell>
                      <TableCell className="text-center text-success font-semibold">{d.present}</TableCell>
                      <TableCell className="text-center text-warning font-semibold">{d.pendingWorklog}</TableCell>
                      <TableCell className="text-center">{d.approvedLeave}</TableCell>
                      <TableCell className="text-center">
                        <Badge variant={d.pendingCorrections > 0 ? "destructive" : "secondary"}>
                          {d.pendingCorrections}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )} */}

      {/* Automatic Employee-wise Recent Worklog (No member selection required) */}
      <RecentWorkLogsPanel compact />

      {/* Pending & Historical Correction Requests */}
      <CorrectionRequestsPanel
        mode="admin"
        defaultStatus="PENDING"
        compact
        onChanged={() => mutateAttendance()}
      />

      {/* Employees Automatically Marked Leave */}
      <Card className="shadow-xs">
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <FileWarning className="h-5 w-5 text-destructive" />
            <CardTitle className="text-base sm:text-lg">
              Employees Automatically Marked Leave
            </CardTitle>
          </div>
          <CardDescription className="text-xs">
            Employees marked LEAVE (`AUTO_WORKLOG_MISSING`) due to missing daily worklogs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {autoLeaves.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs sm:text-sm text-muted-foreground">
              No recent automatic leave records found.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {autoLeaves.slice(0, 9).map((a) => (
                <div
                  key={a._id}
                  className="rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground truncate">
                      {a.employeeName}
                    </span>
                    <Badge variant="destructive" className="text-[10px] shrink-0">
                      {a.dateKey}
                    </Badge>
                  </div>
                  <div className="text-muted-foreground flex items-center justify-between">
                    <span>{a.department || "Unassigned"}</span>
                    <span>{formatISTDateTime(a.markedAt)} IST</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Tasks by status</CardTitle>
          </CardHeader>
          <CardContent>
            <TasksByStatusChart data={chartData} />
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Recent tasks</CardTitle>
          </CardHeader>
          <CardContent>
            <TaskTable tasks={recentTasks?.items ?? []} loading={tasksLoading} showEmployee compact />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
