"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  IWorkLogActivityItem,
  IWorkLogCorrectionRequest,
  IAttendance,
  IAttendanceAuditLog,
} from "@/types";

export interface WorkLogEmployee {
  _id: string;
  name: string;
  email: string;
  employeeId?: string | null;
  department?: string | null;
  designation?: string | null;
  role: "SUPER_ADMIN" | "ADMIN" | "EMPLOYEE";
}

export interface WorkLog {
  _id: string;
  employee: WorkLogEmployee | string;
  date: string;
  dateKey?: string;
  summary: string;
  activities?: IWorkLogActivityItem[];
  tasks?: string[];
  blockers?: string;
  notes?: string;
  source?: "MANUAL" | "CORRECTION_REQUEST";
  submittedAt?: string;
  lastUpdatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarDay {
  date: string;
  log: WorkLog | null;
  leave: {
    _id?: string;
    leaveFrom: string;
    leaveTo: string;
    reason: string;
    status: "APPROVED";
  } | null;
  holiday?: {
    _id: string;
    title: string;
    type: "PUBLIC" | "OPTIONAL";
  } | null;
  attendance?: {
    _id: string;
    status: "PRESENT" | "LEAVE";
    source: string;
    markedAt: string;
    correctionRequest?: string | null;
  } | null;
  correction?: {
    _id: string;
    status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
    reason: string;
    reviewRemarks?: string;
    submittedAt: string;
    reviewedAt?: string;
  } | null;
  isToday?: boolean;
  isFuture: boolean;
  isEditable: boolean;
  canRequestCorrection?: boolean;
  isSunday: boolean;
}

export interface CalendarResponse {
  employeeId: string;
  year: number;
  month: number;
  days: CalendarDay[];
}

export interface RecentWorkLogItem {
  employee: {
    _id: string;
    name: string;
    email: string;
    employeeId?: string | null;
    department?: string | null;
    designation?: string | null;
    role: string;
    isActive: boolean;
    availabilityStatus?: string;
  };
  latestWorkLog: {
    _id: string;
    date: string;
    dateKey: string;
    summary: string;
    activities: IWorkLogActivityItem[];
    tasks: string[];
    blockers: string;
    notes: string;
    source: string;
    submittedAt: string;
    lastUpdatedAt: string;
  } | null;
  todayAttendance: {
    status: string;
    source: string;
    dateKey: string;
  } | null;
}

export interface AttendanceOverviewResponse {
  dateKey: string;
  summary: {
    totalEmployees: number;
    presentCount: number;
    approvedLeaveCount: number;
    autoLeaveCount: number;
    pendingSubmissionCount: number;
    pendingCorrectionsCount: number;
  };
  departments: Array<{
    department: string;
    totalEmployees: number;
    present: number;
    autoLeave: number;
    approvedLeave: number;
    pendingWorklog: number;
    pendingCorrections: number;
  }>;
  employees: Array<{
    employee: {
      _id: string;
      name: string;
      email: string;
      employeeId?: string | null;
      department?: string | null;
      role: string;
    };
    dateKey: string;
    status: "PRESENT" | "AUTO_LEAVE" | "APPROVED_LEAVE" | "PENDING_WORKLOG";
    source: string | null;
    markedAt: string | null;
    workLogSummary: string | null;
  }>;
  autoLeaveEmployees: Array<{
    _id: string;
    employeeId: string;
    employeeName: string;
    employeeCode?: string | null;
    department?: string | null;
    dateKey: string;
    status: string;
    source: string;
    markedAt: string;
    notes?: string;
  }>;
}

export interface MyAttendanceResponse {
  todayKey: string;
  todayWorkLogSubmitted: boolean;
  todayAttendance: {
    status: string;
    source: string;
    dateKey: string;
    markedAt: string;
  } | null;
  recentAttendances: IAttendance[];
  autoMarkedLeaveDates: Array<{
    _id: string;
    dateKey: string;
    markedAt: string;
    notes?: string;
  }>;
  auditLogs: IAttendanceAuditLog[];
}

/** Fetches the current user's own log for today (IST). */
export function useTodayWorkLog() {
  const [workLog, setWorkLog] = useState<WorkLog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchWorkLog = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/work-logs");
      if (!res.ok) {
        throw new Error("Failed to fetch work log.");
      }
      const data = await res.json();
      setWorkLog(data);
      setError(null);
    } catch (err) {
      console.error(err);
      setError("Failed to fetch work log.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchWorkLog();
  }, [fetchWorkLog]);

