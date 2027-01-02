import type { Prisma } from "@/generated/prisma/client";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Checks whether a value is a syntactically valid PostgreSQL UUID string.
 * Prevents invalid ID params from triggering PostgreSQL 22P02 / Prisma P2023 errors.
 */
export function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

/**
 * Checks if a thrown error corresponds to a PostgreSQL/Prisma unique constraint violation (P2002).
 */
export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { code?: unknown; cause?: { code?: unknown } };
  return (
    anyErr.code === "P2002" ||
    anyErr.code === "23505" ||
    anyErr.cause?.code === "23505"
  );
}

/**
 * Strips passwordHash and attaches Mongoose-compatible `_id` alias for User DTOs.
 */
export function serializeUser<
  T extends { id: string; passwordHash?: unknown }
>(user: T | null): (Omit<T, "passwordHash"> & { _id: string }) | null {
  if (!user) return null;
  const { passwordHash: _omitted, ...rest } = user as T & {
    passwordHash?: unknown;
  };
  void _omitted;
  return {
    ...rest,
    _id: user.id,
  };
}

/**
 * Attaches `_id` compatibility alias onto any Prisma entity with an `id`.
 */
export function withMongoId<T extends { id: string }>(
  row: T
): T & { _id: string } {
  return {
    ...row,
    _id: row.id,
  };
}

/**
 * Serializes a Prisma Task (and optional child relations) to the exact API DTO contract.
 */
