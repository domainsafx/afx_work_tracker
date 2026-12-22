import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  isUniqueConstraintError,
  isValidUuid,
  serializeWorkLog,
} from "@/lib/prisma-helpers";
import type { UserRole } from "@/types";
import type { WorkLogStatus } from "@/generated/prisma/enums";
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

interface NormalizedActivity {
  title: string;
  description: string;
  task?: string;
  status: WorkLogStatus;
  durationMinutes?: number;
}

function normalizeActivities(
  rawActivities?: Array<{
    title: string;
    description?: string;
    task?: string;
    status?: "WORKING" | "COMPLETED" | "DELAYED" | "ON_HOLD";
    durationMinutes?: number;
  }>
): NormalizedActivity[] {
  if (!Array.isArray(rawActivities)) return [];
  return rawActivities
    .filter((a) => a && typeof a.title === "string" && a.title.trim().length > 0)
    .map((a) => ({
      title: a.title.trim(),
      description: a.description?.trim() ?? "",
      task: a.task && a.task.trim() && isValidUuid(a.task.trim()) ? a.task.trim() : undefined,
      status: (a.status ?? "COMPLETED") as WorkLogStatus,
      durationMinutes:
        typeof a.durationMinutes === "number" && !Number.isNaN(a.durationMinutes)
          ? a.durationMinutes
          : undefined,
    }));
}

function buildEffectiveSummary(
  summary?: string,
  activities: NormalizedActivity[] = []
): string {
  const trimmed = summary?.trim();
  if (trimmed) return trimmed;
  return activities
    .map((a) => (a.description ? `${a.title}: ${a.description}` : a.title))
    .join("\n");
}

function collectTaskIds(
  explicitTasks?: string[],
  activities: NormalizedActivity[] = []
): string[] {
  const set = new Set<string>();
  if (Array.isArray(explicitTasks)) {
    for (const id of explicitTasks) {
      if (id && id.trim() && isValidUuid(id.trim())) set.add(id.trim());
    }
  }
  for (const act of activities) {
    if (act.task && isValidUuid(act.task)) {
      set.add(act.task);
    }
  }
  return Array.from(set);
}

const workLogInclude = {
  employee: {
    select: {
      id: true,
      name: true,
      email: true,
      employeeId: true,
      department: true,
      role: true,
    },
  },
  tasks: { select: { taskId: true } },
  activities: { orderBy: { sortOrder: "asc" as const } },
};

