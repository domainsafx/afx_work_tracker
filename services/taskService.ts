import { prisma } from "@/lib/prisma";
import { isValidUuid, serializeTask, serializeUser } from "@/lib/prisma-helpers";
import type { TaskPriority, TaskStatus } from "@/types";
import { TaskStage } from "@/generated/prisma/enums";
import { reconciliationService } from "./reconciliationService";

export interface TaskQueryOptions {
  search?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  department?: string;
  assignedTo?: string;
  page?: number;
  limit?: number;
  /** When true, only tasks whose active window (startDate..deadline) covers today. */
  today?: boolean;
}

const taskFullInclude = {
  assignedTo: {
    select: { id: true, name: true, email: true, department: true },
  },
  createdBy: {
    select: { id: true, name: true, email: true },
  },
  shootLog: {
    select: {
      id: true,
      shootTitle: true,
      startAt: true,
      endAt: true,
      shootDateKey: true,
      location: true,
      cancelledAt: true,
    },
  },
  shootAssignment: {
    select: {
      id: true,
      roleNote: true,
      dopCategory: {
        select: { id: true, name: true, code: true },
      },
    },
  },
  delaySubmission: true,
  pendingUpdate: true,
  timeline: {
    orderBy: { timestamp: "asc" as const },
  },
};