  return { workLog, loading, error, mutate: fetchWorkLog };
}

/**
 * Fetches a full month calendar grid in IST.
 */
export function useMonthlyWorkLogs(year: number, month: number, employeeId?: string) {
  const [data, setData] = useState<CalendarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchCalendar = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        year: String(year),
        month: String(month),
      });
      if (employeeId) {
        params.set("employeeId", employeeId);
      }
      const res = await fetch(`/api/work-logs/calendar?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to fetch calendar.");
      }
      setData(json);
      setError(null);
    } catch (err: any) {
      console.error(err);
      setError(err.message || "Failed to fetch calendar.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [year, month, employeeId]);

  useEffect(() => {
    fetchCalendar();
  }, [fetchCalendar]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleInvalidate = () => {
      fetchCalendar();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        fetchCalendar();
      }
    };
    window.addEventListener("worklog-calendar-invalidate", handleInvalidate);
    window.addEventListener("focus", handleInvalidate);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("worklog-calendar-invalidate", handleInvalidate);
      window.removeEventListener("focus", handleInvalidate);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [fetchCalendar]);

  return { data, loading, error, mutate: fetchCalendar };
}

/**
 * Automatically fetches one latest worklog per employee (Admin / Super Admin).
 */
export function useRecentWorkLogs(filters: {
  search?: string;
  department?: string;
  date?: string;
  page?: number;
  limit?: number;
} = {}) {
  const [items, setItems] = useState<RecentWorkLogItem[]>([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 30, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const search = filters.search ?? "";
  const department = filters.department ?? "";
  const date = filters.date ?? "";
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 30;

  const fetchRecent = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (search.trim()) params.set("search", search.trim());
      if (department && department !== "ALL") params.set("department", department);
      if (date) params.set("date", date);
      params.set("page", String(page));
      params.set("limit", String(limit));

      const res = await fetch(`/api/work-logs/recent?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to fetch recent worklogs.");
      }
      setItems(json.items ?? []);
      if (json.pagination) setPagination(json.pagination);
      setError(null);
    } catch (err: any) {
      setError(err.message || "Failed to fetch recent worklogs.");
    } finally {
      setLoading(false);
    }
  }, [search, department, date, page, limit]);

  useEffect(() => {
    fetchRecent();
  }, [fetchRecent]);

  return { items, pagination, loading, error, mutate: fetchRecent };
}

/**
 * Fetches Admin/Super Admin attendance overview for a date (default: today IST).
 */
