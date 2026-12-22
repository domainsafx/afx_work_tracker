import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import {
  assertDistributedLockOwnedInTransaction,
  renewDistributedLockInTransaction,
  throwIfDistributedLockAborted,
  type DistributedLockContext,
} from "@/lib/distributedLock";
import { isUniqueConstraintError, isValidUuid } from "@/lib/prisma-helpers";
import { notificationService } from "@/services/notificationService";
import type { UserRole } from "@/types";
import {
  getISTDateKey,
  getISTTodayDateKey,
  getISTYesterdayDateKey,
  parseDateKeyToCanonicalDate,
  getCanonicalDateBounds,
  isISTDayClosed,
  isSundayDateKey,
} from "@/lib/timezone";

const RECONCILIATION_LOCK_TTL_MS = 60_000;

function assertReconciliationActive(context?: DistributedLockContext): void {
  if (context) throwIfDistributedLockAborted(context);
}

async function inAttendanceReconciliationTransaction<T>(
  context: DistributedLockContext | undefined,
  operation: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  assertReconciliationActive(context);
  return prisma.$transaction(async (tx) => {
    if (context) await assertDistributedLockOwnedInTransaction(tx, context);
    assertReconciliationActive(context);
    const result = await operation(tx);
    assertReconciliationActive(context);
    if (context) {
      await renewDistributedLockInTransaction(
        tx,
        context,
        RECONCILIATION_LOCK_TTL_MS
      );
    }
    return result;
  });
}

export interface AutoLeaveResult {
  dateKey: string;
  skipped: boolean;
  skipReason?: string;
  evaluatedEmployees: number;
  markedLeaveCount: number;
  alreadyRecordedCount: number;
  approvedLeaveCount: number;
  presentWorklogCount: number;
}

