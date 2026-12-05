import mongoose from "mongoose";
import { connectDB } from "@/lib/db";
import User from "@/models/User";
import { WorkLog, type IWorkLogActivity } from "@/models/WorkLog";
import Attendance from "@/models/Attendance";
import AttendanceAuditLog from "@/models/AttendanceAuditLog";
import LeaveRequest from "@/models/LeaveRequest";
import Holiday from "@/models/Holiday";
import WorkLogCorrectionRequest, {
  type ICorrectionAttachment,
} from "@/models/WorkLogCorrectionRequest";
import { notificationService } from "@/services/notificationService";
import type { UserRole } from "@/types";
import { canReviewCorrectionOf } from "@/utils/permissions";
import {
  getISTDateKey,
  getISTTodayDateKey,
  parseDateKeyToCanonicalDate,
  getCanonicalDateBounds,
  isSundayDateKey,
} from "@/lib/timezone";

/**
 * Executes multi-document database mutations inside a MongoDB ACID transaction
 * when supported (Atlas / Replica Set), with automatic graceful fallback for
 * standalone local development servers where replica-set transactions are disabled.
 */
async function runInTransaction<T>(
  fn: (session: mongoose.ClientSession | undefined) => Promise<T>
): Promise<T> {
  if (
    mongoose.connection?.readyState !== 1 ||
    typeof mongoose.startSession !== "function"
  ) {
    return fn(undefined);
  }

  let dbSession: mongoose.ClientSession | undefined;
  try {
    dbSession = await mongoose.startSession();
  } catch {
    return fn(undefined);
  }

  try {
    let result!: T;
    await dbSession.withTransaction(async () => {
      result = await fn(dbSession);
    });
    return result;
  } catch (err: any) {
    if (
      err?.code === 20 ||
      /replica set|transaction numbers|sessions are not supported|withTransaction/i.test(
        err?.message || ""
      )
    ) {
      return fn(undefined);
    }
    throw err;
  } finally {
    if (dbSession && typeof dbSession.endSession === "function") {
      await dbSession.endSession();
    }
  }
}

export interface CreateCorrectionRequestInput {
  date: string;
  reason: string;
  workPerformed: string;
  tasks?: string[];
  taskReferenceText?: string;
  activities?: Array<{
    title: string;
    description?: string;
    task?: string;
    status?: "WORKING" | "COMPLETED" | "DELAYED" | "ON_HOLD";
    durationMinutes?: number;
  }>;
  attachment?: ICorrectionAttachment;
}

