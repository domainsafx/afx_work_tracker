"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import { useLoginSummary, useLoginHistory, useEmployeeLoginHistory } from "@/hooks/useLoginActivity";
import { formatDateTime } from "@/lib/utils";
import { can } from "@/utils/permissions";
import type { UserRole } from "@/types";

import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  ShieldCheck,
  Search,
  Filter,
  RefreshCw,
  Clock,
  Laptop,
  Smartphone,
  Tablet,
  Monitor,
  Users,
  History,
  CheckCircle2,
  Calendar,
  X,
  ChevronLeft,
  ChevronRight,
  ShieldAlert,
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

function getDeviceIcon(device: string) {
  switch (device?.toLowerCase()) {
    case "mobile":
      return <Smartphone className="h-3.5 w-3.5 text-blue-500 shrink-0" />;
    case "tablet":
      return <Tablet className="h-3.5 w-3.5 text-purple-500 shrink-0" />;
    case "desktop":
      return <Monitor className="h-3.5 w-3.5 text-emerald-500 shrink-0" />;
    default:
      return <Laptop className="h-3.5 w-3.5 text-muted-foreground shrink-0" />;
  }
}

export default function LoginActivityPage() {
  const { data: session, status: authStatus } = useSession();
  const userRole = (session?.user as any)?.role as UserRole | undefined;

  // Active view: "summary" | "stream"
  const [activeTab, setActiveTab] = useState<"summary" | "stream">("summary");

  // Filters
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const limit = 15;

  // History modal state for individual employee
  const [selectedUser, setSelectedUser] = useState<{
    id: string;
    name: string;
    employeeId?: string | null;
    department?: string | null;
  } | null>(null);
  const [modalPage, setModalPage] = useState(1);

  // Queries
  const summaryQuery = useLoginSummary({
    search: search.trim() || undefined,
    department: department !== "ALL" ? department : undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    page,
    limit,
  });

  const historyQuery = useLoginHistory({
    search: search.trim() || undefined,
    department: department !== "ALL" ? department : undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    page,
    limit,
  });

  const employeeHistoryQuery = useEmployeeLoginHistory(
    selectedUser?.id,
    modalPage,
    10
  );

  const resetFilters = () => {
    setSearch("");
    setDepartment("ALL");
    setStartDate("");
    setEndDate("");
    setPage(1);
  };

  const hasActiveFilters = Boolean(search || department !== "ALL" || startDate || endDate);

  // Authorization check
  if (authStatus === "loading") {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }

  if (!userRole || !can(userRole, "VIEW_LOGIN_ACTIVITY")) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center rounded-xl border border-destructive/20 bg-destructive/5 space-y-4">
        <ShieldAlert className="h-12 w-12 text-destructive" />
        <h2 className="text-lg font-semibold text-foreground">Access Restricted</h2>
        <p className="text-sm text-muted-foreground max-w-md">
          You do not have permission to view employee login tracking data. This monitoring area is restricted to authorized administrators.
        </p>
      </div>
    );
  }

  const isLoading = activeTab === "summary" ? summaryQuery.isLoading : historyQuery.isLoading;
  const isFetching = activeTab === "summary" ? summaryQuery.isFetching : historyQuery.isFetching;
  const refetch = activeTab === "summary" ? summaryQuery.refetch : historyQuery.refetch;

  const stats = summaryQuery.data?.stats;

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
              Employee Login Activity
            </h1>
            <Badge variant="secondary" className="text-xs font-medium">
              {userRole === "SUPER_ADMIN" ? "Global Access" : "Employee Scope"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            Real-time authentication tracking, device telemetry, and login history logs.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching}
            className="h-10 min-h-[44px] px-3 gap-2"
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-4 flex items-center gap-4 shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary shrink-0">
            <History className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Total Logins Recorded
            </p>
            <h3 className="text-2xl font-bold text-foreground mt-0.5">
              {stats?.totalLogins ?? (isLoading ? "—" : 0)}
            </h3>
          </div>
        </Card>

        <Card className="p-4 flex items-center gap-4 shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-success/10 text-success shrink-0">
            <Users className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Active Logged-In Users
            </p>
            <h3 className="text-2xl font-bold text-foreground mt-0.5">
              {stats?.activeUsersCount ?? (isLoading ? "—" : 0)}
            </h3>
          </div>
        </Card>

        <Card className="p-4 flex items-center gap-4 shadow-xs">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-purple-500/10 text-purple-500 shrink-0">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
              Monitored Profiles
            </p>
            <h3 className="text-2xl font-bold text-foreground mt-0.5">
              {stats?.totalEmployees ?? (isLoading ? "—" : 0)}
            </h3>
          </div>
        </Card>
      </div>

      {/* View Tabs & Filter Panel */}
      <Card className="shadow-xs">
        <CardHeader className="pb-3 border-b border-border/60">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            {/* View Switcher Tabs */}
            <div className="flex items-center gap-1 bg-secondary/50 p-1 rounded-xl self-start">
              <button
                type="button"
                onClick={() => {
                  setActiveTab("summary");
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors min-h-[36px] ${
                  activeTab === "summary"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Employee Summary
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("stream");
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors min-h-[36px] ${
                  activeTab === "stream"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Detailed Login Log
              </button>
            </div>

            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={resetFilters}
                className="h-8 text-xs text-muted-foreground hover:text-foreground gap-1 self-end md:self-auto"
              >
                <X className="h-3.5 w-3.5" />
                Clear Filters
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="pt-4 space-y-4">
          {/* Filter Controls Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Search Input */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              <Input
                placeholder="Search employee or ID..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="pl-9 h-11 min-h-[44px] text-sm"
              />
            </div>

            {/* Department Dropdown */}
            <div>
              <select
                value={department}
                aria-label="Filter by department"
                onChange={(e) => {
                  setDepartment(e.target.value);
                  setPage(1);
                }}
                className="w-full h-11 min-h-[44px] px-3 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept === "ALL" ? "All Departments" : dept}
                  </option>
                ))}
              </select>
            </div>

            {/* Start Date */}
            <div className="relative">
              <Input
                type="date"
                value={startDate}
                aria-label="Start date filter"
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
                className="h-11 min-h-[44px] text-sm"
                title="Filter by start date"
              />
            </div>

            {/* End Date */}
            <div className="relative">
              <Input
                type="date"
                value={endDate}
                aria-label="End date filter"
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPage(1);
                }}
                className="h-11 min-h-[44px] text-sm"
                title="Filter by end date"
              />
            </div>
          </div>

          {/* TAB 1: EMPLOYEE SUMMARY */}
          {activeTab === "summary" && (
            <div>
              {summaryQuery.isLoading ? (
                <div className="space-y-2 py-4">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="h-14 w-full" />
                  ))}
                </div>
              ) : summaryQuery.isError ? (
                <div className="p-8 text-center text-sm text-destructive rounded-xl border border-destructive/20 bg-destructive/5 space-y-2">
                  <p>Failed to load employee login summary.</p>
                  <Button variant="outline" size="sm" onClick={() => summaryQuery.refetch()}>
                    Retry
                  </Button>
                </div>
              ) : summaryQuery.data?.items.length === 0 ? (
                <div className="p-12 text-center text-sm text-muted-foreground border border-dashed rounded-xl">
                  No employee login activity records found matching the current filters.
                </div>
              ) : (
                <>
                  {/* Mobile Cards View (< md) */}
                  <div className="space-y-3 md:hidden pt-2">
                    {summaryQuery.data?.items.map((item) => (
                      <div
                        key={item.user._id}
                        className="rounded-xl border border-border bg-card p-4 space-y-3 shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h4 className="font-semibold text-sm text-foreground truncate">
                              {item.user.name}
                            </h4>
                            <div className="text-xs text-muted-foreground truncate">
                              {item.user.email}
                            </div>
                            {item.user.employeeId && (
                              <div className="text-[11px] font-mono text-muted-foreground mt-0.5">
                                ID: {item.user.employeeId}
                              </div>
                            )}
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                              {item.user.role.replace("_", " ")}
                            </Badge>
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                              {item.totalLogins} {item.totalLogins === 1 ? "login" : "logins"}
                            </Badge>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs border-y border-border/60 py-2">
                          <div>
                            <span className="text-muted-foreground block text-[10px] uppercase font-medium">
                              Department
                            </span>
                            <span className="font-medium text-foreground">
                              {item.user.department || "—"}
                            </span>
                          </div>
                          <div>
                            <span className="text-muted-foreground block text-[10px] uppercase font-medium">
                              Device / OS
                            </span>
                            <div className="flex items-center gap-1.5 mt-0.5 truncate">
                              {item.latestLogin ? (
                                <>
                                  {getDeviceIcon(item.latestLogin.device)}
                                  <span className="truncate">{item.latestLogin.os}</span>
                                </>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </div>
                          </div>
                          <div className="col-span-2">
                            <span className="text-muted-foreground block text-[10px] uppercase font-medium">
                              Latest Login
                            </span>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <Clock className="h-3 w-3 text-muted-foreground shrink-0" />
                              <span className="font-medium text-foreground">
                                {item.latestLogin
                                  ? `${formatDateTime(item.latestLogin.loginAt)} IST`
                                  : "Never logged in"}
                              </span>
                            </div>
                          </div>
                          {item.latestLogin && (
                            <div className="col-span-2 text-[11px] text-muted-foreground">
                              <span>IP: <span className="font-mono text-foreground">{item.latestLogin.ipAddress}</span></span>
                              <span className="mx-2">•</span>
                              <span>Browser: <span className="text-foreground">{item.latestLogin.browser}</span></span>
                            </div>
                          )}
                        </div>

                        <Button
                          variant="outline"
                          size="sm"
                          className="w-full text-xs h-11 min-h-[44px] gap-2"
                          onClick={() => {
                            setSelectedUser({
                              id: item.user._id,
                              name: item.user.name,
                              employeeId: item.user.employeeId,
                              department: item.user.department,
                            });
                            setModalPage(1);
                          }}
                        >
                          <History className="h-3.5 w-3.5" />
                          View History Log
                        </Button>
                      </div>
                    ))}
                  </div>

                  {/* Desktop Table View (>= md) */}
                  <div className="hidden md:block rounded-xl border border-border/60 overflow-hidden">
                    <Table>
                      <TableHeader className="bg-secondary/30">
                        <TableRow>
                          <TableHead>Employee</TableHead>
                          <TableHead>Department</TableHead>
                          <TableHead>Latest Login (IST)</TableHead>
                          <TableHead>Device & OS</TableHead>
                          <TableHead>Browser / IP</TableHead>
                          <TableHead className="text-center">Total Logins</TableHead>
                          <TableHead className="text-right">Action</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {summaryQuery.data?.items.map((item) => (
                          <TableRow key={item.user._id}>
                            <TableCell>
                              <div className="font-semibold text-foreground text-sm">
                                {item.user.name}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {item.user.email}
                              </div>
                              {item.user.employeeId && (
                                <div className="text-[11px] font-mono text-muted-foreground">
                                  ID: {item.user.employeeId}
                                </div>
                              )}
                            </TableCell>

                            <TableCell>
                              <span className="text-sm font-medium">
                                {item.user.department || "—"}
                              </span>
                              <div className="text-xs text-muted-foreground">
                                {item.user.role.replace("_", " ")}
                              </div>
                            </TableCell>

                            <TableCell>
                              {item.latestLogin ? (
                                <div className="space-y-0.5">
                                  <div className="text-sm font-medium text-foreground">
                                    {formatDateTime(item.latestLogin.loginAt)} IST
                                  </div>
                                  <div className="flex items-center gap-1 text-[11px] text-success">
                                    <CheckCircle2 className="h-3 w-3" />
                                    <span>Authenticated</span>
                                  </div>
                                </div>
                              ) : (
                                <span className="text-xs text-muted-foreground italic">
                                  Never logged in
                                </span>
                              )}
                            </TableCell>

                            <TableCell>
                              {item.latestLogin ? (
                                <div className="flex items-center gap-2">
                                  {getDeviceIcon(item.latestLogin.device)}
                                  <div>
                                    <div className="text-sm font-medium capitalize">
                                      {item.latestLogin.device}
                                    </div>
                                    <div className="text-xs text-muted-foreground">
                                      {item.latestLogin.os}
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <span className="text-muted-foreground text-xs">—</span>
                              )}
                            </TableCell>

                            <TableCell>
                              {item.latestLogin ? (
                                <div>
                                  <div className="text-xs font-medium text-foreground">
                                    {item.latestLogin.browser}
                                  </div>
                                  <div className="text-[11px] font-mono text-muted-foreground">
                                    {item.latestLogin.ipAddress}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-muted-foreground text-xs">—</span>
                              )}
                            </TableCell>

                            <TableCell className="text-center">
                              <Badge variant="outline" className="font-semibold">
                                {item.totalLogins}
                              </Badge>
                            </TableCell>

                            <TableCell className="text-right">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-9 text-xs gap-1.5"
                                onClick={() => {
                                  setSelectedUser({
                                    id: item.user._id,
                                    name: item.user.name,
                                    employeeId: item.user.employeeId,
                                    department: item.user.department,
                                  });
                                  setModalPage(1);
                                }}
                              >
                                <History className="h-3.5 w-3.5" />
                                History
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Pagination Controls */}
                  {summaryQuery.data?.pagination && summaryQuery.data.pagination.totalPages > 1 && (
                    <div className="flex items-center justify-between pt-4 text-xs text-muted-foreground">
                      <span>
                        Showing page {summaryQuery.data.pagination.page} of {summaryQuery.data.pagination.totalPages} ({summaryQuery.data.pagination.total} employees)
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          className="h-9 min-h-[36px] px-3"
                        >
                          <ChevronLeft className="h-4 w-4 mr-1" /> Previous
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page >= summaryQuery.data.pagination.totalPages}
                          onClick={() => setPage((p) => p + 1)}
                          className="h-9 min-h-[36px] px-3"
                        >
                          Next <ChevronRight className="h-4 w-4 ml-1" />
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 2: DETAILED LOGIN LOG STREAM */}
          {activeTab === "stream" && (
            <div>
              {historyQuery.isLoading ? (
                <div className="space-y-2 py-4">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="h-14 w-full" />
                  ))}
                </div>
              ) : historyQuery.isError ? (
                <div className="p-8 text-center text-sm text-destructive rounded-xl border border-destructive/20 bg-destructive/5 space-y-2">
                  <p>Failed to load login activity stream.</p>
                  <Button variant="outline" size="sm" onClick={() => historyQuery.refetch()}>
                    Retry
                  </Button>
                </div>
              ) : historyQuery.data?.items.length === 0 ? (
                <div className="p-12 text-center text-sm text-muted-foreground border border-dashed rounded-xl">
                  No login activities found for the selected criteria.
                </div>
              ) : (
                <>
                  {/* Mobile Stream View */}
                  <div className="space-y-3 md:hidden pt-2">
                    {historyQuery.data?.items.map((act) => (
                      <div
                        key={act._id}
                        className="rounded-xl border border-border bg-card p-4 space-y-2 shadow-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h4 className="font-semibold text-sm text-foreground truncate">
                              {act.userName}
                            </h4>
                            <div className="text-xs text-muted-foreground truncate">
                              {act.userEmail}
                            </div>
                            {act.employeeId && (
                              <div className="text-[11px] font-mono text-muted-foreground">
                                ID: {act.employeeId}
                              </div>
                            )}
                          </div>
                          <Badge variant="success" className="text-[10px] px-1.5 py-0">
                            {act.status}
                          </Badge>
                        </div>

                        <div className="text-xs text-muted-foreground border-y border-border/60 py-2 space-y-1">
                          <div className="flex items-center gap-1.5 text-foreground font-medium">
                            <Clock className="h-3 w-3 text-muted-foreground" />
                            <span>{formatDateTime(act.loginAt)} IST</span>
                          </div>
                          <div className="flex items-center gap-2 pt-0.5">
                            {getDeviceIcon(act.device)}
                            <span>{act.device} • {act.os} • {act.browser}</span>
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            IP: {act.ipAddress}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop Stream View */}
                  <div className="hidden md:block rounded-xl border border-border/60 overflow-hidden">
                    <Table>
                      <TableHeader className="bg-secondary/30">
                        <TableRow>
                          <TableHead>Employee</TableHead>
                          <TableHead>Role / Department</TableHead>
                          <TableHead>Login Timestamp (IST)</TableHead>
                          <TableHead>Device & OS</TableHead>
                          <TableHead>Browser</TableHead>
                          <TableHead>IP Address</TableHead>
                          <TableHead className="text-right">Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {historyQuery.data?.items.map((act) => (
                          <TableRow key={act._id}>
                            <TableCell>
                              <div className="font-semibold text-foreground text-sm">
                                {act.userName}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {act.userEmail}
                              </div>
                              {act.employeeId && (
                                <div className="text-[11px] font-mono text-muted-foreground">
                                  ID: {act.employeeId}
                                </div>
                              )}
                            </TableCell>

                            <TableCell>
                              <div className="text-sm font-medium">
                                {act.department || "—"}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {act.userRole.replace("_", " ")}
                              </div>
                            </TableCell>

                            <TableCell>
                              <div className="text-sm font-medium text-foreground">
                                {formatDateTime(act.loginAt)} IST
                              </div>
                            </TableCell>

                            <TableCell>
                              <div className="flex items-center gap-2">
                                {getDeviceIcon(act.device)}
                                <div>
                                  <div className="text-sm font-medium capitalize">
                                    {act.device}
                                  </div>
                                  <div className="text-xs text-muted-foreground">
                                    {act.os}
                                  </div>
                                </div>
                              </div>
                            </TableCell>

                            <TableCell className="text-sm">
                              {act.browser}
                            </TableCell>

                            <TableCell className="font-mono text-xs">
                              {act.ipAddress}
                            </TableCell>

                            <TableCell className="text-right">
                              <Badge variant="success" className="text-xs font-semibold">
                                {act.status}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Pagination Controls */}
                  {historyQuery.data?.pagination && historyQuery.data.pagination.totalPages > 1 && (
                    <div className="flex items-center justify-between pt-4 text-xs text-muted-foreground">
                      <span>
                        Showing page {historyQuery.data.pagination.page} of {historyQuery.data.pagination.totalPages} ({historyQuery.data.pagination.total} records)
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          className="h-9 min-h-[36px] px-3"
                        >
                          <ChevronLeft className="h-4 w-4 mr-1" /> Previous
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page >= historyQuery.data.pagination.totalPages}
                          onClick={() => setPage((p) => p + 1)}
                          className="h-9 min-h-[36px] px-3"
                        >
                          Next <ChevronRight className="h-4 w-4 ml-1" />
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* INDIVIDUAL EMPLOYEE HISTORY MODAL */}
      <Dialog
        open={Boolean(selectedUser)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setSelectedUser(null);
        }}
      >
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <History className="h-5 w-5 text-primary" />
              <span>Login History: {selectedUser?.name}</span>
            </DialogTitle>
            <DialogDescription>
              {selectedUser?.employeeId && `Employee ID: ${selectedUser.employeeId} • `}
              {selectedUser?.department ? `Department: ${selectedUser.department}` : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="py-2 space-y-4">
            {employeeHistoryQuery.isLoading ? (
              <div className="space-y-2 py-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-12 w-full" />
                ))}
              </div>
            ) : employeeHistoryQuery.isError ? (
              <div className="p-4 text-center text-sm text-destructive rounded-lg border border-destructive/20 bg-destructive/5">
                Failed to load history for this employee.
              </div>
            ) : employeeHistoryQuery.data?.items.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground border border-dashed rounded-lg">
                No recorded login events for this employee.
              </div>
            ) : (
              <div className="space-y-2.5">
                {employeeHistoryQuery.data?.items.map((entry) => (
                  <div
                    key={entry._id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-lg border border-border/80 bg-secondary/20 gap-2 text-xs"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-background border border-border shrink-0">
                        {getDeviceIcon(entry.device)}
                      </div>
                      <div>
                        <div className="font-semibold text-foreground text-sm">
                          {formatDateTime(entry.loginAt)} IST
                        </div>
                        <div className="text-muted-foreground text-[11px]">
                          {entry.os} • {entry.browser}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 pl-11 sm:pl-0">
                      <span className="font-mono text-muted-foreground text-[11px]">
                        IP: {entry.ipAddress}
                      </span>
                      <Badge variant="success" className="text-[10px] px-1.5 py-0">
                        {entry.status}
                      </Badge>
                    </div>
                  </div>
                ))}

                {/* Modal Pagination */}
                {employeeHistoryQuery.data?.pagination &&
                  employeeHistoryQuery.data.pagination.totalPages > 1 && (
                    <div className="flex items-center justify-between pt-3 text-xs text-muted-foreground border-t border-border/60">
                      <span>
                        Page {employeeHistoryQuery.data.pagination.page} of{" "}
                        {employeeHistoryQuery.data.pagination.totalPages} (
                        {employeeHistoryQuery.data.pagination.total} logins)
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={modalPage <= 1}
                          onClick={() => setModalPage((p) => Math.max(1, p - 1))}
                          className="h-8 min-h-[36px] px-2.5"
                        >
                          <ChevronLeft className="h-3.5 w-3.5 mr-1" /> Prev
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={
                            modalPage >=
                            employeeHistoryQuery.data.pagination.totalPages
                          }
                          onClick={() => setModalPage((p) => p + 1)}
                          className="h-8 min-h-[36px] px-2.5"
                        >
                          Next <ChevronRight className="h-3.5 w-3.5 ml-1" />
                        </Button>
                      </div>
                    </div>
                  )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
