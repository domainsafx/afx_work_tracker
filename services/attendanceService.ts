import { connectDB } from "@/lib/db";
import User from "@/models/User";
import { WorkLog } from "@/models/WorkLog";
import LeaveRequest from "@/models/LeaveRequest";
import Holiday from "@/models/Holiday";
import Attendance from "@/models/Attendance";
import AttendanceAuditLog from "@/models/AttendanceAuditLog";
import WorkLogCorrectionRequest from "@/models/WorkLogCorrectionRequest";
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
   *
   * Rules enforced:
   * - Evaluates yesterday in Asia/Kolkata (IST) by default, or an explicit `targetDateKey`.
   * - STRICTLY blocks marking while the target IST calendar day is still in progress.
   * - Skips Sundays and company holidays (`Holiday`).
   * - Evaluates only active employees (`isActive: true`, `role: EMPLOYEE | ADMIN`).
   * - Respects `joiningDate` and `endDate` boundaries.
   * - Never overwrites existing `WorkLog`, approved `LeaveRequest`, or authoritative `Attendance`.
   * - Fully idempotent: safe to retry without duplicate Attendance, Audit, or Notification records.
   */
  async markAutomaticLeaveForDate(options: {
    targetDateKey?: string;
    now?: Date;
  } = {}): Promise<AutoLeaveResult> {
    await connectDB();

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
    const holiday = await Holiday.findOne({
      date: { $gte: bounds.start, $lt: bounds.endExclusive },
    }).lean();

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

    const activeUsers = await User.find({
      isActive: true,
      role: { $in: ["EMPLOYEE", "ADMIN"] },
    })
      .select("name email employeeId department role joiningDate endDate")
      .lean();

    let evaluatedEmployees = 0;
    let markedLeaveCount = 0;
    let alreadyRecordedCount = 0;
    let approvedLeaveCount = 0;
    let presentWorklogCount = 0;

    for (const user of activeUsers) {
      // Respect joiningDate (in IST)
      if ((user as any).joiningDate) {
        const joinKey = getISTDateKey((user as any).joiningDate);
        if (dateKey < joinKey) {
          continue;
        }
      }

      // Respect employment endDate (in IST)
      if ((user as any).endDate) {
        const endKey = getISTDateKey((user as any).endDate);
        if (dateKey > endKey) {
          continue;
        }
      }

      evaluatedEmployees++;
      const userId = String((user as any)._id);

      // 1. Check authoritative existing Attendance record first (idempotent short-circuit)
      const existingAttendance = await Attendance.findOne({
        employee: userId,
        dateKey,
      }).lean();

      if (existingAttendance) {
        alreadyRecordedCount++;
        continue;
      }

      // 2. Check if employee submitted a WorkLog for dateKey
      const existingWorkLog = await WorkLog.findOne({
        employee: userId,
        $or: [
          { dateKey },
          { date: { $gte: bounds.start, $lt: bounds.endExclusive } },
        ],
      }).lean();

      if (existingWorkLog) {
        presentWorklogCount++;
        // Sync authoritative PRESENT attendance record safely
        try {
          const att = await Attendance.create({
            employee: userId,
            employeeName: (user as any).name,
            employeeCode: (user as any).employeeId || undefined,
            department: (user as any).department || undefined,
            date: bounds.start,
            dateKey,
            status: "PRESENT",
            source:
              (existingWorkLog as any).source === "CORRECTION_REQUEST"
                ? "CORRECTION_APPROVAL"
                : "WORKLOG_SUBMISSION",
            workLog: existingWorkLog._id,
            markedAt: now,
            notes: "Verified worklog present during daily reconciliation",
          });
          await AttendanceAuditLog.create({
            attendance: att._id,
            employee: userId,
            employeeName: (user as any).name,
            date: bounds.start,
            dateKey,
            actor: null,
            actorName: "System (Auto Attendance)",
            actorRole: "SYSTEM",
            action: "WORKLOG_PRESENT",
            source: "WORKLOG_SUBMISSION",
            previousStatus: "NONE",
            newStatus: "PRESENT",
            reason: `Worklog verified for ${dateKey} (IST)`,
            workLog: existingWorkLog._id,
            occurredAt: now,
          });
        } catch (err: any) {
          if (err?.code !== 11000) throw err;
        }
        continue;
      }

      // 3. Check if employee has an Approved LeaveRequest covering dateKey
      const approvedLeave = await LeaveRequest.findOne({
        requestedBy: userId,
        status: "APPROVED",
        leaveFrom: { $lt: bounds.endExclusive },
        leaveTo: { $gte: bounds.start },
      }).lean();

      if (approvedLeave) {
        approvedLeaveCount++;
        try {
          const att = await Attendance.create({
            employee: userId,
            employeeName: (user as any).name,
            employeeCode: (user as any).employeeId || undefined,
            department: (user as any).department || undefined,
            date: bounds.start,
            dateKey,
            status: "LEAVE",
            source: "APPROVED_LEAVE_REQUEST",
            leaveRequest: approvedLeave._id,
            markedAt: now,
            notes: `Approved leave: ${approvedLeave.reason}`,
          });
          await AttendanceAuditLog.create({
            attendance: att._id,
            employee: userId,
            employeeName: (user as any).name,
            date: bounds.start,
            dateKey,
            actor: null,
            actorName: "System (Auto Attendance)",
            actorRole: "SYSTEM",
            action: "LEAVE_APPROVED",
            source: "APPROVED_LEAVE_REQUEST",
            previousStatus: "NONE",
            newStatus: "LEAVE",
            reason: `Approved leave covering ${dateKey}`,
            occurredAt: now,
          });
        } catch (err: any) {
          if (err?.code !== 11000) throw err;
        }
        continue;
      }

      // 4. Missing WorkLog & no approved leave -> Automatically mark LEAVE
      let createdAttendance;
      try {
        createdAttendance = await Attendance.create({
          employee: userId,
          employeeName: (user as any).name,
          employeeCode: (user as any).employeeId || undefined,
          department: (user as any).department || undefined,
          date: bounds.start,
          dateKey,
          status: "LEAVE",
          source: "AUTO_WORKLOG_MISSING",
          markedAt: now,
          notes: `Automatically marked LEAVE — no worklog submitted for ${dateKey} (IST).`,
        });
      } catch (err: any) {
        if (err?.code === 11000) {
          alreadyRecordedCount++;
          continue;
        }
        throw err;
      }

      markedLeaveCount++;

      await AttendanceAuditLog.create({
        attendance: createdAttendance._id,
        employee: userId,
        employeeName: (user as any).name,
        date: bounds.start,
        dateKey,
        actor: null,
        actorName: "System (Auto Attendance)",
        actorRole: "SYSTEM",
        action: "AUTO_MARKED_LEAVE",
        source: "AUTO_WORKLOG_MISSING",
        previousStatus: "NONE",
        newStatus: "LEAVE",
        reason: `No worklog submitted by end of IST day ${dateKey}`,
        occurredAt: now,
      });

      // Deduplicated notification so retries never send duplicates
      await notificationService.create({
        recipient: userId,
        title: `Automatic Leave Marked (${dateKey})`,
        message: `You did not submit a daily worklog for ${dateKey} (IST), so your attendance was automatically marked as LEAVE. If you worked on this day, please submit a Worklog Correction Request.`,
        type: "AUTO_LEAVE_MARKED",
        dedupeKey: `auto-leave:${userId}:${dateKey}`,
      });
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
   * Uses IST calendar dates and bounds.
   */
  async getAttendanceOverview(options: {
    dateKey?: string;
    department?: string;
    search?: string;
    requestingUserRole: UserRole;
  }) {
    if (options.requestingUserRole !== "SUPER_ADMIN" && options.requestingUserRole !== "ADMIN") {
      throw new Error("FORBIDDEN");
    }

    await connectDB();

    const dateKey = options.dateKey
      ? getISTDateKey(options.dateKey)
      : getISTTodayDateKey();
    const bounds = getCanonicalDateBounds(dateKey);

    const allowedRoles: UserRole[] =
      options.requestingUserRole === "SUPER_ADMIN"
        ? ["ADMIN", "EMPLOYEE"]
        : ["EMPLOYEE"];

    const userFilter: Record<string, any> = {
      isActive: true,
      role: { $in: allowedRoles },
    };

    if (options.department && options.department !== "ALL") {
      userFilter.department = options.department;
    }

    if (options.search && options.search.trim()) {
      const s = options.search.trim();
      userFilter.$or = [
        { name: { $regex: s, $options: "i" } },
        { employeeId: { $regex: s, $options: "i" } },
        { email: { $regex: s, $options: "i" } },
      ];
    }

    const users = await User.find(userFilter)
      .select("name email employeeId department role joiningDate endDate")
      .sort({ name: 1 })
      .lean();

    const userIds = users.map((u: any) => u._id);

    const [attendances, workLogs, approvedLeaves, pendingCorrections, autoLeavesRecent] =
      await Promise.all([
        Attendance.find({
          employee: { $in: userIds },
          dateKey,
        }).lean(),
        WorkLog.find({
          employee: { $in: userIds },
          $or: [
            { dateKey },
            { date: { $gte: bounds.start, $lt: bounds.endExclusive } },
          ],
        })
          .select("employee summary lastUpdatedAt submittedAt source")
          .lean(),
        LeaveRequest.find({
          requestedBy: { $in: userIds },
          status: "APPROVED",
          leaveFrom: { $lt: bounds.endExclusive },
          leaveTo: { $gte: bounds.start },
        })
          .select("requestedBy reason")
          .lean(),
        WorkLogCorrectionRequest.countDocuments({
          employee: { $in: userIds },
          status: "PENDING",
        }),
        Attendance.find({
          employee: { $in: userIds },
          status: "LEAVE",
          source: "AUTO_WORKLOG_MISSING",
        })
          .sort({ dateKey: -1, markedAt: -1 })
          .limit(30)
          .lean(),
      ]);

    const attByUser = new Map<string, any>();
    for (const a of attendances) attByUser.set(String(a.employee), a);

    const logByUser = new Map<string, any>();
    for (const l of workLogs) logByUser.set(String(l.employee), l);

    const leaveByUser = new Map<string, any>();
    for (const lv of approvedLeaves) leaveByUser.set(String(lv.requestedBy), lv);

    let presentCount = 0;
    let approvedLeaveCount = 0;
    let autoLeaveCount = 0;
    let pendingSubmissionCount = 0;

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

    const rows = users.map((u: any) => {
      const uid = String(u._id);
      const dept = u.department || "Unassigned";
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
      const deptStats = deptMap.get(dept)!;
      deptStats.totalEmployees++;

      const att = attByUser.get(uid);
      const log = logByUser.get(uid);
      const lv = leaveByUser.get(uid);

      let effectiveStatus: "PRESENT" | "AUTO_LEAVE" | "APPROVED_LEAVE" | "PENDING_WORKLOG" =
        "PENDING_WORKLOG";

      if (att?.status === "PRESENT" || log) {
        effectiveStatus = "PRESENT";
        presentCount++;
        deptStats.present++;
      } else if (att?.status === "LEAVE" && att?.source === "AUTO_WORKLOG_MISSING") {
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
        source: att?.source ?? (log ? "WORKLOG_SUBMISSION" : lv ? "APPROVED_LEAVE_REQUEST" : null),
        markedAt: att?.markedAt ?? log?.submittedAt ?? null,
        workLogSummary: log?.summary ?? null,
      };
    });

    // Attach department-wise correction counts for Super Admin / Admin
    const correctionAgg = await WorkLogCorrectionRequest.aggregate([
      { $match: { employee: { $in: userIds } } },
      {
        $group: {
          _id: { department: "$department", status: "$status" },
          count: { $sum: 1 },
        },
      },
    ]);

    for (const c of correctionAgg) {
      const dept = c._id.department || "Unassigned";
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
      if (c._id.status === "PENDING") {
        deptMap.get(dept)!.pendingCorrections += c.count;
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
      autoLeaveEmployees: autoLeavesRecent.map((a: any) => ({
        _id: String(a._id),
        employeeId: String(a.employee),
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
   * Returns an employee's attendance history and audit trail (strictly scoped).
   */
  async getEmployeeAttendance(
    employeeId: string,
    options: { limit?: number } = {}
  ) {
    await connectDB();
    const limit = Math.min(60, Math.max(1, options.limit ?? 30));

    const [todayWorkLog, todayAttendance, recentAttendances, auditLogs] = await Promise.all([
      WorkLog.findOne({
        employee: employeeId,
        dateKey: getISTTodayDateKey(),
      }).lean(),
      Attendance.findOne({
        employee: employeeId,
        dateKey: getISTTodayDateKey(),
      }).lean(),
      Attendance.find({ employee: employeeId })
        .sort({ dateKey: -1 })
        .limit(limit)
        .lean(),
      AttendanceAuditLog.find({ employee: employeeId })
        .sort({ occurredAt: -1 })
        .limit(limit)
        .lean(),
    ]);

    return {
      todayKey: getISTTodayDateKey(),
      todayWorkLogSubmitted: Boolean(todayWorkLog),
      todayAttendance: todayAttendance
        ? {
            status: todayAttendance.status,
            source: todayAttendance.source,
            dateKey: todayAttendance.dateKey,
            markedAt: todayAttendance.markedAt,
          }
        : null,
      recentAttendances: recentAttendances.map((a: any) => ({
        _id: String(a._id),
        dateKey: a.dateKey,
        status: a.status,
        source: a.source,
        markedAt: a.markedAt,
        notes: a.notes,
        correctionRequest: a.correctionRequest ? String(a.correctionRequest) : null,
      })),
      autoMarkedLeaveDates: recentAttendances
        .filter((a: any) => a.status === "LEAVE" && a.source === "AUTO_WORKLOG_MISSING")
        .map((a: any) => ({
          _id: String(a._id),
          dateKey: a.dateKey,
          markedAt: a.markedAt,
          notes: a.notes,
        })),
      auditLogs: auditLogs.map((l: any) => ({
        _id: String(l._id),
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