export const correctionRequestService = {
  /**
   * Employee submits a worklog correction request for a missed past working day.
   */
  async createRequest(
    input: CreateCorrectionRequestInput,
    requester: { id: string; role: UserRole },
    now: Date = new Date()
  ) {
    await connectDB();

    if (requester.role === "SUPER_ADMIN") {
      throw new Error("Super Admin accounts do not submit worklog correction requests.");
    }

    const dateKey = getISTDateKey(input.date);
    const todayKey = getISTTodayDateKey(now);

    if (dateKey >= todayKey) {
      throw new Error(
        `Correction requests can only be submitted for past working dates before ${todayKey} (IST).`
      );
    }

    if (isSundayDateKey(dateKey)) {
      throw new Error("Correction requests cannot be submitted for Sundays.");
    }

    const canonicalDate = parseDateKeyToCanonicalDate(dateKey);
    const bounds = getCanonicalDateBounds(dateKey);

    const user = await User.findById(requester.id)
      .select("name email employeeId role department joiningDate endDate isActive")
      .lean();

    if (!user || !user.isActive) {
      throw new Error("Active employee account not found.");
    }

    if ((user as any).joiningDate) {
      const joinKey = getISTDateKey((user as any).joiningDate);
      if (dateKey < joinKey) {
        throw new Error("Requested date is before your joining date.");
      }
    }

    if ((user as any).endDate) {
      const endKey = getISTDateKey((user as any).endDate);
      if (dateKey > endKey) {
        throw new Error("Requested date is after your employment end date.");
      }
    }

    const holiday = await Holiday.findOne({
      date: { $gte: bounds.start, $lt: bounds.endExclusive },
    }).lean();

    if (holiday) {
      throw new Error(`Cannot request correction for company holiday (${holiday.title}).`);
    }

    const approvedLeave = await LeaveRequest.findOne({
      requestedBy: requester.id,
      status: "APPROVED",
      leaveFrom: { $lt: bounds.endExclusive },
      leaveTo: { $gte: bounds.start },
    }).lean();

    if (approvedLeave) {
      throw new Error("Cannot submit a worklog correction request for an approved leave date.");
    }

    const existingWorkLog = await WorkLog.findOne({
      employee: requester.id,
      $or: [
        { dateKey },
        { date: { $gte: bounds.start, $lt: bounds.endExclusive } },
      ],
    }).lean();

    if (existingWorkLog) {
      throw new Error(`A worklog already exists for ${dateKey} (IST).`);
    }

    const existingPendingOrApproved = await WorkLogCorrectionRequest.findOne({
      employee: requester.id,
      dateKey,
      status: { $in: ["PENDING", "APPROVED"] },
    }).lean();

    if (existingPendingOrApproved) {
      throw new Error(
        `A ${existingPendingOrApproved.status.toLowerCase()} correction request already exists for ${dateKey}.`
      );
    }

    const existingAttendance = await Attendance.findOne({
      employee: requester.id,
      dateKey,
    }).lean();

    const activities: IWorkLogActivity[] = Array.isArray(input.activities)
      ? input.activities
          .filter((a) => a && a.title?.trim())
          .map((a) => ({
            title: a.title.trim(),
            description: a.description?.trim() ?? "",
            task: a.task && a.task.trim() ? a.task.trim() : undefined,
            status: a.status ?? "COMPLETED",
            durationMinutes: a.durationMinutes,
          }))
      : [];

    let created;
    try {
      created = await WorkLogCorrectionRequest.create({
        employee: requester.id,
        employeeName: (user as any).name,
        employeeCode: (user as any).employeeId || undefined,
        employeeRole: (user as any).role,
        department: (user as any).department || undefined,
        date: canonicalDate,
        dateKey,
        reason: input.reason.trim(),
        workPerformed: input.workPerformed.trim(),
        tasks: (input.tasks ?? []).filter(Boolean),
        taskReferenceText: input.taskReferenceText?.trim() || undefined,
        activities,
        attachment: input.attachment?.url || input.attachment?.key ? input.attachment : undefined,
        attendanceStatusAtRequest: existingAttendance?.status ?? "MISSING",
        status: "PENDING",
        submittedAt: now,
      });
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new Error(`A pending correction request already exists for ${dateKey}.`);
      }
      throw err;
    }

    // Notify authorized reviewers (Super Admins always; Admins if requester is EMPLOYEE)
    const reviewerRoles: UserRole[] =
      (user as any).role === "EMPLOYEE" ? ["SUPER_ADMIN", "ADMIN"] : ["SUPER_ADMIN"];
    const reviewers = await User.find({
      isActive: true,
      role: { $in: reviewerRoles },
      _id: { $ne: requester.id },
    })
      .select("_id")
      .lean();

    await Promise.all(
      reviewers.map((rev: any) =>
        notificationService.create({
          recipient: String(rev._id),
          title: "New Worklog Correction Request",
          message: `${(user as any).name} submitted a worklog correction request for ${dateKey} (IST).`,
          type: "WORKLOG_CORRECTION_SUBMITTED",
          dedupeKey: `corr-submitted:${created._id}:${String(rev._id)}`,
        })
      )
    );

    return created.toObject ? created.toObject() : created;
  },

  async findById(id: string) {
    await connectDB();
    return WorkLogCorrectionRequest.findById(id).lean();
  },

  /**
   * Lists correction requests scoped strictly by RBAC:
   * - EMPLOYEE: only their own requests.
   * - ADMIN: EMPLOYEE requests within authorized scope.
   * - SUPER_ADMIN: all requests across organization.
   */
  async listRequests(
    filters: {
      status?: string;
      department?: string;
      search?: string;
      employeeId?: string;
      page?: number;
      limit?: number;
    } = {},
    requester: { id: string; role: UserRole }
  ) {
    await connectDB();

    const query: Record<string, any> = {};

    if (requester.role === "EMPLOYEE") {
      query.employee = requester.id;
    } else if (requester.role === "ADMIN") {
      if (filters.employeeId) {
        if (filters.employeeId === requester.id) {
          query.employee = requester.id;
        } else {
          query.employee = filters.employeeId;
          query.employeeRole = "EMPLOYEE";
        }
      } else {
        query.$or = [
          { employeeRole: "EMPLOYEE" },
          { employee: requester.id },
        ];
      }
    } else {
      // SUPER_ADMIN global access
      if (filters.employeeId) {
        query.employee = filters.employeeId;
      }
    }

    if (filters.status && filters.status !== "ALL") {
      query.status = filters.status;
    }

    if (filters.department && filters.department !== "ALL") {
      query.department = filters.department;
    }

    if (filters.search && filters.search.trim()) {
      const s = filters.search.trim();
      const searchCond = {
        $or: [
          { employeeName: { $regex: s, $options: "i" } },
          { employeeCode: { $regex: s, $options: "i" } },
          { reason: { $regex: s, $options: "i" } },
        ],
      };
      if (query.$or) {
        query.$and = [{ $or: query.$or }, searchCond];
        delete query.$or;
      } else {
        Object.assign(query, searchCond);
      }
    }

    const safePage = Math.max(1, Number(filters.page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(filters.limit) || 20));
    const skip = (safePage - 1) * safeLimit;

    const [items, total] = await Promise.all([
      WorkLogCorrectionRequest.find(query)
        .sort({ submittedAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      WorkLogCorrectionRequest.countDocuments(query),
    ]);

    return {
      items: items.map((item: any) => ({
        ...item,
        _id: String(item._id),
        employee: String(item.employee),
        reviewedBy: item.reviewedBy ? String(item.reviewedBy) : null,
        createdWorkLog: item.createdWorkLog ? String(item.createdWorkLog) : null,
      })),
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  },

  /**
   * Admin / Super Admin reviews a pending correction request.
   * On APPROVED: runs transactionally to create the missing WorkLog, update
   * Attendance to PRESENT (source: CORRECTION_APPROVAL), preserve original
   * auto-leave audit event, append CORRECTION_APPROVED audit log, and mark approved.
   * On REJECTED: retains LEAVE attendance status, appends CORRECTION_REJECTED audit event.
   */
  async reviewRequest(
    requestId: string,
    decision: { status: "APPROVED" | "REJECTED"; reviewRemarks?: string },
    reviewer: { id: string; name: string; role: UserRole },
    now: Date = new Date()
  ) {
    await connectDB();

    const request = await WorkLogCorrectionRequest.findById(requestId).lean();
    if (!request) {
      throw new Error("NOT_FOUND: Correction request not found.");
    }

    const targetEmployeeId = String(request.employee);

    if (
      !canReviewCorrectionOf(
        reviewer.role,
        reviewer.id,
        targetEmployeeId,
        request.employeeRole
      )
    ) {
      throw new Error(
        "FORBIDDEN: You cannot approve or reject this correction request."
      );
    }

    if (request.status !== "PENDING") {
      throw new Error("INVALID_STATE: This correction request has already been processed.");
    }

    const remarks = decision.reviewRemarks?.trim() ?? "";

    if (decision.status === "REJECTED") {
      const updated = await WorkLogCorrectionRequest.findOneAndUpdate(
        { _id: requestId, status: "PENDING" },
        {
          $set: {
            status: "REJECTED",
            reviewedBy: reviewer.id,
            reviewedByName: reviewer.name,
            reviewedAt: now,
            reviewRemarks: remarks || "Rejected by reviewer",
          },
        },
        { new: true }
      ).lean();

      if (!updated) {
        throw new Error("INVALID_STATE: This correction request has already been processed.");
      }

      const existingAttendance = await Attendance.findOne({
        employee: targetEmployeeId,
        dateKey: request.dateKey,
      }).lean();

      const preservedStatus = existingAttendance?.status ?? request.attendanceStatusAtRequest ?? "LEAVE";

      await AttendanceAuditLog.create({
        attendance: existingAttendance?._id ?? null,
        employee: targetEmployeeId,
        employeeName: request.employeeName,
        date: request.date,
        dateKey: request.dateKey,
        actor: reviewer.id,
        actorName: reviewer.name,
        actorRole: reviewer.role,
        action: "CORRECTION_REJECTED",
        source: "CORRECTION_APPROVAL",
        previousStatus: preservedStatus,
        newStatus: preservedStatus,
        reason: remarks || "Worklog correction request rejected; leave status retained.",
        correctionRequest: request._id,
        occurredAt: now,
      });

      await notificationService.create({
        recipient: targetEmployeeId,
        title: `Worklog Correction Rejected (${request.dateKey})`,
        message: `Your worklog correction request for ${request.dateKey} (IST) was rejected by ${reviewer.name}.${remarks ? ` Remarks: ${remarks}` : ""}`,
        type: "WORKLOG_CORRECTION_REJECTED",
        dedupeKey: `corr-rejected:${requestId}`,
      });

      return updated;
    }

    // APPROVED: Execute atomically inside a MongoDB transaction
    const approvedResult = await runInTransaction(async (session) => {
      const bounds = getCanonicalDateBounds(request.dateKey);

      // 1. Re-validate employee and date
      const employeeQuery = User.findById(targetEmployeeId).select("name employeeId department isActive");
      const employee = session
        ? await employeeQuery.session(session).lean()
        : await employeeQuery.lean();

      if (!employee) {
        throw new Error("Target employee record no longer exists.");
      }

      const dupWorkLogQuery = WorkLog.findOne({
        employee: targetEmployeeId,
        $or: [
          { dateKey: request.dateKey },
          { date: { $gte: bounds.start, $lt: bounds.endExclusive } },
        ],
      });
      const dupWorkLog = session
        ? await dupWorkLogQuery.session(session).lean()
        : await dupWorkLogQuery.lean();

      if (dupWorkLog) {
        throw new Error(`A worklog already exists for ${request.dateKey} (IST).`);
      }

      // 2. Create missing WorkLog from approved correction details
      const workLogPayload = {
        employee: targetEmployeeId,
        date: parseDateKeyToCanonicalDate(request.dateKey),
        dateKey: request.dateKey,
        tasks: request.tasks ?? [],
        activities: request.activities ?? [],
        summary: request.workPerformed,
        notes: request.taskReferenceText
          ? `Task/Project Ref: ${request.taskReferenceText}`
          : "",
        source: "CORRECTION_REQUEST" as const,
        correctionRequest: request._id,
        submittedAt: now,
        lastUpdatedAt: now,
      };

      const createdWorkLogArr = session
        ? await WorkLog.create([workLogPayload], { session })
        : [await WorkLog.create(workLogPayload)];
      const createdWorkLog = createdWorkLogArr[0];

      // 3. Look up previous attendance to record exact previousStatus
      const prevAttQuery = Attendance.findOne({
        employee: targetEmployeeId,
        dateKey: request.dateKey,
      });
      const prevAtt = session
        ? await prevAttQuery.session(session).lean()
        : await prevAttQuery.lean();

      const previousStatus = prevAtt?.status ?? request.attendanceStatusAtRequest ?? "LEAVE";

      // 4. Update/Upsert Attendance -> PRESENT
      const updatedAtt = await Attendance.findOneAndUpdate(
        { employee: targetEmployeeId, dateKey: request.dateKey },
        {
          $set: {
            employee: targetEmployeeId,
            employeeName: (employee as any).name,
            employeeCode: (employee as any).employeeId || undefined,
            department: (employee as any).department || undefined,
            date: parseDateKeyToCanonicalDate(request.dateKey),
            dateKey: request.dateKey,
            status: "PRESENT",
            source: "CORRECTION_APPROVAL",
            workLog: createdWorkLog._id,
            correctionRequest: request._id,
            approvedBy: reviewer.id,
            approvedByName: reviewer.name,
            markedAt: now,
            notes: remarks
              ? `Corrected to PRESENT via approval: ${remarks}`
              : "Corrected to PRESENT via approved worklog correction request",
          },
        },
        { upsert: true, new: true, ...(session ? { session } : {}) }
      ).lean();

      // 5. Append immutable audit entry (preserving original AUTO_MARKED_LEAVE log intact!)
      const auditPayload = {
        attendance: updatedAtt?._id ?? null,
        employee: targetEmployeeId,
        employeeName: (employee as any).name,
        date: parseDateKeyToCanonicalDate(request.dateKey),
        dateKey: request.dateKey,
        actor: reviewer.id,
        actorName: reviewer.name,
        actorRole: reviewer.role,
        action: "CORRECTION_APPROVED" as const,
        source: "CORRECTION_APPROVAL",
        previousStatus,
        newStatus: "PRESENT",
        reason: remarks || `Correction request approved (${request.reason})`,
        correctionRequest: request._id,
        workLog: createdWorkLog._id,
        occurredAt: now,
      };

      if (session) {
        await AttendanceAuditLog.create([auditPayload], { session });
      } else {
        await AttendanceAuditLog.create(auditPayload);
      }

      // 6. Mark correction request APPROVED
      const updatedReq = await WorkLogCorrectionRequest.findOneAndUpdate(
        { _id: requestId, status: "PENDING" },
        {
          $set: {
            status: "APPROVED",
            reviewedBy: reviewer.id,
            reviewedByName: reviewer.name,
            reviewedAt: now,
            reviewRemarks: remarks || "Approved",
            createdWorkLog: createdWorkLog._id,
          },
        },
        { new: true, ...(session ? { session } : {}) }
      ).lean();

      if (!updatedReq) {
        throw new Error("INVALID_STATE: Correction request could not be locked for approval.");
      }

      return updatedReq;
    });

    await notificationService.create({
      recipient: targetEmployeeId,
      title: `Worklog Correction Approved (${request.dateKey})`,
      message: `Your worklog correction request for ${request.dateKey} (IST) was approved by ${reviewer.name}. Your attendance has been updated to PRESENT.`,
      type: "WORKLOG_CORRECTION_APPROVED",
      dedupeKey: `corr-approved:${requestId}`,
    });

    return approvedResult;
  },

  /**
   * Allows the owner employee to cancel a still-PENDING correction request.
   */
  async cancelRequest(requestId: string, requesterId: string) {
    await connectDB();

    const existing = await WorkLogCorrectionRequest.findById(requestId).lean();
    if (!existing) {
      throw new Error("NOT_FOUND: Correction request not found.");
    }
    if (String(existing.employee) !== requesterId) {
      throw new Error("FORBIDDEN: You can only cancel your own correction requests.");
    }
    if (existing.status !== "PENDING") {
      throw new Error("INVALID_STATE: Only pending requests can be cancelled.");
    }

    return WorkLogCorrectionRequest.findByIdAndUpdate(
      requestId,
      { $set: { status: "CANCELLED" } },
      { new: true }
    ).lean();
  },
};
