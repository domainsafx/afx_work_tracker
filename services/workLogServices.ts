import { connectDB } from "@/lib/db";
import { WorkLog, type IWorkLogActivity } from "@/models/WorkLog";
import Attendance from "@/models/Attendance";
import AttendanceAuditLog from "@/models/AttendanceAuditLog";
import LeaveRequest from "@/models/LeaveRequest";
import Holiday from "@/models/Holiday";
import WorkLogCorrectionRequest from "@/models/WorkLogCorrectionRequest";
import User from "@/models/User";
import type { UserRole } from "@/types";
import { getWorkLogVisibleRoles } from "@/utils/permissions";
import {
  getISTDateKey,
  getISTTodayDateKey,
  parseDateKeyToCanonicalDate,
  getCanonicalDateBounds,
  isSundayDateKey,
} from "@/lib/timezone";

/** Retained constant for legacy module compatibility & window tests. */
export const WORK_LOG_EDIT_WINDOW_DAYS = 5;

export interface WorkLogQueryOptions {
  employee?: string;
  date?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

export interface RecentWorkLogOptions {
  search?: string;
  department?: string;
  date?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

export interface RequestingUser {
  id: string;
  role: UserRole;
}

function normalizeActivities(
  rawActivities?: Array<{
    title: string;
    description?: string;
    task?: string;
    status?: "WORKING" | "COMPLETED" | "DELAYED" | "ON_HOLD";
    durationMinutes?: number;
  }>
): IWorkLogActivity[] {
  if (!Array.isArray(rawActivities)) return [];
  return rawActivities
    .filter((a) => a && typeof a.title === "string" && a.title.trim().length > 0)
    .map((a) => ({
      title: a.title.trim(),
      description: a.description?.trim() ?? "",
      task: a.task && a.task.trim() ? a.task.trim() : undefined,
      status: a.status ?? "COMPLETED",
      durationMinutes:
        typeof a.durationMinutes === "number" && !Number.isNaN(a.durationMinutes)
          ? a.durationMinutes
          : undefined,
    }));
}

function buildEffectiveSummary(summary?: string, activities: IWorkLogActivity[] = []): string {
  const trimmed = summary?.trim();
  if (trimmed) return trimmed;
  return activities
    .map((a) => (a.description ? `${a.title}: ${a.description}` : a.title))
    .join("\n");
}

function collectTaskIds(explicitTasks?: string[], activities: IWorkLogActivity[] = []): string[] {
  const set = new Set<string>();
  if (Array.isArray(explicitTasks)) {
    for (const id of explicitTasks) {
      if (id && id.trim()) set.add(id.trim());
    }
  }
  for (const act of activities) {
    if (act.task && String(act.task).trim()) {
      set.add(String(act.task).trim());
    }
  }
  return Array.from(set);
}

export const workLogService = {
  async getVisibleEmployeeIds(requester: RequestingUser): Promise<string[]> {
    await connectDB();

    const visibleRoles = getWorkLogVisibleRoles(requester.role);

    if (visibleRoles.length === 0) {
      return [requester.id];
    }

    const others = await User.find({
      role: { $in: visibleRoles },
    })
      .select("_id")
      .lean();

    const ids = new Set<string>([
      requester.id,
      ...others.map((u: any) => String(u._id)),
    ]);

    return Array.from(ids);
  },

  async assertCanAccessEmployee(
    requester: RequestingUser,
    targetEmployeeId: string
  ) {
    if (requester.id === targetEmployeeId) {
      return true;
    }

    await connectDB();

    const target = await User.findById(targetEmployeeId)
      .select("role")
      .lean();

    if (!target) {
      return false;
    }

    const visibleRoles = getWorkLogVisibleRoles(requester.role);

    return visibleRoles.includes((target as any).role);
  },

  async list(
    options: WorkLogQueryOptions = {},
    requester: RequestingUser
  ) {
    await connectDB();

    const {
      employee,
      date,
      startDate,
      endDate,
      page = 1,
      limit = 20,
    } = options;

    const visibleIds = await this.getVisibleEmployeeIds(requester);

    const filter: Record<string, unknown> = {};

    if (employee) {
      if (!visibleIds.includes(employee)) {
        return {
          items: [],
          total: 0,
          page,
          limit,
        };
      }

      filter.employee = employee;
    } else {
      filter.employee = {
        $in: visibleIds,
      };
    }

    if (date) {
      const bounds = getCanonicalDateBounds(date);
      filter.date = {
        $gte: bounds.start,
        $lt: bounds.endExclusive,
      };
    } else if (startDate || endDate) {
      const range: Record<string, Date> = {};

      if (startDate) {
        range.$gte = getCanonicalDateBounds(startDate).start;
      }

      if (endDate) {
        range.$lt = getCanonicalDateBounds(endDate).endExclusive;
      }

      filter.date = range;
    }

    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      WorkLog.find(filter)
        .populate("employee", "name email employeeId department role")
        .sort({ date: -1, lastUpdatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      WorkLog.countDocuments(filter),
    ]);

    return {
      items,
      total,
      page,
      limit,
    };
  },

  /**
   * Automatically fetches the single latest worklog per employee within the
   * requester's authorized RBAC scope, sorted by latest worklog activity.
   * Rejects EMPLOYEE role access to prevent viewing other employees' logs.
   */
  async getRecentByEmployee(
    options: RecentWorkLogOptions = {},
    requester: RequestingUser
  ) {
    if (requester.role !== "SUPER_ADMIN" && requester.role !== "ADMIN") {
      throw new Error("FORBIDDEN");
    }

    await connectDB();

    const {
      search,
      department,
      date,
      startDate,
      endDate,
      page = 1,
      limit = 30,
    } = options;

    const allowedRoles: UserRole[] =
      requester.role === "SUPER_ADMIN" ? ["ADMIN", "EMPLOYEE"] : ["EMPLOYEE"];

    const userFilter: Record<string, any> = {
      role: { $in: allowedRoles },
    };

    if (department && department !== "ALL") {
      userFilter.department = department;
    }

    if (search && search.trim()) {
      const s = search.trim();
      userFilter.$or = [
        { name: { $regex: s, $options: "i" } },
        { employeeId: { $regex: s, $options: "i" } },
        { email: { $regex: s, $options: "i" } },
      ];
    }

    const users = await User.find(userFilter)
      .select("name email employeeId department designation role isActive availabilityStatus")
      .lean();

    if (users.length === 0) {
      return {
        items: [],
        pagination: { total: 0, page: 1, limit, totalPages: 1 },
      };
    }

    const userIds = users.map((u: any) => u._id);

    const logMatch: Record<string, any> = {
      employee: { $in: userIds },
    };

    if (date) {
      const bounds = getCanonicalDateBounds(date);
      logMatch.$or = [
        { dateKey: bounds.dateKey },
        { date: { $gte: bounds.start, $lt: bounds.endExclusive } },
      ];
    } else if (startDate || endDate) {
      const range: Record<string, Date> = {};
      if (startDate) range.$gte = getCanonicalDateBounds(startDate).start;
      if (endDate) range.$lt = getCanonicalDateBounds(endDate).endExclusive;
      logMatch.date = range;
    }

    const latestLogs = await WorkLog.aggregate([
      { $match: logMatch },
      { $sort: { date: -1, lastUpdatedAt: -1, submittedAt: -1, updatedAt: -1 } },
      {
        $group: {
          _id: "$employee",
          latestLog: { $first: "$$ROOT" },
        },
      },
    ]);

    const logByUserId = new Map<string, any>();
    for (const entry of latestLogs) {
      logByUserId.set(String(entry._id), entry.latestLog);
    }

    const todayKey = getISTTodayDateKey();
    const todayAttendances = await Attendance.find({
      employee: { $in: userIds },
      dateKey: todayKey,
    }).lean();

    const attendanceByUserId = new Map<string, any>();
    for (const att of todayAttendances) {
      attendanceByUserId.set(String(att.employee), att);
    }

    const combined = users.map((u: any) => {
      const log = logByUserId.get(String(u._id)) ?? null;
      const att = attendanceByUserId.get(String(u._id)) ?? null;
      const activityTimestamp = log
        ? new Date(log.lastUpdatedAt || log.submittedAt || log.updatedAt || log.date).getTime()
        : 0;

      return {
        employee: {
          _id: String(u._id),
          name: u.name,
          email: u.email,
          employeeId: u.employeeId || null,
          department: u.department || null,
          designation: u.designation || null,
          role: u.role,
          isActive: u.isActive,
          availabilityStatus: u.availabilityStatus,
        },
        latestWorkLog: log
          ? {
              _id: String(log._id),
              date: log.date,
              dateKey: log.dateKey || getISTDateKey(log.date),
              summary: log.summary,
              activities: log.activities || [],
              tasks: log.tasks || [],
              blockers: log.blockers || "",
              notes: log.notes || "",
              source: log.source || "MANUAL",
              submittedAt: log.submittedAt,
              lastUpdatedAt: log.lastUpdatedAt || log.updatedAt || log.submittedAt,
            }
          : null,
        todayAttendance: att
          ? {
              status: att.status,
              source: att.source,
              dateKey: att.dateKey,
            }
          : null,
        _sortTime: activityTimestamp,
      };
    });

    // If a specific date filter is provided, optionally filter or still show those matching;
    // when a date is picked, surface employees who have logs on that date first (or filter if requested)
    const filtered = date
      ? combined.filter((row) => row.latestWorkLog !== null)
      : combined;

    // Sort employees by their latest worklog activity descending (most recently active first)
    filtered.sort((a, b) => {
      if (b._sortTime !== a._sortTime) {
        return b._sortTime - a._sortTime;
      }
      return a.employee.name.localeCompare(b.employee.name);
    });

    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
    const total = filtered.length;
    const paged = filtered
      .slice((safePage - 1) * safeLimit, safePage * safeLimit)
      .map(({ _sortTime, ...rest }) => rest);

    return {
      items: paged,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  },

  async findById(id: string) {
    await connectDB();

    return WorkLog.findById(id)
      .populate("employee", "name email employeeId department role")
      .lean();
  },

  async findToday(employeeId: string, now: Date = new Date()) {
    await connectDB();

    const todayKey = getISTTodayDateKey(now);
    const bounds = getCanonicalDateBounds(todayKey);

    return WorkLog.findOne({
      employee: employeeId,
      $or: [
        { dateKey: todayKey },
        { date: { $gte: bounds.start, $lt: bounds.endExclusive } },
      ],
    })
      .populate("employee", "name email employeeId department role")
      .lean();
  },

  async findByDate(employeeId: string, date: string) {
    await connectDB();

    const bounds = getCanonicalDateBounds(date);

    return WorkLog.findOne({
      employee: employeeId,
      $or: [
        { dateKey: bounds.dateKey },
        { date: { $gte: bounds.start, $lt: bounds.endExclusive } },
      ],
    })
      .populate("employee", "name email employeeId department role")
      .lean();
  },

  /**
   * Returns the complete monthly calendar in Asia/Kolkata (IST),
   * merging work logs, approved leaves, holidays, attendance decisions, and
   * worklog correction request statuses.
   */
  async monthly(employeeId: string, year: number, month: number) {
    await connectDB();

    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 1));

    const [logs, approvedLeaves, holidays, attendances, corrections] = await Promise.all([
      WorkLog.find({
        employee: employeeId,
        date: { $gte: monthStart, $lt: monthEnd },
      })
        .populate("employee", "name email employeeId department role")
        .lean(),
      LeaveRequest.find({
        requestedBy: employeeId,
        status: "APPROVED",
        leaveFrom: { $lt: monthEnd },
        leaveTo: { $gte: monthStart },
      })
        .sort({ reviewedAt: 1, createdAt: 1 })
        .lean(),
      Holiday.find({
        date: { $gte: monthStart, $lt: monthEnd },
      }).lean(),
      Attendance.find({
        employee: employeeId,
        date: { $gte: monthStart, $lt: monthEnd },
      }).lean(),
      WorkLogCorrectionRequest.find({
        employee: employeeId,
        date: { $gte: monthStart, $lt: monthEnd },
      })
        .sort({ submittedAt: -1 })
        .lean(),
    ]);

    const byDate = new Map<string, any>();
    for (const log of logs) {
      const key = (log as any).dateKey || getISTDateKey(new Date((log as any).date));
      byDate.set(key, log);
    }

    const holidayByDate = new Map<string, any>();
    for (const hol of holidays) {
      const key = new Date((hol as any).date).toISOString().slice(0, 10);
      holidayByDate.set(key, {
        _id: String((hol as any)._id),
        title: (hol as any).title,
        type: (hol as any).type,
      });
    }

    const attendanceByDate = new Map<string, any>();
    for (const att of attendances) {
      attendanceByDate.set(att.dateKey, {
        _id: String(att._id),
        status: att.status,
        source: att.source,
        markedAt: att.markedAt,
        correctionRequest: att.correctionRequest ? String(att.correctionRequest) : null,
      });
    }

    const correctionByDate = new Map<string, any>();
    for (const corr of corrections) {
      if (!correctionByDate.has(corr.dateKey)) {
        correctionByDate.set(corr.dateKey, {
          _id: String(corr._id),
          status: corr.status,
          reason: corr.reason,
          reviewRemarks: corr.reviewRemarks,
          submittedAt: corr.submittedAt,
          reviewedAt: corr.reviewedAt,
        });
      }
    }

    const leaveByDate = new Map<string, any>();
    for (const leave of approvedLeaves) {
      const leaveStart = parseDateKeyToCanonicalDate(new Date(leave.leaveFrom));
      const leaveEnd = parseDateKeyToCanonicalDate(new Date(leave.leaveTo));

      const currentStart = leaveStart > monthStart ? leaveStart : monthStart;
      const currentEnd =
        leaveEnd < new Date(monthEnd.getTime() - 1)
          ? leaveEnd
          : new Date(monthEnd.getTime() - 24 * 60 * 60 * 1000);

      const cursor = new Date(currentStart);

      while (cursor <= currentEnd) {
        const key = cursor.toISOString().slice(0, 10);

        if (!leaveByDate.has(key)) {
          leaveByDate.set(key, {
            _id: String(leave._id),
            leaveFrom: leave.leaveFrom,
            leaveTo: leave.leaveTo,
            reason: leave.reason,
            status: "APPROVED",
          });
        }

        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    }

    const todayKey = getISTTodayDateKey();
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

    const days = Array.from({ length: daysInMonth }, (_, i) => {
      const key = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(
        i + 1
      ).padStart(2, "0")}`;

      const isSunday = isSundayDateKey(key);
      const isToday = key === todayKey;
      const isFuture = key > todayKey;
      const leave = leaveByDate.get(key) ?? null;
      const holiday = holidayByDate.get(key) ?? null;
      const log = byDate.get(key) ?? null;
      const attendance = attendanceByDate.get(key) ?? null;
      const correction = correctionByDate.get(key) ?? null;

      // Only today's worklog is editable in the normal flow (if not on leave).
      // Past missing days use the Correction Request workflow instead.
      const isEditable = isToday && !leave;
      const canRequestCorrection =
        !isFuture &&
        !isToday &&
        !isSunday &&
        !holiday &&
        !leave &&
        !log &&
        correction?.status !== "PENDING";

      return {
        date: key,
        log,
        leave,
        holiday,
        attendance,
        correction,
        isToday,
        isFuture,
        isEditable,
        canRequestCorrection,
        isSunday,
      };
    });

    return {
      employeeId,
      year,
      month,
      days,
    };
  },

  /**
   * Normal daily worklog submission.
   * Strict Rules:
   * 1. Business date is calculated in Asia/Kolkata (IST).
   * 2. Employees CANNOT submit a worklog for a different date through normal submission.
   * 3. Duplicate worklogs for the same employee and date are strictly rejected.
   * 4. Multiple activities/tasks can be recorded inside the daily worklog.
   * 5. Marks employee attendance as PRESENT (source: WORKLOG_SUBMISSION).
   */
  async createDailyWorkLog(
    input: {
      employee: string;
      date?: string;
      summary?: string;
      activities?: Array<{
        title: string;
        description?: string;
        task?: string;
        status?: "WORKING" | "COMPLETED" | "DELAYED" | "ON_HOLD";
        durationMinutes?: number;
      }>;
      tasks?: string[];
      blockers?: string;
      notes?: string;
    },
    now: Date = new Date()
  ) {
    await connectDB();

    const todayKey = getISTTodayDateKey(now);

    if (input.date && getISTDateKey(input.date) !== todayKey) {
      throw new Error(
        `Worklog submission is restricted to today's IST date (${todayKey}). Please submit a correction request for past dates.`
      );
    }

    const canonicalDate = parseDateKeyToCanonicalDate(todayKey);
    const bounds = getCanonicalDateBounds(todayKey);

    const user = await User.findById(input.employee)
      .select("name employeeId department isActive")
      .lean();

    if (!user || !user.isActive) {
      throw new Error("Active employee profile not found.");
    }

    // Do not allow worklog submission on an approved leave day
    const approvedLeave = await LeaveRequest.findOne({
      requestedBy: input.employee,
      status: "APPROVED",
      leaveFrom: { $lt: bounds.endExclusive },
      leaveTo: { $gte: bounds.start },
    }).lean();

    if (approvedLeave) {
      throw new Error("Cannot create a work log on an approved leave date.");
    }

    // Prevent duplicate daily worklog
    const existing = await WorkLog.findOne({
      employee: input.employee,
      $or: [
        { dateKey: todayKey },
        { date: { $gte: bounds.start, $lt: bounds.endExclusive } },
      ],
    }).lean();

    if (existing) {
      throw new Error(
        `Duplicate worklog: a work log has already been submitted for ${todayKey} (IST).`
      );
    }

    const activities = normalizeActivities(input.activities);
    const summary = buildEffectiveSummary(input.summary, activities);
    if (!summary) {
      throw new Error("Please provide a work summary or at least one activity.");
    }
    const tasks = collectTaskIds(input.tasks, activities);

    let created;
    try {
      created = await WorkLog.create({
        employee: input.employee,
        date: canonicalDate,
        dateKey: todayKey,
        tasks,
        activities,
        summary,
        blockers: input.blockers?.trim() ?? "",
        notes: input.notes?.trim() ?? "",
        source: "MANUAL",
        submittedAt: now,
        lastUpdatedAt: now,
      });
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new Error(
          `Duplicate worklog: a work log has already been submitted for ${todayKey} (IST).`
        );
      }
      throw err;
    }

