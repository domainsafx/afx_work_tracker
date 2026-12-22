import { prisma } from "@/lib/prisma";
import { isValidUuid, serializeTask, withMongoId } from "@/lib/prisma-helpers";
import type { UserRole } from "@/types";

function serializeTransfer(row: any) {
  return {
    _id: row.id,
    id: row.id,
    task: row.task
      ? row.task.assignedToId !== undefined
        ? serializeTask(row.task)
        : withMongoId(row.task)
      : row.taskId,
    requestedBy: row.requestedById,
    requestedByName: row.requestedByName,
    requestedByRole: row.requestedByRole,
    transferTo: row.transferToId,
    transferToName: row.transferToName,
    reason: row.reason,
    requestedAt: row.requestedAt,
    status: row.status,
    approvedBy: row.approvedById ?? undefined,
    approvedByName: row.approvedByName ?? undefined,
    approvedDate: row.approvedDate ?? undefined,
    previousAssignee: row.previousAssigneeId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const transferService = {
  async create(input: {
    taskId: string;
    transferTo: string;
    transferToName: string;
    reason: string;
    requester: { id: string; name: string; role: UserRole };
    previousAssignee: string;
  }) {
    const request = await prisma.$transaction(async (tx) => {
      const created = await tx.transferRequest.create({
        data: {
          taskId: input.taskId,
          requestedById: input.requester.id,
          requestedByName: input.requester.name,
          requestedByRole: input.requester.role,
          transferToId: input.transferTo,
          transferToName: input.transferToName,
          reason: input.reason,
          status: "PENDING",
          previousAssigneeId: input.previousAssignee,
        },
      });

      await tx.taskTimelineEntry.create({
        data: {
          taskId: input.taskId,
          timestamp: new Date(),
          authorId: input.requester.id,
          authorName: input.requester.name,
          action: "Transfer requested",
          note: `To ${input.transferToName}: ${input.reason}`,
        },
      });

      return created;
    });

    return serializeTransfer(request);
  },

  async findById(id: string) {
    if (!isValidUuid(id)) return null;
    const row = await prisma.transferRequest.findUnique({
      where: { id },
      include: { task: true },
    });
    return row ? serializeTransfer(row) : null;
  },

  async listForTask(taskId: string) {
    if (!isValidUuid(taskId)) return [];
    const rows = await prisma.transferRequest.findMany({
      where: { taskId },
      include: { task: { select: { id: true, title: true } } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(serializeTransfer);
  },

  /**
   * Requests awaiting a decision from this approver. Admins see employee-initiated
   * requests; Super Admin sees admin-initiated requests.
   */
  async listPendingForApprover(role: UserRole) {
    const requestedByRole: UserRole =
      role === "SUPER_ADMIN" ? "ADMIN" : "EMPLOYEE";

    const rows = await prisma.transferRequest.findMany({
      where: { status: "PENDING", requestedByRole },
      include: {
        task: { select: { id: true, title: true, deadline: true, status: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(serializeTransfer);
  },

  async listMine(userId: string) {
    if (!isValidUuid(userId)) return [];
    const rows = await prisma.transferRequest.findMany({
      where: { requestedById: userId },
      include: {
        task: { select: { id: true, title: true, deadline: true, status: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(serializeTransfer);
  },

  async decide(
    id: string,
    decision: "APPROVED" | "REJECTED",
    approver: { id: string; name: string }
  ) {
    if (!isValidUuid(id)) return null;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.transferRequest.findUnique({ where: { id } });
      if (!existing) return null;
      if (existing.status !== "PENDING") return existing;

      const now = new Date();
      const updated = await tx.transferRequest.update({
        where: { id },
        data: {
          status: decision,
          approvedById: approver.id,
          approvedByName: approver.name,
          approvedDate: now,
        },
      });

      if (decision === "APPROVED") {
        await tx.task.update({
          where: { id: existing.taskId },
          data: { assignedToId: existing.transferToId },
        });
        await tx.taskTimelineEntry.create({
          data: {
            taskId: existing.taskId,
            timestamp: now,
            authorId: approver.id,
            authorName: approver.name,
            action: "Transfer approved",
            note: `Transferred to ${existing.transferToName}`,
          },
        });
      } else {
        await tx.taskTimelineEntry.create({
          data: {
            taskId: existing.taskId,
            timestamp: now,
            authorId: approver.id,
            authorName: approver.name,
            action: "Transfer rejected",
            note: `Requested transfer to ${existing.transferToName} was rejected`,
          },
        });
      }

      return updated;
    });

    return result ? serializeTransfer(result) : null;
  },
};