export const workLogService = {
  async getVisibleEmployeeIds(requester: RequestingUser): Promise<string[]> {
    const visibleRoles = getWorkLogVisibleRoles(requester.role);
    if (visibleRoles.length === 0) {
      return [requester.id];
    }

    const others = await prisma.user.findMany({
      where: { role: { in: visibleRoles } },
      select: { id: true },
    });

    const ids = new Set<string>([requester.id, ...others.map((u) => u.id)]);
    return Array.from(ids);
  },

  async assertCanAccessEmployee(
    requester: RequestingUser,
    targetEmployeeId: string
  ) {
    if (requester.id === targetEmployeeId) {
      return true;
    }
    if (!isValidUuid(targetEmployeeId)) return false;

    const target = await prisma.user.findUnique({
      where: { id: targetEmployeeId },
      select: { role: true },
    });

    if (!target) {
      return false;
    }

    const visibleRoles = getWorkLogVisibleRoles(requester.role);
    return visibleRoles.includes(target.role as UserRole);
  },

  async list(
    options: WorkLogQueryOptions = {},
    requester: RequestingUser
  ) {
    const {
      employee,
      date,
      startDate,
      endDate,
      page = 1,
      limit = 20,
    } = options;

    const visibleIds = await this.getVisibleEmployeeIds(requester);
    const where: any = {};

    if (employee) {
      if (!visibleIds.includes(employee)) {
        return { items: [], total: 0, page, limit };
      }
      where.employeeId = employee;
    } else {
      where.employeeId = { in: visibleIds };
    }

    if (date) {
      const bounds = getCanonicalDateBounds(date);
      where.date = { gte: bounds.start, lt: bounds.endExclusive };
    } else if (startDate || endDate) {
      const range: Record<string, Date> = {};
      if (startDate) range.gte = getCanonicalDateBounds(startDate).start;
      if (endDate) range.lt = getCanonicalDateBounds(endDate).endExclusive;
      where.date = range;
    }

    const safePage = Math.max(1, page);
    const safeLimit = Math.max(1, limit);
    const skip = (safePage - 1) * safeLimit;

    const [items, total] = await Promise.all([
      prisma.workLog.findMany({
        where,
        include: workLogInclude,
        orderBy: [{ date: "desc" }, { lastUpdatedAt: "desc" }],
        skip,
        take: safeLimit,
      }),
      prisma.workLog.count({ where }),
    ]);

    return {
      items: items.map((item) => serializeWorkLog(item)!),
      total,
      page: safePage,
      limit: safeLimit,
    };
  },

  /**
   * Automatically fetches the single latest worklog per employee within the
   * requester's authorized RBAC scope, sorted by latest worklog activity.
   */
  async getRecentByEmployee(
    options: RecentWorkLogOptions = {},
    requester: RequestingUser
  ) {
    if (requester.role !== "SUPER_ADMIN" && requester.role !== "ADMIN") {
      throw new Error("FORBIDDEN");
    }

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

    const userWhere: any = {
      role: { in: allowedRoles },
    };

    if (department && department !== "ALL") {
      userWhere.department = department;
    }

    if (search && search.trim()) {
      const s = search.trim();
      userWhere.OR = [
        { name: { contains: s, mode: "insensitive" } },
        { employeeId: { contains: s, mode: "insensitive" } },
        { email: { contains: s, mode: "insensitive" } },
      ];
    }

    const users = await prisma.user.findMany({
      where: userWhere,
      select: {
        id: true,
        name: true,
        email: true,
        employeeId: true,
        department: true,
        designation: true,
        role: true,
        isActive: true,
        availabilityStatus: true,
      },
    });

    if (users.length === 0) {
      return {
        items: [],
        pagination: { total: 0, page: 1, limit, totalPages: 1 },
      };
    }

    const userIds = users.map((u) => u.id);
    const validUserUuids = userIds.filter(isValidUuid);

    // Fetch latest log ID per employee via PostgreSQL DISTINCT ON (or findMany fallback if raw returns empty/mocked)
    const conditions: Prisma.Sql[] = [];
    if (validUserUuids.length > 0) {
      conditions.push(
        Prisma.sql`"employeeId" IN (${Prisma.join(
          validUserUuids.map((id) => Prisma.sql`${id}::uuid`)
        )})`
      );
    }

    if (date) {
      const bounds = getCanonicalDateBounds(date);
      conditions.push(
        Prisma.sql`("dateKey" = ${bounds.dateKey} OR ("date" >= ${bounds.start} AND "date" < ${bounds.endExclusive}))`
      );
    } else if (startDate || endDate) {
      if (startDate) {
        const sBound = getCanonicalDateBounds(startDate).start;
        conditions.push(Prisma.sql`"date" >= ${sBound}`);
      }
      if (endDate) {
        const eBound = getCanonicalDateBounds(endDate).endExclusive;
        conditions.push(Prisma.sql`"date" < ${eBound}`);
      }
    }

    const whereClause =
      conditions.length > 0
        ? Prisma.sql`WHERE ${Prisma.join(conditions, " AND ")}`
        : Prisma.empty;

    const latestIdRows =
      validUserUuids.length > 0
        ? await prisma.$queryRaw<Array<{ id: string }>>`
            SELECT DISTINCT ON ("employeeId") "id"
            FROM "work_logs"
            ${whereClause}
            ORDER BY "employeeId", "date" DESC, "lastUpdatedAt" DESC, "submittedAt" DESC, "updatedAt" DESC
          `
        : [];

    const latestIds = latestIdRows.map((r) => r.id);
    const hydratedLogs =
      latestIds.length > 0
        ? await prisma.workLog.findMany({
            where: { id: { in: latestIds } },
            include: {
              tasks: { select: { taskId: true } },
              activities: { orderBy: { sortOrder: "asc" } },
            },
          })
        : [];

    const logByUserId = new Map<string, any>();
    for (const log of hydratedLogs) {
      logByUserId.set(log.employeeId, log);
    }

    const todayKey = getISTTodayDateKey();
    const todayAttendances = await prisma.attendance.findMany({
      where: {
        employeeId: { in: userIds },
        dateKey: todayKey,
      },
    });

    const attendanceByUserId = new Map<string, any>();
    for (const att of todayAttendances) {
      attendanceByUserId.set(att.employeeId, att);
    }

    const combined = users.map((u) => {
      const log = logByUserId.get(u.id) ?? null;
      const att = attendanceByUserId.get(u.id) ?? null;
      const serialized = log ? serializeWorkLog(log) : null;
      const activityTimestamp = serialized
        ? new Date(
            serialized.lastUpdatedAt ||
              serialized.submittedAt ||
              serialized.updatedAt ||
              serialized.date
          ).getTime()
        : 0;

      return {
        employee: {
          _id: u.id,
          name: u.name,
          email: u.email,
          employeeId: u.employeeId || null,
          department: u.department || null,
          designation: u.designation || null,
          role: u.role,
          isActive: u.isActive,
          availabilityStatus: u.availabilityStatus,
        },
        latestWorkLog: serialized
          ? {
              _id: serialized._id,
              date: serialized.date,
              dateKey: serialized.dateKey || getISTDateKey(serialized.date),
              summary: serialized.summary,
              activities: serialized.activities || [],
              tasks: serialized.tasks || [],
              blockers: serialized.blockers || "",
              notes: serialized.notes || "",
              source: serialized.source || "MANUAL",
              submittedAt: serialized.submittedAt,
              lastUpdatedAt:
                serialized.lastUpdatedAt ||
                serialized.updatedAt ||
                serialized.submittedAt,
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

    const filtered = date
      ? combined.filter((row) => row.latestWorkLog !== null)
      : combined;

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
    if (!isValidUuid(id)) return null;
    const row = await prisma.workLog.findUnique({
      where: { id },
      include: workLogInclude,
    });
    return serializeWorkLog(row);
  },

  async findToday(employeeId: string, now: Date = new Date()) {
    if (!isValidUuid(employeeId)) return null;
    const todayKey = getISTTodayDateKey(now);
    const bounds = getCanonicalDateBounds(todayKey);

    const row = await prisma.workLog.findFirst({
      where: {
        employeeId,
        OR: [
          { dateKey: todayKey },
          { date: { gte: bounds.start, lt: bounds.endExclusive } },
        ],
      },
      include: workLogInclude,
    });

    return serializeWorkLog(row);
  },

  async findByDate(employeeId: string, date: string) {
    if (!isValidUuid(employeeId)) return null;
    const bounds = getCanonicalDateBounds(date);

    const row = await prisma.workLog.findFirst({
      where: {
        employeeId,
        OR: [
          { dateKey: bounds.dateKey },
          { date: { gte: bounds.start, lt: bounds.endExclusive } },
        ],
      },
      include: workLogInclude,
    });

    return serializeWorkLog(row);
  },

  /**
   * Returns the complete monthly calendar in Asia/Kolkata (IST).
   */
  async monthly(employeeId: string, year: number, month: number) {
    if (!isValidUuid(employeeId)) {
      return { employeeId, year, month, days: [] };
    }

    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 1));

    const [logs, approvedLeaves, holidays, attendances, corrections] =
      await Promise.all([
        prisma.workLog.findMany({
          where: {
            employeeId,
            date: { gte: monthStart, lt: monthEnd },
          },
          include: workLogInclude,
        }),
        prisma.leaveRequest.findMany({
          where: {
            requestedById: employeeId,
            status: "APPROVED",
            leaveFrom: { lt: monthEnd },
            leaveTo: { gte: monthStart },
          },
          orderBy: [{ reviewedAt: "asc" }, { createdAt: "asc" }],
        }),
        prisma.holiday.findMany({
          where: { date: { gte: monthStart, lt: monthEnd } },
        }),
        prisma.attendance.findMany({
          where: {
            employeeId,
            date: { gte: monthStart, lt: monthEnd },
          },
        }),
        prisma.workLogCorrectionRequest.findMany({
          where: {
            employeeId,
            date: { gte: monthStart, lt: monthEnd },
          },
          orderBy: { submittedAt: "desc" },
        }),
      ]);

    const byDate = new Map<string, any>();
    for (const log of logs) {
      const serialized = serializeWorkLog(log)!;
      const key = serialized.dateKey || getISTDateKey(new Date(serialized.date));
      byDate.set(key, serialized);
    }

    const holidayByDate = new Map<string, any>();
    for (const hol of holidays) {
      const key = new Date(hol.date).toISOString().slice(0, 10);
      holidayByDate.set(key, {
        _id: hol.id,
        title: hol.title,
        type: hol.type,
      });
    }

    const attendanceByDate = new Map<string, any>();
    for (const att of attendances) {
      attendanceByDate.set(att.dateKey, {
        _id: att.id,
        status: att.status,
        source: att.source,
        markedAt: att.markedAt,
        correctionRequest: att.correctionRequestId ?? null,
      });
    }

    const correctionByDate = new Map<string, any>();
    for (const corr of corrections) {
      if (!correctionByDate.has(corr.dateKey)) {
        correctionByDate.set(corr.dateKey, {
          _id: corr.id,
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
            _id: leave.id,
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
      const key = `${String(year).padStart(4, "0")}-${String(month).padStart(
        2,
        "0"
      )}-${String(i + 1).padStart(2, "0")}`;

      const isSunday = isSundayDateKey(key);
      const isToday = key === todayKey;
      const isFuture = key > todayKey;
      const leave = leaveByDate.get(key) ?? null;
      const holiday = holidayByDate.get(key) ?? null;
      const log = byDate.get(key) ?? null;
      const attendance = attendanceByDate.get(key) ?? null;
      const correction = correctionByDate.get(key) ?? null;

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

    return { employeeId, year, month, days };
  },

  /**
   * Normal daily worklog submission in Asia/Kolkata (IST) inside a PostgreSQL transaction.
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
    const todayKey = getISTTodayDateKey(now);

    if (input.date && getISTDateKey(input.date) !== todayKey) {
      throw new Error(
        `Worklog submission is restricted to today's IST date (${todayKey}). Please submit a correction request for past dates.`
      );
    }

    const canonicalDate = parseDateKeyToCanonicalDate(todayKey);
    const bounds = getCanonicalDateBounds(todayKey);

    const user = isValidUuid(input.employee)
      ? await prisma.user.findUnique({
          where: { id: input.employee },
          select: {
            id: true,
            name: true,
            employeeId: true,
            department: true,
            isActive: true,
          },
        })
      : null;

    if (!user || !user.isActive) {
      throw new Error("Active employee profile not found.");
    }

    const approvedLeave = await prisma.leaveRequest.findFirst({
      where: {
        requestedById: input.employee,
        status: "APPROVED",
        leaveFrom: { lt: bounds.endExclusive },
        leaveTo: { gte: bounds.start },
      },
      select: { id: true },
    });

    if (approvedLeave) {
      throw new Error("Cannot create a work log on an approved leave date.");
    }

    const existing = await prisma.workLog.findFirst({
      where: {
        employeeId: input.employee,
        OR: [
          { dateKey: todayKey },
          { date: { gte: bounds.start, lt: bounds.endExclusive } },
        ],
      },
      select: { id: true },
    });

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

    try {
      const created = await prisma.$transaction(async (tx) => {
        const wl = await tx.workLog.create({
          data: {
            employeeId: input.employee,
            date: canonicalDate,
            dateKey: todayKey,
            summary,
            blockers: input.blockers?.trim() ?? "",
            notes: input.notes?.trim() ?? "",
            source: "MANUAL",
            submittedAt: now,
            lastUpdatedAt: now,
            ...(tasks.length > 0
              ? {
                  tasks: {
                    createMany: {
                      data: tasks.map((taskId) => ({ taskId })),
                      skipDuplicates: true,
                    },
                  },
                }
              : {}),
            ...(activities.length > 0
              ? {
                  activities: {
                    create: activities.map((act, idx) => ({
                      title: act.title,
                      description: act.description,
                      taskId: act.task ?? null,
                      status: act.status,
                      durationMinutes: act.durationMinutes ?? null,
                      sortOrder: idx,
                    })),
                  },
                }
              : {}),
          },
          include: workLogInclude,
        });

        const prevAttendance = await tx.attendance.findUnique({
          where: {
            employeeId_dateKey: { employeeId: input.employee, dateKey: todayKey },
          },
          select: { status: true },
        });

        const attendanceDoc = await tx.attendance.upsert({
          where: {
            employeeId_dateKey: { employeeId: input.employee, dateKey: todayKey },
          },
          update: {
            employeeName: user.name,
            employeeCode: user.employeeId || null,
            department: user.department || null,
            date: canonicalDate,
            status: "PRESENT",
            source: "WORKLOG_SUBMISSION",
            workLogId: wl.id,
            markedAt: now,
            notes: "Daily worklog submitted",
          },
          create: {
            employeeId: input.employee,
            employeeName: user.name,
            employeeCode: user.employeeId || null,
            department: user.department || null,
            date: canonicalDate,
            dateKey: todayKey,
            status: "PRESENT",
            source: "WORKLOG_SUBMISSION",
            workLogId: wl.id,
            markedAt: now,
            notes: "Daily worklog submitted",
          },
        });

        await tx.attendanceAuditLog.create({
          data: {
            attendanceId: attendanceDoc.id,
            employeeId: input.employee,
            employeeName: user.name,
            date: canonicalDate,
            dateKey: todayKey,
            actorId: input.employee,
            actorName: user.name,
            actorRole: "EMPLOYEE",
            action: "WORKLOG_PRESENT",
            source: "WORKLOG_SUBMISSION",
            previousStatus: prevAttendance?.status ?? "NONE",
            newStatus: "PRESENT",
            reason: "Employee submitted daily worklog",
            workLogId: wl.id,
            occurredAt: now,
          },
        });

        return wl;
      });

      return serializeWorkLog(created);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new Error(
          `Duplicate worklog: a work log has already been submitted for ${todayKey} (IST).`
        );
      }
      throw err;
    }
  },

  /**
   * Updates today's IST worklog; historical dates are blocked.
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
    if (!isValidUuid(id)) {
      throw new Error("Work log not found");
    }

    const existing = await prisma.workLog.findUnique({
      where: { id },
      include: {
        tasks: { select: { taskId: true } },
        activities: { orderBy: { sortOrder: "asc" } },
      },
    });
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
    const leave = await prisma.leaveRequest.findFirst({
      where: {
        requestedById: existing.employeeId,
        status: "APPROVED",
        leaveFrom: { lt: bounds.endExclusive },
        leaveTo: { gte: bounds.start },
      },
      select: { id: true },
    });

    if (leave) {
      throw new Error("Cannot update a work log on an approved leave date.");
    }

    const activities: NormalizedActivity[] =
      input.activities !== undefined
        ? normalizeActivities(input.activities)
        : existing.activities.map((a) => ({
            title: a.title,
            description: a.description,
            task: a.taskId ?? undefined,
            status: a.status,
            durationMinutes: a.durationMinutes ?? undefined,
          }));

    const summary = buildEffectiveSummary(input.summary, activities);
    if (!summary) {
      throw new Error("Please provide a work summary or at least one activity.");
    }

    const tasks =
      input.tasks !== undefined || input.activities !== undefined
        ? collectTaskIds(input.tasks, activities)
        : existing.tasks.map((t) => t.taskId);

    const updated = await prisma.$transaction(async (tx) => {
      if (input.tasks !== undefined || input.activities !== undefined) {
        await tx.workLogTask.deleteMany({ where: { workLogId: id } });
        if (tasks.length > 0) {
          await tx.workLogTask.createMany({
            data: tasks.map((taskId) => ({ workLogId: id, taskId })),
            skipDuplicates: true,
          });
        }
      }

      if (input.activities !== undefined) {
        await tx.workLogActivity.deleteMany({ where: { workLogId: id } });
        if (activities.length > 0) {
          await tx.workLogActivity.createMany({
            data: activities.map((act, idx) => ({
              workLogId: id,
              title: act.title,
              description: act.description,
              taskId: act.task ?? null,
              status: act.status,
              durationMinutes: act.durationMinutes ?? null,
              sortOrder: idx,
            })),
          });
        }
      }

      return tx.workLog.update({
        where: { id },
        data: {
          dateKey: existingKey,
          summary,
          blockers: input.blockers?.trim() ?? "",
          notes: input.notes?.trim() ?? "",
          lastUpdatedAt: now,
          submittedAt: existing.submittedAt || now,
        },
        include: workLogInclude,
      });
    });

    return serializeWorkLog(updated)!;
  },

  async delete(id: string) {
    if (!isValidUuid(id)) return null;
    try {
      const deleted = await prisma.workLog.delete({ where: { id } });
      return serializeWorkLog(deleted);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2025"
      ) {
        return null;
      }
      throw error;
    }
  },

  async employeeHistory(employeeId: string) {
    if (!isValidUuid(employeeId)) return [];
    const rows = await prisma.workLog.findMany({
      where: { employeeId },
      include: workLogInclude,
      orderBy: { date: "desc" },
    });
    return rows.map((r) => serializeWorkLog(r)!);
  },

  async todaysSubmissions(
    requester: RequestingUser,
    now: Date = new Date()
  ) {
    const visibleIds = await this.getVisibleEmployeeIds(requester);
    const todayKey = getISTTodayDateKey(now);
    const bounds = getCanonicalDateBounds(todayKey);

    const rows = await prisma.workLog.findMany({
      where: {
        employeeId: { in: visibleIds },
        OR: [
          { dateKey: todayKey },
          { date: { gte: bounds.start, lt: bounds.endExclusive } },
        ],
      },
      include: workLogInclude,
      orderBy: [{ lastUpdatedAt: "desc" }, { createdAt: "desc" }],
    });

    return rows.map((r) => serializeWorkLog(r)!);
  },
};