export function useAttendanceOverview(filters: {
  date?: string;
  department?: string;
  search?: string;
} = {}) {
  const [data, setData] = useState<AttendanceOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const date = filters.date ?? "";
  const department = filters.department ?? "";
  const search = filters.search ?? "";

  const fetchOverview = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (date) params.set("date", date);
      if (department && department !== "ALL") params.set("department", department);
      if (search.trim()) params.set("search", search.trim());

      const res = await fetch(`/api/attendance?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to load attendance overview.");
      }
      setData(json);
      setError(null);
    } catch (err: any) {
      setError(err.message || "Failed to load attendance overview.");
    } finally {
      setLoading(false);
    }
  }, [date, department, search]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  return { data, loading, error, mutate: fetchOverview };
}

/**
 * Fetches signed-in employee's own IST attendance status and audit log.
 */
export function useMyAttendance() {
  const [data, setData] = useState<MyAttendanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchMine = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/attendance?scope=mine");
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to load attendance.");
      }
      setData(json);
      setError(null);
    } catch (err: any) {
      setError(err.message || "Failed to load attendance.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMine();
  }, [fetchMine]);

  return { data, loading, error, mutate: fetchMine };
}

/**
 * Fetches worklog correction requests (scoped by RBAC server-side).
 */
export function useCorrectionRequests(filters: {
  status?: string;
  department?: string;
  search?: string;
  page?: number;
  limit?: number;
} = {}) {
  const [items, setItems] = useState<IWorkLogCorrectionRequest[]>([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, limit: 20, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const status = filters.status ?? "ALL";
  const department = filters.department ?? "ALL";
  const search = filters.search ?? "";
  const page = filters.page ?? 1;
  const limit = filters.limit ?? 20;

  const fetchRequests = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (status && status !== "ALL") params.set("status", status);
      if (department && department !== "ALL") params.set("department", department);
      if (search.trim()) params.set("search", search.trim());
      params.set("page", String(page));
      params.set("limit", String(limit));

      const res = await fetch(`/api/work-logs/corrections?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to load correction requests.");
      }
      setItems(json.items ?? []);
      if (json.pagination) setPagination(json.pagination);
      setError(null);
    } catch (err: any) {
      setError(err.message || "Failed to load correction requests.");
    } finally {
      setLoading(false);
    }
  }, [status, department, search, page, limit]);

  useEffect(() => {
    fetchRequests();
  }, [fetchRequests]);

  return { items, pagination, loading, error, mutate: fetchRequests };
}

export async function createWorkLog(data: {
  summary?: string;
  activities?: IWorkLogActivityItem[];
  tasks?: string[];
  blockers?: string;
  notes?: string;
  date?: string;
}) {
  const res = await fetch("/api/work-logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.error || "Unable to save work log.");
  }
  return json;
}

export async function updateWorkLog(
  id: string,
  data: {
    summary?: string;
    activities?: IWorkLogActivityItem[];
    tasks?: string[];
    blockers?: string;
    notes?: string;
    date?: string;
  }
) {
  const res = await fetch(`/api/work-logs/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.error || "Unable to update work log.");
  }
  return json;
}

export async function deleteWorkLog(id: string) {
  const res = await fetch(`/api/work-logs/${id}`, {
    method: "DELETE",
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.error || "Unable to delete work log.");
  }
  return json;
}

export async function submitCorrectionRequest(data: {
  date: string;
  reason: string;
  workPerformed: string;
  tasks?: string[];
  taskReferenceText?: string;
  activities?: IWorkLogActivityItem[];
  attachment?: {
    key?: string;
    url?: string;
    filename?: string;
    contentType?: string;
    size?: number;
  };
}) {
  const res = await fetch("/api/work-logs/corrections", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(
      typeof json.error === "string"
        ? json.error
        : "Unable to submit correction request."
    );
  }
  return json.item;
}

export async function reviewCorrectionRequest(
  id: string,
  decision: { status: "APPROVED" | "REJECTED"; reviewRemarks?: string }
) {
  const res = await fetch(`/api/work-logs/corrections/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(decision),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.error || "Unable to review correction request.");
  }
  return json.item;
}

export async function cancelCorrectionRequest(id: string) {
  const res = await fetch(`/api/work-logs/corrections/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "CANCEL" }),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.error || "Unable to cancel correction request.");
  }
  return json.item;
}

export async function uploadWorkLogAttachment(file: File) {
  const presignRes = await fetch("/api/work-logs/attachments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: file.name,
      contentType: file.type || "application/octet-stream",
    }),
  });
  const presignJson = await presignRes.json();
  if (!presignRes.ok) {
    throw new Error(presignJson.error || "Could not prepare attachment upload.");
  }

  const uploadRes = await fetch(presignJson.uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!uploadRes.ok) {
    throw new Error("Attachment upload to storage failed.");
  }

  return {
    key: presignJson.key as string,
    filename: file.name,
    contentType: file.type || "application/octet-stream",
    size: file.size,
  };
}
