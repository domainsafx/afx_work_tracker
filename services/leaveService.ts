import { prisma } from "@/lib/prisma";
import { isValidUuid, serializeUser, type TxClient } from "@/lib/prisma-helpers";
import type { UserRole } from "@/types";

function startOfDay(input: Date | string) {
  const date = new Date(input);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  );
}

function endOfDayExclusive(input: Date | string) {
  const date = startOfDay(input);
  date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

function serializeLeave(row: any) {
  return {
    _id: row.id,
    id: row.id,
    requestedBy: row.requestedById,
    requestedByName: row.requestedByName,
    requestedByRole: row.requestedByRole,
    department: row.department ?? undefined,
    leaveFrom: row.leaveFrom,
    leaveTo: row.leaveTo,
    reason: row.reason,
    status: row.status,
    reviewedBy: row.reviewedById ?? undefined,
    reviewedByName: row.reviewedByName ?? undefined,
    reviewedAt: row.reviewedAt ?? undefined,
    reviewNote: row.reviewNote ?? undefined,
    withdrawnBy: row.withdrawnById ?? undefined,
    withdrawnAt: row.withdrawnAt ?? undefined,
    withdrawalReason: row.withdrawalReason ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Recalculates availability from ALL approved leaves for the user.
 */
async function reconcileUserLeaveAvailability(
  userId: string,
  tx?: TxClient
) {
  const db = tx ?? prisma;
  const today = startOfDay(new Date());

  const activeLeave = await db.leaveRequest.findFirst({
    where: {
      requestedById: userId,
      status: "APPROVED",
      leaveFrom: { lte: today },
      leaveTo: { gte: today },
    },
    orderBy: [
      { leaveFrom: "desc" },
      { reviewedAt: "desc" },
      { createdAt: "desc" },
    ],
  });

  const user = await db.user.findUnique({
    where: { id: userId },
    select: { isActive: true },
  });

  if (!user) return;

  if (activeLeave) {
    await db.user.update({
      where: { id: userId },
      data: {
        leaveFrom: activeLeave.leaveFrom,
        leaveTo: activeLeave.leaveTo,
        leaveReason: activeLeave.reason,
        availabilityStatus: "ON_LEAVE",
        availability: "ON_LEAVE",
      },
    });
    return;
  }

  await db.user.update({
    where: { id: userId },
    data: {
      leaveFrom: null,
      leaveTo: null,
      leaveReason: "",
      availabilityStatus: user.isActive ? "ACTIVE" : "INACTIVE",
      availability: user.isActive ? "AVAILABLE" : "INACTIVE",
    },
  });
}

export const leaveService = {
  async create(input: {
    leaveFrom: string;
    leaveTo: string;
    reason: string;
    requester: {
      id: string;
      name: string;
      role: UserRole;
      department?: string;
    };
  }) {
    const leaveFrom = startOfDay(input.leaveFrom);
    const leaveTo = startOfDay(input.leaveTo);

    if (leaveFrom > leaveTo) {
      throw new Error("Leave start date cannot be after leave end date.");
    }

    if (!input.reason?.trim()) {
      throw new Error("Leave reason is required.");
    }

    const request = await prisma.leaveRequest.create({
      data: {
        requestedById: input.requester.id,
        requestedByName: input.requester.name,
        requestedByRole: input.requester.role,
        department: input.requester.department ?? null,
        leaveFrom,
        leaveTo,
        reason: input.reason.trim(),
        status: "PENDING",
      },
    });

    return serializeLeave(request);
  },

  /**
   * Intentionally keeps requestedBy/reviewedBy/withdrawnBy as raw UUID strings.
   */
  async findById(id: string) {
    if (!isValidUuid(id)) return null;
    const row = await prisma.leaveRequest.findUnique({ where: { id } });
    return row ? serializeLeave(row) : null;
  },

  async listMine(userId: string) {
    if (!isValidUuid(userId)) return [];
    const rows = await prisma.leaveRequest.findMany({
      where: { requestedById: userId },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(serializeLeave);
  },

  async listPending() {
    const rows = await prisma.leaveRequest.findMany({
      where: { status: "PENDING" },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(serializeLeave);
  },

  async listApprovedForUser(
    userId: string,
    startDate?: string,
    endDate?: string
  ) {
    if (!isValidUuid(userId)) return [];

    const where: any = {
      requestedById: userId,
      status: "APPROVED",
    };

    if (startDate || endDate) {
      const rangeStart = startOfDay(startDate ?? endDate!);
      const rangeEnd = endOfDayExclusive(endDate ?? startDate!);
      where.leaveFrom = { lt: rangeEnd };
      where.leaveTo = { gte: rangeStart };
    }

    const rows = await prisma.leaveRequest.findMany({
      where,
      orderBy: [
        { leaveFrom: "asc" },
        { reviewedAt: "asc" },
        { createdAt: "asc" },
      ],
    });
    return rows.map(serializeLeave);
  },

  async listCurrentLeaves() {
    const today = startOfDay(new Date());
    const rows = await prisma.leaveRequest.findMany({
      where: {
        status: "APPROVED",
        leaveFrom: { lte: today },
        leaveTo: { gte: today },
      },
      orderBy: [
        { leaveFrom: "asc" },
        { reviewedAt: "asc" },
        { createdAt: "asc" },
      ],
    });
    return rows.map(serializeLeave);
  },

  async listUpcomingLeaves() {
    const today = startOfDay(new Date());
    const rows = await prisma.leaveRequest.findMany({
      where: {
        status: "APPROVED",
        leaveFrom: { gt: today },
      },
      orderBy: [
        { leaveFrom: "asc" },
        { reviewedAt: "asc" },
        { createdAt: "asc" },
      ],
    });
    return rows.map(serializeLeave);
  },

  async listActiveAndUpcomingLeaves() {
    const today = startOfDay(new Date());
    const rows = await prisma.leaveRequest.findMany({
      where: {
        status: "APPROVED",
        leaveTo: { gte: today },
      },
      orderBy: [
        { leaveFrom: "asc" },
        { reviewedAt: "asc" },
        { createdAt: "asc" },
      ],
    });
    return rows.map(serializeLeave);
  },

  /**
   * Approve or reject a pending request strictly following FIFO ordering.
   */
  async decide(
    id: string,
    decision: "APPROVED" | "REJECTED",
    reviewer: { id: string; name: string },
    reviewNote?: string
  ) {
    if (!isValidUuid(id)) return null;

    const updated = await prisma.$transaction(async (tx) => {
      const request = await tx.leaveRequest.findUnique({ where: { id } });
      if (!request) return null;

      if (request.status !== "PENDING") {
        throw new Error("This leave request has already been processed.");
      }

      const oldestPending = await tx.leaveRequest.findFirst({
        where: { status: "PENDING" },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true },
      });

      if (oldestPending && oldestPending.id !== request.id) {
        throw new Error("Please process the older pending leave request first.");
      }

      const saved = await tx.leaveRequest.update({
        where: { id },
        data: {
          status: decision,
          reviewedById: reviewer.id,
          reviewedByName: reviewer.name,
          reviewedAt: new Date(),
          ...(reviewNote?.trim() ? { reviewNote: reviewNote.trim() } : {}),
        },
      });

      if (decision === "APPROVED") {
        await reconcileUserLeaveAvailability(request.requestedById, tx);
      }

      return saved;
    });

    return updated ? serializeLeave(updated) : null;
  },

  async withdraw(id: string, userId: string, withdrawReason?: string) {
    if (!isValidUuid(id)) return null;

    const updated = await prisma.$transaction(async (tx) => {
      const request = await tx.leaveRequest.findUnique({ where: { id } });
      if (!request) return null;

      if (request.requestedById !== userId) {
        throw new Error("You can only withdraw your own leave request.");
      }

      if (request.status !== "PENDING" && request.status !== "APPROVED") {
        throw new Error("This leave request cannot be withdrawn.");
      }

      const saved = await tx.leaveRequest.update({
        where: { id },
        data: {
          status: "WITHDRAWN",
          withdrawnById: userId,
          withdrawnAt: new Date(),
          ...(withdrawReason?.trim()
            ? { withdrawalReason: withdrawReason.trim() }
            : {}),
        },
      });

      await reconcileUserLeaveAvailability(userId, tx);
      return saved;
    });

    return updated ? serializeLeave(updated) : null;
  },

  async reconcileUserAvailability(userId: string) {
    if (!isValidUuid(userId)) return null;
    await reconcileUserLeaveAvailability(userId);
    const user = await prisma.user.findUnique({ where: { id: userId } });
    return serializeUser(user);
  },

  async reconcileAllUserAvailability() {
    const users = await prisma.user.findMany({
      where: { role: { in: ["EMPLOYEE", "ADMIN"] } },
      select: { id: true },
    });

    for (const user of users) {
      await reconcileUserLeaveAvailability(user.id);
    }

    return { processed: users.length };
  },
};