export function serializeTask(task: any) {
  if (!task) return null;

  const assignedTo =
    task.assignedTo && typeof task.assignedTo === "object"
      ? withMongoId(task.assignedTo)
      : task.assignedToId;

  const createdBy =
    task.createdBy && typeof task.createdBy === "object"
      ? withMongoId(task.createdBy)
      : task.createdById;

  const delaySubmission = task.delaySubmission
    ? {
        reason: task.delaySubmission.reason,
        expectedCompletionDate: task.delaySubmission.expectedCompletionDate,
        submittedAt: task.delaySubmission.submittedAt,
        status: task.delaySubmission.status,
        reviewedBy: task.delaySubmission.reviewedById ?? undefined,
        reviewedAt: task.delaySubmission.reviewedAt ?? undefined,
      }
    : undefined;

  const pendingUpdate = task.pendingUpdate
    ? {
        status: task.pendingUpdate.status ?? undefined,
        progressPercent: task.pendingUpdate.progressPercent ?? undefined,
        workDone: task.pendingUpdate.workDone ?? undefined,
        comment: task.pendingUpdate.comment ?? undefined,
        issueDescription: task.pendingUpdate.issueDescription ?? undefined,
        timeSpentMinutes: task.pendingUpdate.timeSpentMinutes ?? undefined,
        estimatedCompletionDate:
          task.pendingUpdate.estimatedCompletionDate ?? undefined,
        submittedBy: task.pendingUpdate.submittedById,
        submittedByName: task.pendingUpdate.submittedByName,
        submittedAt: task.pendingUpdate.submittedAt,
        reviewStatus: task.pendingUpdate.reviewStatus,
        reviewedBy: task.pendingUpdate.reviewedById ?? undefined,
        reviewedByName: task.pendingUpdate.reviewedByName ?? undefined,
        reviewedAt: task.pendingUpdate.reviewedAt ?? undefined,
      }
    : undefined;

  const timeline = Array.isArray(task.timeline)
    ? task.timeline.map((entry: any) => ({
        timestamp: entry.timestamp,
        author: entry.authorId ?? null,
        authorName: entry.authorName,
        action: entry.action,
        note: entry.note ?? undefined,
      }))
    : [];

  return {
    _id: task.id,
    id: task.id,
    title: task.title,
    description: task.description,
    priority: task.priority,
    department: task.department,
    assignedTo,
    createdBy,
    startDate: task.startDate,
    deadline: task.deadline,
    estimatedHours: task.estimatedHours ?? undefined,
    status: task.status,
    stage: task.stage,
    completionPercent: task.completionPercent,
    remarks: task.remarks ?? undefined,
    currentIssue: task.currentIssue ?? undefined,
    stageLink: task.stageLink ?? undefined,
    stageLinks: task.stageLinks ?? [],
    stageNote: task.stageNote ?? undefined,
    timeSpentMinutes: task.timeSpentMinutes ?? 0,
    estimatedCompletionDate: task.estimatedCompletionDate ?? undefined,
    lastUpdatedBy: task.lastUpdatedById ?? undefined,
    lastUpdatedAt: task.lastUpdatedAt ?? undefined,
    delaySubmission,
    pendingUpdate,
    timeline,
    shootLogId: task.shootLogId ?? undefined,
    shootAssignmentId: task.shootAssignmentId ?? undefined,
    shootLog: task.shootLog
      ? {
          id: task.shootLog.id,
          shootTitle: task.shootLog.shootTitle,
          startAt: task.shootLog.startAt,
          endAt: task.shootLog.endAt,
          shootDateKey: task.shootLog.shootDateKey,
          location: task.shootLog.location ?? undefined,
          cancelledAt: task.shootLog.cancelledAt ?? undefined,
        }
      : undefined,
    shootAssignment: task.shootAssignment
      ? {
          id: task.shootAssignment.id,
          roleNote: task.shootAssignment.roleNote ?? undefined,
          dopCategory: task.shootAssignment.dopCategory
            ? {
                id: task.shootAssignment.dopCategory.id,
                name: task.shootAssignment.dopCategory.name,
                code: task.shootAssignment.dopCategory.code,
              }
            : undefined,
        }
      : undefined,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

/**
 * Serializes a Prisma WorkLog (with employee, normalized activities & task IDs).
 */
export function serializeWorkLog(log: any) {
  if (!log) return null;

  const employee =
    log.employee && typeof log.employee === "object"
      ? withMongoId(log.employee)
      : log.employeeId;

  const tasks = Array.isArray(log.tasks)
    ? log.tasks.map((t: any) => t.taskId ?? String(t))
    : [];

  const activities = Array.isArray(log.activities)
    ? [...log.activities]
        .sort((a: any, b: any) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        .map((a: any) => ({
          title: a.title,
          description: a.description ?? "",
          task: a.taskId ?? undefined,
          status: a.status ?? "COMPLETED",
          durationMinutes: a.durationMinutes ?? undefined,
        }))
    : [];

  return {
    _id: log.id,
    id: log.id,
    employee,
    date: log.date,
    dateKey: log.dateKey ?? undefined,
    tasks,
    activities,
    summary: log.summary,
    progress: log.progress ?? 0,
    status: log.status ?? "WORKING",
    blockers: log.blockers ?? undefined,
    notes: log.notes ?? undefined,
    expectedCompletionDate: log.expectedCompletionDate ?? undefined,
    source: log.source ?? "MANUAL",
    correctionRequest: log.correctionRequestId ?? null,
    submittedAt: log.submittedAt,
    lastUpdatedAt: log.lastUpdatedAt,
    createdAt: log.createdAt,
    updatedAt: log.updatedAt,
  };
}

/**
 * Serializes a Prisma WorkLogCorrectionRequest to the exact API DTO shape.
 */
export function serializeCorrectionRequest(req: any) {
  if (!req) return null;

  const tasks = Array.isArray(req.tasks)
    ? req.tasks.map((t: any) => t.taskId ?? String(t))
    : [];

  const activities = Array.isArray(req.activities)
    ? [...req.activities]
        .sort((a: any, b: any) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        .map((a: any) => ({
          title: a.title,
          description: a.description ?? "",
          task: a.taskId ?? undefined,
          status: a.status ?? "COMPLETED",
          durationMinutes: a.durationMinutes ?? undefined,
        }))
    : [];

  const hasAttachment = Boolean(req.attachmentKey || req.attachmentUrl);
  const attachment = hasAttachment
    ? {
        key: req.attachmentKey ?? undefined,
        url: req.attachmentUrl ?? undefined,
        filename: req.attachmentFilename ?? undefined,
        contentType: req.attachmentContentType ?? undefined,
        size: req.attachmentSize ?? undefined,
      }
    : undefined;

  return {
    _id: req.id,
    id: req.id,
    employee: req.employeeId,
    employeeName: req.employeeName,
    employeeCode: req.employeeCode ?? undefined,
    employeeRole: req.employeeRole,
    department: req.department ?? undefined,
    date: req.date,
    dateKey: req.dateKey,
    reason: req.reason,
    workPerformed: req.workPerformed,
    tasks,
    taskReferenceText: req.taskReferenceText ?? undefined,
    activities,
    attachment,
    attendanceStatusAtRequest: req.attendanceStatusAtRequest,
    status: req.status,
    submittedAt: req.submittedAt,
    reviewedBy: req.reviewedById ?? null,
    reviewedByName: req.reviewedByName ?? undefined,
    reviewedAt: req.reviewedAt ?? null,
    reviewRemarks: req.reviewRemarks ?? undefined,
    createdWorkLog: req.createdWorkLogId ?? null,
    createdAt: req.createdAt,
    updatedAt: req.updatedAt,
  };
}

export type TxClient = Prisma.TransactionClient;