    // Mark attendance PRESENT for today (IST)
    const prevAttendance = await Attendance.findOne({
      employee: input.employee,
      dateKey: todayKey,
    }).lean();

    const attendanceDoc = await Attendance.findOneAndUpdate(
      { employee: input.employee, dateKey: todayKey },
      {
        $set: {
          employee: input.employee,
          employeeName: user.name,
          employeeCode: user.employeeId || undefined,
          department: user.department || undefined,
          date: canonicalDate,
          dateKey: todayKey,
          status: "PRESENT",
          source: "WORKLOG_SUBMISSION",
          workLog: created._id,
          markedAt: now,
          notes: "Daily worklog submitted",
        },
      },
      { upsert: true, new: true }
    ).lean();

    await AttendanceAuditLog.create({
      attendance: attendanceDoc?._id ?? null,
      employee: input.employee,
      employeeName: user.name,
      date: canonicalDate,
      dateKey: todayKey,
      actor: input.employee,
      actorName: user.name,
      actorRole: "EMPLOYEE",
      action: "WORKLOG_PRESENT",
      source: "WORKLOG_SUBMISSION",
      previousStatus: prevAttendance?.status ?? "NONE",
      newStatus: "PRESENT",
      reason: "Employee submitted daily worklog",
      workLog: created._id,
      occurredAt: now,
    });