export const attendanceService = {
  /**
   * Automatic end-of-day IST attendance marking job.
   */
  async markAutomaticLeaveForDate(
    options: {
      targetDateKey?: string;
      now?: Date;
      lockContext?: DistributedLockContext;
    } = {}
  ): Promise<AutoLeaveResult> {
    const lockContext = options.lockContext;
    assertReconciliationActive(lockContext);
    const now = options.now ?? new Date();
    const dateKey = options.targetDateKey
      ? getISTDateKey(options.targetDateKey)
      : getISTYesterdayDateKey(now);

    if (!isISTDayClosed(dateKey, now)) {
      return {
        dateKey,
        skipped: true,
        skipReason: `IST calendar day ${dateKey} has not closed yet.`,
        evaluatedEmployees: 0,
        markedLeaveCount: 0,
        alreadyRecordedCount: 0,
        approvedLeaveCount: 0,
        presentWorklogCount: 0,
      };
    }

    if (isSundayDateKey(dateKey)) {
      return {
        dateKey,
        skipped: true,
        skipReason: `${dateKey} is a Sunday (non-working day).`,
        evaluatedEmployees: 0,
        markedLeaveCount: 0,
        alreadyRecordedCount: 0,
        approvedLeaveCount: 0,
        presentWorklogCount: 0,
      };
    }

    const bounds = getCanonicalDateBounds(dateKey);
    const holiday = await prisma.holiday.findFirst({
      where: {
        date: { gte: bounds.start, lt: bounds.endExclusive },
      },
      select: { id: true, title: true },
    });
    assertReconciliationActive(lockContext);

    if (holiday) {
      return {
        dateKey,
        skipped: true,
        skipReason: `${dateKey} is a company holiday (${holiday.title}).`,
        evaluatedEmployees: 0,
        markedLeaveCount: 0,
        alreadyRecordedCount: 0,
        approvedLeaveCount: 0,
        presentWorklogCount: 0,
      };
    }

    const activeUsers = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: ["EMPLOYEE", "ADMIN"] },
      },
      select: {
        id: true,
        name: true,
        email: true,
        employeeId: true,
        department: true,
        role: true,
        joiningDate: true,
        endDate: true,
      },
    });
    assertReconciliationActive(lockContext);

    let evaluatedEmployees = 0;
    let markedLeaveCount = 0;
    let alreadyRecordedCount = 0;
    let approvedLeaveCount = 0;
    let presentWorklogCount = 0;

    for (const user of activeUsers) {
      assertReconciliationActive(lockContext);
      if (user.joiningDate) {
        const joinKey = getISTDateKey(user.joiningDate);
        if (dateKey < joinKey) {
          continue;
        }
      }

      if (user.endDate) {
        const endKey = getISTDateKey(user.endDate);
        if (dateKey > endKey) {
          continue;
        }
      }

      evaluatedEmployees++;
      const userId = user.id;

      // 1. Check authoritative existing Attendance record (idempotent short-circuit)
      const existingAttendance = await prisma.attendance.findUnique({
        where: { employeeId_dateKey: { employeeId: userId, dateKey } },
        select: { id: true },
      });
      assertReconciliationActive(lockContext);

      if (existingAttendance) {
        alreadyRecordedCount++;
        continue;
      }

      // 2. Check if employee submitted a WorkLog for dateKey
      const existingWorkLog = await prisma.workLog.findFirst({
        where: {
          employeeId: userId,
          OR: [
            { dateKey },
            { date: { gte: bounds.start, lt: bounds.endExclusive } },
          ],
        },
        select: { id: true, source: true },
      });
      assertReconciliationActive(lockContext);

      if (existingWorkLog) {
        presentWorklogCount++;
        try {
          await inAttendanceReconciliationTransaction(lockContext, async (tx) => {
            const att = await tx.attendance.create({
              data: {
                employeeId: userId,
                employeeName: user.name,
                employeeCode: user.employeeId || null,
                department: user.department || null,
                date: bounds.start,
                dateKey,
                status: "PRESENT",
                source:
                  existingWorkLog.source === "CORRECTION_REQUEST"
                    ? "CORRECTION_APPROVAL"
                    : "WORKLOG_SUBMISSION",
                workLogId: existingWorkLog.id,
                markedAt: now,
                notes: "Verified worklog present during daily reconciliation",
              },
            });
            assertReconciliationActive(lockContext);

            await tx.attendanceAuditLog.create({
              data: {
                attendanceId: att.id,
                employeeId: userId,
                employeeName: user.name,
                date: bounds.start,
                dateKey,
                actorId: null,
                actorName: "System (Auto Attendance)",
                actorRole: "SYSTEM",
                action: "WORKLOG_PRESENT",
                source: "WORKLOG_SUBMISSION",
                previousStatus: "NONE",
                newStatus: "PRESENT",
                reason: `Worklog verified for ${dateKey} (IST)`,
                workLogId: existingWorkLog.id,
                occurredAt: now,
              },
            });
            assertReconciliationActive(lockContext);
          });
        } catch (err) {
          if (!isUniqueConstraintError(err)) throw err;
        }
        continue;
      }

      // 3. Check if employee has an Approved LeaveRequest covering dateKey
      const approvedLeave = await prisma.leaveRequest.findFirst({
        where: {
          requestedById: userId,
          status: "APPROVED",
          leaveFrom: { lt: bounds.endExclusive },
          leaveTo: { gte: bounds.start },
        },
        select: { id: true, reason: true },
      });
      assertReconciliationActive(lockContext);

      if (approvedLeave) {
        approvedLeaveCount++;
        try {
          await inAttendanceReconciliationTransaction(lockContext, async (tx) => {
            const att = await tx.attendance.create({
              data: {
                employeeId: userId,
                employeeName: user.name,
                employeeCode: user.employeeId || null,
                department: user.department || null,
                date: bounds.start,
                dateKey,
                status: "LEAVE",
                source: "APPROVED_LEAVE_REQUEST",
                leaveRequestId: approvedLeave.id,
                markedAt: now,
                notes: `Approved leave: ${approvedLeave.reason}`,
              },
            });
            assertReconciliationActive(lockContext);

            await tx.attendanceAuditLog.create({
              data: {
                attendanceId: att.id,
                employeeId: userId,
                employeeName: user.name,
                date: bounds.start,
                dateKey,
                actorId: null,
                actorName: "System (Auto Attendance)",
                actorRole: "SYSTEM",
                action: "LEAVE_APPROVED",
                source: "APPROVED_LEAVE_REQUEST",
                previousStatus: "NONE",
                newStatus: "LEAVE",
                reason: `Approved leave covering ${dateKey}`,
                occurredAt: now,
              },
            });
            assertReconciliationActive(lockContext);
          });
        } catch (err) {
          if (!isUniqueConstraintError(err)) throw err;
        }
        continue;
      }

      // 4. Missing WorkLog & no approved leave -> Automatically mark LEAVE
      let created = false;
      try {
        await inAttendanceReconciliationTransaction(lockContext, async (tx) => {
          const att = await tx.attendance.create({
            data: {
              employeeId: userId,
              employeeName: user.name,
              employeeCode: user.employeeId || null,
              department: user.department || null,
              date: bounds.start,
              dateKey,
              status: "LEAVE",
              source: "AUTO_WORKLOG_MISSING",
              markedAt: now,
              notes: `Automatically marked LEAVE — no worklog submitted for ${dateKey} (IST).`,
            },
          });
          assertReconciliationActive(lockContext);

          await tx.attendanceAuditLog.create({
            data: {
              attendanceId: att.id,
              employeeId: userId,
              employeeName: user.name,
              date: bounds.start,
              dateKey,
              actorId: null,
              actorName: "System (Auto Attendance)",
              actorRole: "SYSTEM",
              action: "AUTO_MARKED_LEAVE",
              source: "AUTO_WORKLOG_MISSING",
              previousStatus: "NONE",
              newStatus: "LEAVE",
              reason: `No worklog submitted by end of IST day ${dateKey}`,
              occurredAt: now,
            },
          });
          assertReconciliationActive(lockContext);
        });
        created = true;
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          alreadyRecordedCount++;
          continue;
        }
        throw err;
      }

      if (created) {
        markedLeaveCount++;
        assertReconciliationActive(lockContext);
        await notificationService.create({
          recipient: userId,
          title: `Automatic Leave Marked (${dateKey})`,
          message: `You did not submit a daily worklog for ${dateKey} (IST), so your attendance was automatically marked as LEAVE. If you worked on this day, please submit a Worklog Correction Request.`,
          type: "AUTO_LEAVE_MARKED",
          dedupeKey: `auto-leave:${userId}:${dateKey}`,
        });
        assertReconciliationActive(lockContext);
      }
    }

    return {
      dateKey,
      skipped: false,
      evaluatedEmployees,
      markedLeaveCount,
      alreadyRecordedCount,
      approvedLeaveCount,
      presentWorklogCount,
    };
  },

  /**
   * Attendance overview for Admin & Super Admin dashboards (scoped by role).
   */
  async getAttendanceOverview(options: {
    dateKey?: string;
    department?: string;
    search?: string;
    requestingUserRole: UserRole;
  }) {
    if (
      options.requestingUserRole !== "SUPER_ADMIN" &&
      options.requestingUserRole !== "ADMIN"
    ) {
      throw new Error("FORBIDDEN");
    }

    const dateKey = options.dateKey
      ? getISTDateKey(options.dateKey)
      : getISTTodayDateKey();
    const bounds = getCanonicalDateBounds(dateKey);

    const allowedRoles: UserRole[] =
      options.requestingUserRole === "SUPER_ADMIN"
        ? ["ADMIN", "EMPLOYEE"]
        : ["EMPLOYEE"];

    const userWhere: any = {
      isActive: true,
      role: { in: allowedRoles },
    };

    if (options.department && options.department !== "ALL") {
      userWhere.department = options.department;
    }

    if (options.search && options.search.trim()) {
      const s = options.search.trim();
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
        role: true,
        joiningDate: true,
        endDate: true,
      },
      orderBy: { name: "asc" },
    });

    const userIds = users.map((u) => u.id);

    const [
      attendances,
      workLogs,
      approvedLeaves,
      pendingCorrections,
      autoLeavesRecent,
      correctionGroups,
    ] = await Promise.all([
      userIds.length > 0
        ? prisma.attendance.findMany({
            where: { employeeId: { in: userIds }, dateKey },
          })
        : Promise.resolve([]),
      userIds.length > 0
        ? prisma.workLog.findMany({
            where: {
              employeeId: { in: userIds },
              OR: [
                { dateKey },
                { date: { gte: bounds.start, lt: bounds.endExclusive } },
              ],
            },
          })
        : Promise.resolve([]),
      userIds.length > 0
        ? prisma.leaveRequest.findMany({
            where: {
              requestedById: { in: userIds },
              status: "APPROVED",
              leaveFrom: { lt: bounds.endExclusive },
              leaveTo: { gte: bounds.start },
            },
          })
        : Promise.resolve([]),
      userIds.length > 0
        ? prisma.workLogCorrectionRequest.count({
            where: { employeeId: { in: userIds }, status: "PENDING" },
          })
        : Promise.resolve(0),
      userIds.length > 0
        ? prisma.attendance.findMany({
            where: {
              employeeId: { in: userIds },
              status: "LEAVE",
              source: "AUTO_WORKLOG_MISSING",
            },
            orderBy: [{ dateKey: "desc" }, { markedAt: "desc" }],
            take: 30,
          })
        : Promise.resolve([]),
      userIds.length > 0
        ? prisma.workLogCorrectionRequest.groupBy({
            by: ["department", "status"],
            where: { employeeId: { in: userIds } },
            _count: { _all: true },
          })
        : Promise.resolve([]),
    ]);

    const attByEmp = new Map(attendances.map((a) => [a.employeeId, a]));
    const logByEmp = new Map(workLogs.map((l) => [l.employeeId, l]));
    const leaveByEmp = new Map(
      approvedLeaves.map((lv) => [lv.requestedById, lv])
    );

    const deptMap = new Map<
      string,
      {
        department: string;
        totalEmployees: number;
        present: number;
        autoLeave: number;
        approvedLeave: number;
        pendingWorklog: number;
        pendingCorrections: number;
      }
    >();

    let presentCount = 0;
    let approvedLeaveCount = 0;
    let autoLeaveCount = 0;
    let pendingSubmissionCount = 0;

    const rows = users.map((u) => {
      const uid = u.id;
      const att = attByEmp.get(uid);
      const log = logByEmp.get(uid);
      const lv = leaveByEmp.get(uid);
      const deptName = u.department || "Unassigned";

      if (!deptMap.has(deptName)) {
        deptMap.set(deptName, {
          department: deptName,
          totalEmployees: 0,
          present: 0,
          autoLeave: 0,
          approvedLeave: 0,
          pendingWorklog: 0,
          pendingCorrections: 0,
        });
      }
      const deptStats = deptMap.get(deptName)!;
      deptStats.totalEmployees++;

      let effectiveStatus:
        | "PRESENT"
        | "AUTO_LEAVE"
        | "APPROVED_LEAVE"
        | "PENDING_WORKLOG" = "PENDING_WORKLOG";

      if (att?.status === "PRESENT" || log) {
        effectiveStatus = "PRESENT";
        presentCount++;
        deptStats.present++;
      } else if (
        att?.status === "LEAVE" &&
        att?.source === "AUTO_WORKLOG_MISSING"
      ) {
        effectiveStatus = "AUTO_LEAVE";
        autoLeaveCount++;
        deptStats.autoLeave++;
      } else if (lv || att?.source === "APPROVED_LEAVE_REQUEST") {
        effectiveStatus = "APPROVED_LEAVE";
        approvedLeaveCount++;
        deptStats.approvedLeave++;
      } else {
        effectiveStatus = "PENDING_WORKLOG";
        pendingSubmissionCount++;
        deptStats.pendingWorklog++;
      }

      return {
        employee: {
          _id: uid,
          name: u.name,
          email: u.email,
          employeeId: u.employeeId || null,
          department: u.department || null,
          role: u.role,
        },
        dateKey,
        status: effectiveStatus,
        source:
          att?.source ??
          (log
            ? "WORKLOG_SUBMISSION"
            : lv
              ? "APPROVED_LEAVE_REQUEST"
              : null),
        markedAt: att?.markedAt ?? log?.submittedAt ?? null,
        workLogSummary: log?.summary ?? null,
      };
    });

    for (const grp of correctionGroups) {
      const dept = grp.department || "Unassigned";
      if (!deptMap.has(dept)) {
        deptMap.set(dept, {
          department: dept,
          totalEmployees: 0,
          present: 0,
          autoLeave: 0,
          approvedLeave: 0,
          pendingWorklog: 0,
          pendingCorrections: 0,
        });
      }
      if (grp.status === "PENDING") {
        deptMap.get(dept)!.pendingCorrections += grp._count._all;
      }
    }

    return {
      dateKey,
      summary: {
        totalEmployees: users.length,
        presentCount,
        approvedLeaveCount,
        autoLeaveCount,
        pendingSubmissionCount,
        pendingCorrectionsCount: pendingCorrections,
      },
      departments: Array.from(deptMap.values()).sort((a, b) =>
        a.department.localeCompare(b.department)
      ),
      employees: rows,
      autoLeaveEmployees: autoLeavesRecent.map((a) => ({
        _id: a.id,
        employeeId: a.employeeId,
        employeeName: a.employeeName,
        employeeCode: a.employeeCode || null,
        department: a.department || null,
        dateKey: a.dateKey,
        status: a.status,
        source: a.source,
        markedAt: a.markedAt,
        notes: a.notes,
      })),
    };
  },

  /**
   * Returns an employee's attendance history and audit trail.
   */
  async getEmployeeAttendance(
    employeeId: string,
    options: { limit?: number } = {}
  ) {
    const todayKey = getISTTodayDateKey();
    if (!isValidUuid(employeeId)) {
      return {
        todayKey,
        todayWorkLogSubmitted: false,
        todayAttendance: null,
        recentAttendances: [],
        autoMarkedLeaveDates: [],
        auditLogs: [],
      };
    }

    const limit = Math.min(60, Math.max(1, options.limit ?? 30));

    const [todayWorkLog, todayAttendance, recentAttendances, auditLogs] =
      await Promise.all([
        prisma.workLog.findFirst({
          where: { employeeId, dateKey: todayKey },
          select: { id: true },
        }),
        prisma.attendance.findUnique({
          where: { employeeId_dateKey: { employeeId, dateKey: todayKey } },
        }),
        prisma.attendance.findMany({
          where: { employeeId },
          orderBy: { dateKey: "desc" },
          take: limit,
        }),
        prisma.attendanceAuditLog.findMany({
          where: { employeeId },
          orderBy: { occurredAt: "desc" },
          take: limit,
        }),
      ]);

    return {
      todayKey,
      todayWorkLogSubmitted: Boolean(todayWorkLog),
      todayAttendance: todayAttendance
        ? {
            status: todayAttendance.status,
            source: todayAttendance.source,
            dateKey: todayAttendance.dateKey,
            markedAt: todayAttendance.markedAt,
          }
        : null,
      recentAttendances: recentAttendances.map((a) => ({
        _id: a.id,
        dateKey: a.dateKey,
        status: a.status,
        source: a.source,
        markedAt: a.markedAt,
        notes: a.notes,
        correctionRequest: a.correctionRequestId ?? null,
      })),
      autoMarkedLeaveDates: recentAttendances
        .filter(
          (a) => a.status === "LEAVE" && a.source === "AUTO_WORKLOG_MISSING"
        )
        .map((a) => ({
          _id: a.id,
          dateKey: a.dateKey,
          markedAt: a.markedAt,
          notes: a.notes,
        })),
      auditLogs: auditLogs.map((l) => ({
        _id: l.id,
        dateKey: l.dateKey,
        actorName: l.actorName,
        actorRole: l.actorRole,
        action: l.action,
        source: l.source,
        previousStatus: l.previousStatus,
        newStatus: l.newStatus,
        reason: l.reason,
        occurredAt: l.occurredAt,
      })),
    };
  },
};

export { parseDateKeyToCanonicalDate };
