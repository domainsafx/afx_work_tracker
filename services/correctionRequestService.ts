import { prisma } from "@/lib/prisma";
import {
  isUniqueConstraintError,
  isValidUuid,
  serializeCorrectionRequest,
} from "@/lib/prisma-helpers";
import { notificationService } from "@/services/notificationService";
import type { UserRole } from "@/types";
import type { WorkLogStatus } from "@/generated/prisma/enums";
import { canReviewCorrectionOf } from "@/utils/permissions";
import {
  getISTDateKey,
  getISTTodayDateKey,
  parseDateKeyToCanonicalDate,
  getCanonicalDateBounds,
  isSundayDateKey,
} from "@/lib/timezone";

export interface ICorrectionAttachmentInput {
  key?: string;
  url?: string;
  filename?: string;
  contentType?: string;
  size?: number;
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
  attachment?: ICorrectionAttachmentInput;
}

const correctionInclude = {
  tasks: { select: { taskId: true } },
  activities: { orderBy: { sortOrder: "asc" as const } },
};

export const correctionRequestService = {
  /**
   * Employee submits a worklog correction request for a missed past working day.
   */
  async createRequest(
    input: CreateCorrectionRequestInput,
    requester: { id: string; role: UserRole },
    now: Date = new Date()
  ) {
    if (requester.role === "SUPER_ADMIN") {
      throw new Error(
        "Super Admin accounts do not submit worklog correction requests."
      );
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

    const user = isValidUuid(requester.id)
      ? await prisma.user.findUnique({
          where: { id: requester.id },
          select: {
            id: true,
            name: true,
            email: true,
            employeeId: true,
            role: true,
            department: true,
            joiningDate: true,
            endDate: true,
            isActive: true,
          },
        })
      : null;

    if (!user || !user.isActive) {
      throw new Error("Active employee account not found.");
    }

    if (user.joiningDate && dateKey < getISTDateKey(user.joiningDate)) {
      throw new Error("Requested date is before your employment joining date.");
    }

    if (user.endDate && dateKey > getISTDateKey(user.endDate)) {
      throw new Error("Requested date is after your employment end date.");
    }

    const holiday = await prisma.holiday.findFirst({
      where: { date: { gte: bounds.start, lt: bounds.endExclusive } },
      select: { id: true, title: true },
    });

    if (holiday) {
      throw new Error(
        `Correction requests are not needed for company holidays (${holiday.title}).`
      );
    }

    const approvedLeave = await prisma.leaveRequest.findFirst({
      where: {
        requestedById: requester.id,
        status: "APPROVED",
        leaveFrom: { lt: bounds.endExclusive },
        leaveTo: { gte: bounds.start },
      },
      select: { id: true },
    });

    if (approvedLeave) {
      throw new Error(
        "You already have an approved leave request for this date."
      );
    }

    const existingWorkLog = await prisma.workLog.findFirst({
      where: {
        employeeId: requester.id,
        OR: [
          { dateKey },
          { date: { gte: bounds.start, lt: bounds.endExclusive } },
        ],
      },
      select: { id: true },
    });

    if (existingWorkLog) {
      throw new Error(
        `A worklog already exists for ${dateKey} (IST). Duplicate worklogs are not allowed.`
      );
    }

    const existingPendingOrApproved =
      await prisma.workLogCorrectionRequest.findFirst({
        where: {
          employeeId: requester.id,
          dateKey,
          status: { in: ["PENDING", "APPROVED"] },
        },
        select: { id: true, status: true },
      });

    if (existingPendingOrApproved) {
      throw new Error(
        `A ${existingPendingOrApproved.status.toLowerCase()} correction request already exists for ${dateKey}.`
      );
    }

    const existingAttendance = await prisma.attendance.findUnique({
      where: { employeeId_dateKey: { employeeId: requester.id, dateKey } },
      select: { status: true },
    });

    const activities = Array.isArray(input.activities)
      ? input.activities
          .filter((a) => a && a.title?.trim())
          .map((a) => ({
            title: a.title.trim(),
            description: a.description?.trim() ?? "",
            taskId: a.task && isValidUuid(a.task.trim()) ? a.task.trim() : null,
            status: (a.status ?? "COMPLETED") as WorkLogStatus,
            durationMinutes: a.durationMinutes ?? null,
          }))
      : [];

    const taskIds = Array.from(
      new Set((input.tasks ?? []).filter((t) => Boolean(t) && isValidUuid(t)))
    );

    const hasAttachment = Boolean(
      input.attachment?.url || input.attachment?.key
    );

    let created;
    try {
      created = await prisma.workLogCorrectionRequest.create({
        data: {
          employeeId: requester.id,
          employeeName: user.name,
          employeeCode: user.employeeId || null,
          employeeRole: user.role,
          department: user.department || null,
          date: canonicalDate,
          dateKey,
          reason: input.reason.trim(),
          workPerformed: input.workPerformed.trim(),
          taskReferenceText: input.taskReferenceText?.trim() || null,
          attachmentKey: hasAttachment ? input.attachment?.key?.trim() || null : null,
          attachmentUrl: hasAttachment ? input.attachment?.url?.trim() || null : null,
          attachmentFilename: hasAttachment
            ? input.attachment?.filename?.trim() || null
            : null,
          attachmentContentType: hasAttachment
            ? input.attachment?.contentType?.trim() || null
            : null,
          attachmentSize: hasAttachment ? input.attachment?.size ?? null : null,
          attendanceStatusAtRequest: existingAttendance?.status ?? "MISSING",
          status: "PENDING",
          submittedAt: now,
          ...(taskIds.length > 0
            ? {
                tasks: {
                  createMany: {
                    data: taskIds.map((taskId) => ({ taskId })),
                    skipDuplicates: true,
                  },
                },
              }
            : {}),
          ...(activities.length > 0
            ? {
                activities: {
                  create: activities.map((act, idx) => ({
                    ...act,
                    sortOrder: idx,
                  })),
                },
              }
            : {}),
        },
        include: correctionInclude,
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new Error(
          `A pending correction request already exists for ${dateKey}.`
        );
      }
      throw err;
    }

    const reviewerRoles: UserRole[] =
      user.role === "EMPLOYEE" ? ["SUPER_ADMIN", "ADMIN"] : ["SUPER_ADMIN"];

    const reviewers = await prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: reviewerRoles },
        id: { not: requester.id },
      },
      select: { id: true },
    });

    await Promise.all(
      reviewers.map((rev) =>
        notificationService.create({
          recipient: rev.id,
          title: "New Worklog Correction Request",
          message: `${user.name} submitted a worklog correction request for ${dateKey} (IST).`,
          type: "WORKLOG_CORRECTION_SUBMITTED",
          dedupeKey: `corr-submitted:${created.id}:${rev.id}`,
        })
      )
    );

    return serializeCorrectionRequest(created);
  },

  async findById(id: string) {
    if (!isValidUuid(id)) return null;
    const row = await prisma.workLogCorrectionRequest.findUnique({
      where: { id },
      include: correctionInclude,
    });
    return serializeCorrectionRequest(row);
  },

  /**
   * Lists correction requests scoped strictly by RBAC.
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
    const where: any = {};

    if (requester.role === "EMPLOYEE") {
      where.employeeId = requester.id;
    } else if (requester.role === "ADMIN") {
      if (filters.employeeId) {
        if (filters.employeeId === requester.id) {
          where.employeeId = requester.id;
        } else {
          where.employeeId = filters.employeeId;
          where.employeeRole = "EMPLOYEE";
        }
      } else {
        where.OR = [
          { employeeRole: "EMPLOYEE" },
          { employeeId: requester.id },
        ];
      }
    } else if (filters.employeeId) {
      where.employeeId = filters.employeeId;
    }

    if (filters.status && filters.status !== "ALL") {
      where.status = filters.status;
    }

    if (filters.department && filters.department !== "ALL") {
      where.department = filters.department;
    }

    if (filters.search && filters.search.trim()) {
      const s = filters.search.trim();
      const searchCond = {
        OR: [
          { employeeName: { contains: s, mode: "insensitive" } },
          { employeeCode: { contains: s, mode: "insensitive" } },
          { reason: { contains: s, mode: "insensitive" } },
        ],
      };

      if (where.OR) {
        where.AND = [{ OR: where.OR }, searchCond];
        delete where.OR;
      } else {
        Object.assign(where, searchCond);
      }
    }

    const safePage = Math.max(1, Number(filters.page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(filters.limit) || 20));
    const skip = (safePage - 1) * safeLimit;

    const [items, total] = await Promise.all([
      prisma.workLogCorrectionRequest.findMany({
        where,
        include: correctionInclude,
        orderBy: { submittedAt: "desc" },
        skip,
        take: safeLimit,
      }),
      prisma.workLogCorrectionRequest.count({ where }),
    ]);

    return {
      items: items.map((item) => serializeCorrectionRequest(item)!),
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  },

  /**
   * Admin / Super Admin reviews a pending correction request inside an ACID PostgreSQL transaction.
   */
  async reviewRequest(
    requestId: string,
    decision: { status: "APPROVED" | "REJECTED"; reviewRemarks?: string },
    reviewer: { id: string; name: string; role: UserRole },
    now: Date = new Date()
  ) {
    if (!isValidUuid(requestId)) {
      throw new Error("NOT_FOUND: Correction request not found.");
    }

    const request = await prisma.workLogCorrectionRequest.findUnique({
      where: { id: requestId },
      include: correctionInclude,
    });

    if (!request) {
      throw new Error("NOT_FOUND: Correction request not found.");
    }

    const targetEmployeeId = request.employeeId;

    if (
      !canReviewCorrectionOf(
        reviewer.role,
        reviewer.id,
        targetEmployeeId,
        request.employeeRole as UserRole
      )
    ) {
      throw new Error(
        "FORBIDDEN: You cannot approve or reject this correction request."
      );
    }

    if (request.status !== "PENDING") {
      throw new Error(
        "INVALID_STATE: This correction request has already been processed."
      );
    }

    const remarks = decision.reviewRemarks?.trim() ?? "";

    if (decision.status === "REJECTED") {
      const updated = await prisma.$transaction(async (tx) => {
        const lockCount = await tx.workLogCorrectionRequest.updateMany({
          where: { id: requestId, status: "PENDING" },
          data: {
            status: "REJECTED",
            reviewedById: reviewer.id,
            reviewedByName: reviewer.name,
            reviewedAt: now,
            reviewRemarks: remarks || "Rejected by reviewer",
          },
        });

        if (lockCount.count === 0) {
          throw new Error(
            "INVALID_STATE: This correction request has already been processed."
          );
        }

        const existingAttendance = await tx.attendance.findUnique({
          where: {
            employeeId_dateKey: {
              employeeId: targetEmployeeId,
              dateKey: request.dateKey,
            },
          },
          select: { id: true, status: true },
        });

        const preservedStatus =
          existingAttendance?.status ??
          request.attendanceStatusAtRequest ??
          "LEAVE";

        await tx.attendanceAuditLog.create({
          data: {
            attendanceId: existingAttendance?.id ?? null,
            employeeId: targetEmployeeId,
            employeeName: request.employeeName,
            date: request.date,
            dateKey: request.dateKey,
            actorId: reviewer.id,
            actorName: reviewer.name,
            actorRole: reviewer.role,
            action: "CORRECTION_REJECTED",
            source: "CORRECTION_APPROVAL",
            previousStatus: preservedStatus,
            newStatus: preservedStatus,
            reason:
              remarks ||
              "Worklog correction request rejected; leave status retained.",
            correctionRequestId: request.id,
            occurredAt: now,
          },
        });

        return tx.workLogCorrectionRequest.findUnique({
          where: { id: requestId },
          include: correctionInclude,
        });
      });

      await notificationService.create({
        recipient: targetEmployeeId,
        title: `Worklog Correction Rejected (${request.dateKey})`,
        message: `Your worklog correction request for ${request.dateKey} (IST) was rejected by ${reviewer.name}.${
          remarks ? ` Remarks: ${remarks}` : ""
        }`,
        type: "WORKLOG_CORRECTION_REJECTED",
        dedupeKey: `corr-rejected:${requestId}`,
      });

      return serializeCorrectionRequest(updated);
    }

    // APPROVED: Execute atomically inside a PostgreSQL ACID transaction
    const approvedResult = await prisma.$transaction(async (tx) => {
      const bounds = getCanonicalDateBounds(request.dateKey);

      const lockCount = await tx.workLogCorrectionRequest.updateMany({
        where: { id: requestId, status: "PENDING" },
        data: {
          status: "APPROVED",
          reviewedById: reviewer.id,
          reviewedByName: reviewer.name,
          reviewedAt: now,
          reviewRemarks: remarks || "Approved",
        },
      });

      if (lockCount.count === 0) {
        throw new Error(
          "INVALID_STATE: Correction request could not be locked for approval."
        );
      }

      const employee = await tx.user.findUnique({
        where: { id: targetEmployeeId },
        select: {
          id: true,
          name: true,
          employeeId: true,
          department: true,
          isActive: true,
        },
      });

      if (!employee) {
        throw new Error("Target employee record no longer exists.");
      }

      const dupWorkLog = await tx.workLog.findFirst({
        where: {
          employeeId: targetEmployeeId,
          OR: [
            { dateKey: request.dateKey },
            { date: { gte: bounds.start, lt: bounds.endExclusive } },
          ],
        },
        select: { id: true },
      });

      if (dupWorkLog) {
        throw new Error(
          `A worklog already exists for ${request.dateKey} (IST).`
        );
      }

      const canonicalDate = parseDateKeyToCanonicalDate(request.dateKey);
      const taskIds = request.tasks.map((t) => t.taskId);

      const createdWorkLog = await tx.workLog.create({
        data: {
          employeeId: targetEmployeeId,
          date: canonicalDate,
          dateKey: request.dateKey,
          summary: request.workPerformed,
          notes: request.taskReferenceText
            ? `Task/Project Ref: ${request.taskReferenceText}`
            : "",
          source: "CORRECTION_REQUEST",
          correctionRequestId: request.id,
          submittedAt: now,
          lastUpdatedAt: now,
          ...(taskIds.length > 0
            ? {
                tasks: {
                  createMany: {
                    data: taskIds.map((taskId) => ({ taskId })),
                    skipDuplicates: true,
                  },
                },
              }
            : {}),
          ...(request.activities.length > 0
            ? {
                activities: {
                  create: request.activities.map((act, idx) => ({
                    title: act.title,
                    description: act.description,
                    taskId: act.taskId ?? null,
                    status: act.status,
                    durationMinutes: act.durationMinutes ?? null,
                    sortOrder: idx,
                  })),
                },
              }
            : {}),
        },
      });

      const prevAtt = await tx.attendance.findUnique({
        where: {
          employeeId_dateKey: {
            employeeId: targetEmployeeId,
            dateKey: request.dateKey,
          },
        },
        select: { status: true },
      });

      const previousStatus =
        prevAtt?.status ?? request.attendanceStatusAtRequest ?? "LEAVE";

      const updatedAtt = await tx.attendance.upsert({
        where: {
          employeeId_dateKey: {
            employeeId: targetEmployeeId,
            dateKey: request.dateKey,
          },
        },
        update: {
          employeeName: employee.name,
          employeeCode: employee.employeeId || null,
          department: employee.department || null,
          date: canonicalDate,
          status: "PRESENT",
          source: "CORRECTION_APPROVAL",
          workLogId: createdWorkLog.id,
          correctionRequestId: request.id,
          approvedById: reviewer.id,
          approvedByName: reviewer.name,
          markedAt: now,
          notes: remarks
            ? `Corrected to PRESENT via approval: ${remarks}`
            : "Corrected to PRESENT via approved worklog correction request",
        },
        create: {
          employeeId: targetEmployeeId,
          employeeName: employee.name,
          employeeCode: employee.employeeId || null,
          department: employee.department || null,
          date: canonicalDate,
          dateKey: request.dateKey,
          status: "PRESENT",
          source: "CORRECTION_APPROVAL",
          workLogId: createdWorkLog.id,
          correctionRequestId: request.id,
          approvedById: reviewer.id,
          approvedByName: reviewer.name,
          markedAt: now,
          notes: remarks
            ? `Corrected to PRESENT via approval: ${remarks}`
            : "Corrected to PRESENT via approved worklog correction request",
        },
      });

      await tx.attendanceAuditLog.create({
        data: {
          attendanceId: updatedAtt.id,
          employeeId: targetEmployeeId,
          employeeName: employee.name,
          date: canonicalDate,
          dateKey: request.dateKey,
          actorId: reviewer.id,
          actorName: reviewer.name,
          actorRole: reviewer.role,
          action: "CORRECTION_APPROVED",
          source: "CORRECTION_APPROVAL",
          previousStatus,
          newStatus: "PRESENT",
          reason: remarks || `Correction request approved (${request.reason})`,
          correctionRequestId: request.id,
          workLogId: createdWorkLog.id,
          occurredAt: now,
        },
      });

      return tx.workLogCorrectionRequest.update({
        where: { id: requestId },
        data: { createdWorkLogId: createdWorkLog.id },
        include: correctionInclude,
      });
    });

    await notificationService.create({
      recipient: targetEmployeeId,
      title: `Worklog Correction Approved (${request.dateKey})`,
      message: `Your worklog correction request for ${request.dateKey} (IST) was approved by ${reviewer.name}. Your attendance has been updated to PRESENT.`,
      type: "WORKLOG_CORRECTION_APPROVED",
      dedupeKey: `corr-approved:${requestId}`,
    });

    return serializeCorrectionRequest(approvedResult);
  },

  /**
   * Allows the owner employee to cancel a still-PENDING correction request.
   */
  async cancelRequest(requestId: string, requesterId: string) {
    if (!isValidUuid(requestId)) {
      throw new Error("NOT_FOUND: Correction request not found.");
    }

    const existing = await prisma.workLogCorrectionRequest.findUnique({
      where: { id: requestId },
      select: { id: true, employeeId: true, status: true },
    });

    if (!existing) {
      throw new Error("NOT_FOUND: Correction request not found.");
    }
    if (existing.employeeId !== requesterId) {
      throw new Error(
        "FORBIDDEN: You can only cancel your own correction requests."
      );
    }
    if (existing.status !== "PENDING") {
      throw new Error("INVALID_STATE: Only pending requests can be cancelled.");
    }

    const cancelled = await prisma.$transaction(async (tx) => {
      const result = await tx.workLogCorrectionRequest.updateMany({
        where: {
          id: requestId,
          employeeId: requesterId,
          status: "PENDING",
        },
        data: { status: "CANCELLED" },
      });

      if (result.count !== 1) {
        const current = await tx.workLogCorrectionRequest.findUnique({
          where: { id: requestId },
          select: { id: true, employeeId: true },
        });

        if (!current) {
          throw new Error("NOT_FOUND: Correction request not found.");
        }
        if (current.employeeId !== requesterId) {
          throw new Error(
            "FORBIDDEN: You can only cancel your own correction requests."
          );
        }
        throw new Error("INVALID_STATE: Only pending requests can be cancelled.");
      }

      const updated = await tx.workLogCorrectionRequest.findUnique({
        where: { id: requestId },
        include: correctionInclude,
      });

      if (!updated) {
        throw new Error("NOT_FOUND: Correction request not found.");
      }

      return updated;
    });

    return serializeCorrectionRequest(cancelled);
  },
};