export const taskService = {
  /**
   * Reconciles overdue tasks via the reconciliation service.
   */
  async markOverdueTasks() {
    return reconciliationService.reconcileOverdueTasks();
  },

  async list(options: TaskQueryOptions = {}) {
    const {
      search,
      status,
      priority,
      department,
      assignedTo,
      page = 1,
      limit = 20,
      today,
    } = options;

    const where: any = {};
    if (status) where.status = status;
    if (priority) where.priority = priority;
    if (department) where.department = department;
    if (assignedTo) {
      if (!isValidUuid(assignedTo)) {
        return { items: [], total: 0, page, limit };
      }
      where.assignedToId = assignedTo;
    }
    if (search && search.trim()) {
      const s = search.trim();
      where.OR = [
        { title: { contains: s, mode: "insensitive" } },
        { description: { contains: s, mode: "insensitive" } },
      ];
    }
    if (today) {
      const now = new Date();
      const startOfDay = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
      );
      const endOfDay = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999)
      );
      where.startDate = { lte: endOfDay };
      where.deadline = { gte: startOfDay };
    }

    const safePage = Math.max(1, page);
    const safeLimit = Math.max(1, limit);
    const skip = (safePage - 1) * safeLimit;

    const [items, total] = await Promise.all([
      prisma.task.findMany({
        where,
        include: taskFullInclude,
        orderBy: { createdAt: "desc" },
        skip,
        take: safeLimit,
      }),
      prisma.task.count({ where }),
    ]);

    return {
      items: items.map((t) => serializeTask(t)!),
      total,
      page: safePage,
      limit: safeLimit,
    };
  },

  async findById(id: string) {
    if (!isValidUuid(id)) return null;
    const task = await prisma.task.findUnique({
      where: { id },
      include: taskFullInclude,
    });
    return serializeTask(task);
  },

  async create(input: {
    title: string;
    description: string;
    priority: TaskPriority;
    department: string;
    assignedTo: string;
    createdBy: string;
    createdByName: string;
    startDate: string;
    deadline: string;
    estimatedHours?: number;
  }) {
    const [sy, sm, sd] = input.startDate.split("-").map(Number);
    const startDate = new Date(Date.UTC(sy, sm - 1, sd, 0, 0, 0, 0));

    const [year, month, day] = input.deadline.split("-").map(Number);
    const deadline = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));

    const task = await prisma.task.create({
      data: {
        title: input.title.trim(),
        description: input.description,
        priority: input.priority,
        department: input.department,
        assignedToId: input.assignedTo,
        createdById: input.createdBy,
        startDate,
        deadline,
        estimatedHours: input.estimatedHours ?? null,
        status: "PENDING",
        stage: "CHECKLIST",
        completionPercent: 0,
        timeline: {
          create: {
            timestamp: new Date(),
            authorId: input.createdBy,
            authorName: input.createdByName,
            action: "Task assigned",
          },
        },
      },
      include: taskFullInclude,
    });

    return serializeTask(task)!;
  },

  async updateStage(
    taskId: string,
    stage: string,
    actor: { id: string; name: string },
    extra: { link?: string; links?: string[]; note?: string } = {}
  ) {
    if (!isValidUuid(taskId)) return null;

    const validStage = Object.values(TaskStage).find(
      (supportedStage) => supportedStage === stage
    );
    if (!validStage) return null;

    const STAGE_LABEL: Record<string, string> = {
      CHECKLIST: "Checklist",
      WIP: "WIP",
      WAITING_FOR_APPROVAL: "Waiting for Approval",
      CHANGES_TO_BE_MADE: "Changes to be Made",
      SENT_TO_CLIENT: "Sent to Client",
      FINALIZED: "Finalized",
      CLOSED: "Closed",
    };

    const data: Record<string, unknown> = {
      stage: validStage,
      lastUpdatedById: actor.id,
      lastUpdatedAt: new Date(),
    };

    let resolvedLinks: string[] = [];
    if (Array.isArray(extra.links)) {
      resolvedLinks = extra.links.map((l: string) => l.trim()).filter(Boolean);
      data.stageLinks = resolvedLinks;
      data.stageLink = resolvedLinks[0] || "";
    } else if (typeof extra.link === "string") {
      if (extra.link.trim()) {
        resolvedLinks = [extra.link.trim()];
        data.stageLink = extra.link.trim();
        data.stageLinks = [extra.link.trim()];
      } else {
        data.stageLink = null;
        data.stageLinks = [];
      }
    }

    if (typeof extra.note === "string") {
      data.stageNote = extra.note.trim() ? extra.note.trim() : null;
    }

    const actionParts = [`Stage moved to ${STAGE_LABEL[stage] ?? stage}`];
    if (resolvedLinks.length > 0) {
      actionParts.push(
        `Content links (${resolvedLinks.length}): ${resolvedLinks.join(", ")}`
      );
    } else if (extra.link?.trim()) {
      actionParts.push(`Link added: ${extra.link.trim()}`);
    }
    if (extra.note?.trim()) actionParts.push(`Note: ${extra.note.trim()}`);

    try {
      const updated = await prisma.task.update({
        where: { id: taskId },
        data: {
          ...data,
          timeline: {
            create: {
              timestamp: new Date(),
              authorId: actor.id,
              authorName: actor.name,
              action: actionParts.join("; "),
            },
          },
        },
        include: taskFullInclude,
      });
      return serializeTask(updated);
    } catch {
      return null;
    }
  },

  async submitProgressUpdate(
    taskId: string,
    input: {
      status?: TaskStatus;
      progressPercent?: number;
      workDone?: string;
      comment?: string;
      issueDescription?: string;
      timeSpentMinutes?: number;
      estimatedCompletionDate?: string;
    },
    actor: { id: string; name: string }
  ) {
    if (!isValidUuid(taskId)) return null;

    const existing = await prisma.task.findUnique({
      where: { id: taskId },
      include: { pendingUpdate: true },
    });
    if (!existing) return null;

    if (existing.pendingUpdate?.reviewStatus === "PENDING") {
      throw new Error("This task already has an update awaiting approval");
    }

    if (input.status === "COMPLETED") {
      const updated = await this.recordProgressUpdate(taskId, input, actor);
      return updated ? { ...updated, autoApplied: true } : updated;
    }

    const summary: string[] = [];
    if (input.status) summary.push(`status → ${input.status}`);
    if (typeof input.progressPercent === "number") {
      summary.push(`progress → ${input.progressPercent}%`);
    }

    const now = new Date();
    const eta = input.estimatedCompletionDate
      ? new Date(input.estimatedCompletionDate)
      : null;

    const updated = await prisma.$transaction(async (tx) => {
      await tx.taskPendingUpdate.upsert({
        where: { taskId },
        update: {
          status: input.status ?? null,
          progressPercent: input.progressPercent ?? null,
          workDone: input.workDone ?? null,
          comment: input.comment ?? null,
          issueDescription: input.issueDescription ?? null,
          timeSpentMinutes: input.timeSpentMinutes ?? null,
          estimatedCompletionDate: eta,
          submittedById: actor.id,
          submittedByName: actor.name,
          submittedAt: now,
          reviewStatus: "PENDING",
          reviewedById: null,
          reviewedByName: null,
          reviewedAt: null,
        },
        create: {
          taskId,
          status: input.status ?? null,
          progressPercent: input.progressPercent ?? null,
          workDone: input.workDone ?? null,
          comment: input.comment ?? null,
          issueDescription: input.issueDescription ?? null,
          timeSpentMinutes: input.timeSpentMinutes ?? null,
          estimatedCompletionDate: eta,
          submittedById: actor.id,
          submittedByName: actor.name,
          submittedAt: now,
          reviewStatus: "PENDING",
        },
      });

      await tx.taskTimelineEntry.create({
        data: {
          taskId,
          timestamp: now,
          authorId: actor.id,
          authorName: actor.name,
          action: "Update submitted for approval",
          note: summary.join("; ") || null,
        },
      });

      return tx.task.findUnique({
        where: { id: taskId },
        include: taskFullInclude,
      });
    });

    return serializeTask(updated);
  },

  async reviewProgressUpdate(
    taskId: string,
    decision: "APPROVED" | "REJECTED",
    reviewer: { id: string; name: string }
  ) {
    if (!isValidUuid(taskId)) return null;

    const existing = await prisma.task.findUnique({
      where: { id: taskId },
      include: { pendingUpdate: true },
    });

    if (
      !existing ||
      !existing.pendingUpdate ||
      existing.pendingUpdate.reviewStatus !== "PENDING"
    ) {
      return null;
    }

    const pending = existing.pendingUpdate;

    if (decision === "REJECTED") {
      const rejectedTask = await prisma.$transaction(async (tx) => {
        await tx.taskPendingUpdate.delete({ where: { taskId } });
        await tx.taskTimelineEntry.create({
          data: {
            taskId,
            timestamp: new Date(),
            authorId: reviewer.id,
            authorName: reviewer.name,
            action: "Update rejected",
            note: "The submitted changes were not applied",
          },
        });
        return tx.task.findUnique({
          where: { id: taskId },
          include: taskFullInclude,
        });
      });

      return serializeTask(rejectedTask);
    }

    // APPROVED: delete pending staging and apply update cleanly
    await prisma.taskPendingUpdate.delete({ where: { taskId } });

    return this.recordProgressUpdate(
      taskId,
      {
        status: (pending.status as TaskStatus | null) ?? undefined,
        progressPercent: pending.progressPercent ?? undefined,
        workDone: pending.workDone ?? undefined,
        comment: pending.comment ?? undefined,
        issueDescription: pending.issueDescription ?? undefined,
        timeSpentMinutes: pending.timeSpentMinutes ?? undefined,
        estimatedCompletionDate: pending.estimatedCompletionDate
          ? pending.estimatedCompletionDate.toISOString()
          : undefined,
      },
      { id: pending.submittedById, name: pending.submittedByName },
      { id: reviewer.id, name: reviewer.name }
    );
  },

  async recordProgressUpdate(
    taskId: string,
    input: {
      status?: TaskStatus;
      progressPercent?: number;
      workDone?: string;
      comment?: string;
      issueDescription?: string;
      timeSpentMinutes?: number;
      estimatedCompletionDate?: string;
    },
    actor: { id: string; name: string },
    approvedBy?: { id: string; name: string }
  ) {
    if (!isValidUuid(taskId)) return null;

    const effectiveProgress =
      input.status === "COMPLETED" ? 100 : input.progressPercent;

    const STATUS_LABEL: Record<string, string> = {
      PENDING: "Pending",
      NOTICED: "Noticed",
      IN_PROGRESS: "Working on it",
      COMPLETED: "Completed",
      ISSUE: "Issue reported",
      DELAYED: "Delayed",
      CANCELLED: "Cancelled",
    };

    const actions: string[] = [];
    if (input.status) {
      actions.push(`Status changed to ${STATUS_LABEL[input.status] ?? input.status}`);
    }
    if (typeof effectiveProgress === "number") {
      actions.push(`Progress updated to ${effectiveProgress}%`);
    }
    if (input.workDone) actions.push(`Work done: ${input.workDone}`);
    if (input.comment) actions.push(`Comment: ${input.comment}`);
    if (input.status === "ISSUE" && input.issueDescription) {
      actions.push(`Issue: ${input.issueDescription}`);
    }
    if (input.status === "IN_PROGRESS" && input.estimatedCompletionDate) {
      actions.push(
        `Estimated completion: ${new Date(
          input.estimatedCompletionDate
        ).toLocaleString()}`
      );
    }
    if (approvedBy) actions.push(`Approved by ${approvedBy.name}`);

    const now = new Date();
    const eta = input.estimatedCompletionDate
      ? new Date(input.estimatedCompletionDate)
      : null;

    const data: Record<string, unknown> = {
      lastUpdatedById: actor.id,
      lastUpdatedAt: now,
    };

    if (input.status) data.status = input.status;
    if (typeof effectiveProgress === "number") {
      data.completionPercent = effectiveProgress;
    }
    if (input.workDone || input.comment) {
      data.remarks = input.comment ?? input.workDone;
    }
    if (input.status === "ISSUE") {
      data.currentIssue = input.issueDescription ?? null;
    } else if (input.status) {
      data.currentIssue = null;
    }

    if (input.status === "IN_PROGRESS" && eta) {
      data.estimatedCompletionDate = eta;
    } else if (
      input.status === "COMPLETED" ||
      input.status === "CANCELLED"
    ) {
      data.estimatedCompletionDate = null;
    }

    if (typeof input.timeSpentMinutes === "number") {
      data.timeSpentMinutes = { increment: input.timeSpentMinutes };
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.taskUpdate.create({
        data: {
          taskId,
          updatedById: actor.id,
          status: input.status ?? null,
          progressPercent: effectiveProgress ?? null,
          workDone: input.workDone ?? null,
          comment: input.comment ?? null,
          issueDescription: input.issueDescription ?? null,
          timeSpentMinutes: input.timeSpentMinutes ?? null,
          estimatedCompletionDate: eta,
        },
      });

      await tx.taskTimelineEntry.create({
        data: {
          taskId,
          timestamp: now,
          authorId: actor.id,
          authorName: actor.name,
          action: actions.join("; ") || "Task updated",
          note:
            input.status === "ISSUE"
              ? input.issueDescription ?? null
              : input.comment ?? null,
        },
      });

      return tx.task.update({
        where: { id: taskId },
        data,
        include: taskFullInclude,
      });
    });

    return serializeTask(updated);
  },

  async listForCalendar(options: { assignedTo?: string } = {}) {
    const where: Record<string, unknown> = {};
    if (options.assignedTo) {
      if (!isValidUuid(options.assignedTo)) return [];
      where.assignedToId = options.assignedTo;
    }

    const rows = await prisma.task.findMany({
      where,
      select: {
        id: true,
        title: true,
        status: true,
        deadline: true,
        completionPercent: true,
        assignedToId: true,
        assignedTo: { select: { id: true, name: true } },
      },
      orderBy: { deadline: "asc" },
    });

    return rows.map((row) => ({
      _id: row.id,
      id: row.id,
      title: row.title,
      status: row.status,
      deadline: row.deadline,
      completionPercent: row.completionPercent,
      assignedTo: serializeUser(row.assignedTo) ?? row.assignedToId,
    }));
  },

  async submitDelay(
    taskId: string,
    input: { reason: string; expectedCompletionDate: string },
    actor: { id: string; name: string }
  ) {
    if (!isValidUuid(taskId)) return null;
    const now = new Date();
    const expectedDate = new Date(input.expectedCompletionDate);

    try {
      const updated = await prisma.$transaction(async (tx) => {
        await tx.taskDelaySubmission.upsert({
          where: { taskId },
          update: {
            reason: input.reason,
            expectedCompletionDate: expectedDate,
            submittedAt: now,
            status: "PENDING",
            reviewedById: null,
            reviewedAt: null,
          },
          create: {
            taskId,
            reason: input.reason,
            expectedCompletionDate: expectedDate,
            submittedAt: now,
            status: "PENDING",
          },
        });

        await tx.taskTimelineEntry.create({
          data: {
            taskId,
            timestamp: now,
            authorId: actor.id,
            authorName: actor.name,
            action: "Delay reason submitted",
            note: input.reason,
          },
        });

        return tx.task.update({
          where: { id: taskId },
          data: { status: "DELAYED" },
          include: taskFullInclude,
        });
      });

      return serializeTask(updated);
    } catch {
      return null;
    }
  },

  async reviewDelay(
    taskId: string,
    decision: "APPROVED" | "REJECTED",
    reviewer: { id: string; name: string }
  ) {
    if (!isValidUuid(taskId)) return null;
    const now = new Date();

    try {
      const updated = await prisma.$transaction(async (tx) => {
        await tx.taskDelaySubmission.update({
          where: { taskId },
          data: {
            status: decision,
            reviewedById: reviewer.id,
            reviewedAt: now,
          },
        });

        await tx.taskTimelineEntry.create({
          data: {
            taskId,
            timestamp: now,
            authorId: reviewer.id,
            authorName: reviewer.name,
            action: `Delay ${decision.toLowerCase()}`,
          },
        });

        return tx.task.findUnique({
          where: { id: taskId },
          include: taskFullInclude,
        });
      });

      return serializeTask(updated);
    } catch {
      return null;
    }
  },

  async update(
    id: string,
    input: {
      title: string;
      description: string;
      priority: TaskPriority;
      department: string;
      assignedTo: string;
      startDate: string;
      deadline: string;
      estimatedHours?: number;
      updatedBy: string;
      updatedByName: string;
    }
  ) {
    if (!isValidUuid(id)) return null;

    const [sy, sm, sd] = input.startDate.split("-").map(Number);
    const startDate = new Date(Date.UTC(sy, sm - 1, sd, 0, 0, 0, 0));

    const [dy, dm, dd] = input.deadline.split("-").map(Number);
    const deadline = new Date(Date.UTC(dy, dm - 1, dd, 23, 59, 59, 999));

    try {
      const updated = await prisma.task.update({
        where: { id },
        data: {
          title: input.title.trim(),
          description: input.description,
          priority: input.priority,
          department: input.department,
          assignedToId: input.assignedTo,
          startDate,
          deadline,
          estimatedHours: input.estimatedHours ?? null,
          lastUpdatedById: input.updatedBy,
          lastUpdatedAt: new Date(),
          timeline: {
            create: {
              timestamp: new Date(),
              authorId: input.updatedBy,
              authorName: input.updatedByName,
              action: "Task details updated",
            },
          },
        },
        include: taskFullInclude,
      });

      return serializeTask(updated);
    } catch {
      return null;
    }
  },

  async delete(id: string) {
    if (!isValidUuid(id)) return null;
    try {
      const deleted = await prisma.task.delete({ where: { id } });
      return serializeTask(deleted);
    } catch {
      return null;
    }
  },

  async statsForAdmin() {
    const now = new Date();
    const upcomingEnd = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

    const [
      totalEmployees,
      activeEmployees,
      pendingTasks,
      inProgressTasks,
      completedTasks,
      delayedTasks,
      issueTasks,
      upcomingDeadlines,
    ] = await Promise.all([
      prisma.user.count({ where: { role: { not: "SUPER_ADMIN" } } }),
      prisma.user.count({
        where: { role: { not: "SUPER_ADMIN" }, isActive: true },
      }),
      prisma.task.count({ where: { status: "PENDING" } }),
      prisma.task.count({ where: { status: { in: ["IN_PROGRESS", "NOTICED"] } } }),
      prisma.task.count({ where: { status: "COMPLETED" } }),
      prisma.task.count({ where: { status: "DELAYED" } }),
      prisma.task.count({ where: { status: "ISSUE" } }),
      prisma.task.count({
        where: {
          deadline: { gte: now, lte: upcomingEnd },
          status: { in: ["PENDING", "IN_PROGRESS", "NOTICED"] },
        },
      }),
    ]);

    return {
      totalEmployees,
      activeEmployees,
      inactiveEmployees: totalEmployees - activeEmployees,
      pendingTasks,
      inProgressTasks,
      completedTasks,
      delayedTasks,
      issueTasks,
      upcomingDeadlines,
    };
  },

  async statsForEmployee(employeeId: string) {
    if (!isValidUuid(employeeId)) {
      return { today: 0, pending: 0, completed: 0, delayed: 0 };
    }

    const now = new Date();
    const startOfDay = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
    );
    const endOfDay = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999)
    );

    const [today, pending, completed, delayed] = await Promise.all([
      prisma.task.count({
        where: {
          assignedToId: employeeId,
          deadline: { gte: startOfDay, lte: endOfDay },
        },
      }),
      prisma.task.count({
        where: {
          assignedToId: employeeId,
          status: { in: ["PENDING", "NOTICED", "IN_PROGRESS", "ISSUE"] },
        },
      }),
      prisma.task.count({
        where: { assignedToId: employeeId, status: "COMPLETED" },
      }),
      prisma.task.count({
        where: { assignedToId: employeeId, status: "DELAYED" },
      }),
    ]);

    return { today, pending, completed, delayed };
  },
};