    return WorkLog.findById(created._id)
      .populate("employee", "name email employeeId department role")
      .lean();
  },

  /**
   * Updates today's IST worklog (e.g., adding more tasks/activities during the working day).
   * Past dates cannot be altered through normal updates.
   */
  async update(
    id: string,
    input: {
      summary?: string;
      activities?: Array<{
        title: string;
        description?: string;
        task?: string;
        status?: "WORKING" | "COMPLETED" | "DELAYED" | "ON_HOLD";
        durationMinutes?: number;
      }>;
      tasks?: string[];
      blockers?: string;
      notes?: string;
    },
    now: Date = new Date()
  ) {
    await connectDB();

    const existing = await WorkLog.findById(id);
    if (!existing) {
      throw new Error("Work log not found");
    }

    const existingKey = existing.dateKey || getISTDateKey(existing.date);
    const todayKey = getISTTodayDateKey(now);

    if (existingKey !== todayKey) {
      throw new Error(
        `Historical worklogs (${existingKey}) cannot be edited directly. Submit a correction request for past dates.`
      );
    }

    const bounds = getCanonicalDateBounds(existingKey);
    const leave = await LeaveRequest.findOne({
      requestedBy: existing.employee,
      status: "APPROVED",
      leaveFrom: { $lt: bounds.endExclusive },
      leaveTo: { $gte: bounds.start },
    }).lean();

    if (leave) {
      throw new Error("Cannot update a work log on an approved leave date.");
    }

    const activities =
      input.activities !== undefined
        ? normalizeActivities(input.activities)
        : existing.activities ?? [];
    const summary = buildEffectiveSummary(input.summary, activities);
    if (!summary) {
      throw new Error("Please provide a work summary or at least one activity.");
    }
    const tasks =
      input.tasks !== undefined || input.activities !== undefined
        ? collectTaskIds(input.tasks, activities)
        : existing.tasks;

    const updated = await WorkLog.findByIdAndUpdate(
      id,
      {
        $set: {
          dateKey: existingKey,
          summary,
          activities,
          tasks,
          blockers: input.blockers?.trim() ?? "",
          notes: input.notes?.trim() ?? "",
          lastUpdatedAt: now,
          submittedAt: existing.submittedAt || now,
        },
      },
      { new: true, runValidators: true }
    ).populate("employee", "name email employeeId department role");

    if (!updated) {
      throw new Error("Work log not found");
    }

    return updated.toObject();
  },

  async delete(id: string) {
    await connectDB();
    return WorkLog.findByIdAndDelete(id).lean();
  },

  async employeeHistory(employeeId: string) {
    await connectDB();

    return WorkLog.find({ employee: employeeId })
      .populate("employee", "name email employeeId department role")
      .sort({ date: -1 })
      .lean();
  },

  async todaysSubmissions(requester: RequestingUser, now: Date = new Date()) {
    await connectDB();

    const visibleIds = await this.getVisibleEmployeeIds(requester);
    const todayKey = getISTTodayDateKey(now);
    const bounds = getCanonicalDateBounds(todayKey);

    return WorkLog.find({
      employee: { $in: visibleIds },
      $or: [
        { dateKey: todayKey },
        { date: { $gte: bounds.start, $lt: bounds.endExclusive } },
      ],
    })
      .populate("employee", "name email employeeId department role")
      .sort({ lastUpdatedAt: -1, createdAt: -1 })
      .lean();
  },
};
