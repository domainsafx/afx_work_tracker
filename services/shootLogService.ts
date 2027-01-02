import crypto from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isValidUuid, type TxClient } from "@/lib/prisma-helpers";
import {
  getDamagedOrMissingQuantities,
  getReservedQuantitiesForWindow,
  resolveShootBookingWindow,
} from "./equipmentService";
import { formatISTDate, formatISTTime, getISTDayBoundsInUTC } from "@/lib/timezone";
import { getWorkLogVisibleRoles } from "@/utils/permissions";
import {
  assertDistributedLockOwnedInTransaction,
  renewDistributedLockInTransaction,
  throwIfDistributedLockAborted,
  withDistributedLock,
  type DistributedLockContext,
} from "@/lib/distributedLock";
import type { EquipmentCategory } from "@/generated/prisma/enums";
import type { UserRole } from "@/types";

const EQUIPMENT_CHECKOUT_LOCK_TTL_MS = 10_000;

export class ShootConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShootConflictError";
  }
}

export class ShootValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShootValidationError";
  }
}

export class ShootNotFoundError extends Error {
  constructor(message = "Shoot log not found") {
    super(message);
    this.name = "ShootNotFoundError";
  }
}

export interface ShootAssignmentInput {
  userId: string;
  dopCategoryId: string;
  roleNote?: string;
}

const shootLogFullInclude = {
  items: true,
  assignments: {
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          department: true,
          isActive: true,
        },
      },
      dopCategory: {
        select: { id: true, name: true, code: true, isActive: true },
      },
    },
    orderBy: { createdAt: "asc" as const },
  },
};

function buildShootTaskContent(
  shoot: {
    shootTitle: string;
    startAt: Date;
    endAt: Date;
    shootDateKey: string;
    location: string | null;
  },
  assignment: {
    roleNote: string | null;
    user?: { department?: string | null } | null;
    dopCategory?: { name?: string; code?: string } | null;
  }
) {
  const startLabel = `${formatISTDate(shoot.startAt)} ${formatISTTime(shoot.startAt)} IST`;
  const endLabel = `${formatISTDate(shoot.endAt)} ${formatISTTime(shoot.endAt)} IST`;
  const categoryLabel = assignment.dopCategory?.name
    ? `${assignment.dopCategory.name}${assignment.dopCategory.code ? ` (${assignment.dopCategory.code})` : ""}`
    : "Crew";
  const parts = [
    `Shoot: ${shoot.shootTitle}`,
    `Schedule: ${shoot.shootDateKey} (${startLabel} – ${endLabel})`,
    `Role: ${categoryLabel}`,
  ];
  if (shoot.location) parts.push(`Location: ${shoot.location}`);
  if (assignment.roleNote) parts.push(`Notes: ${assignment.roleNote}`);

  return {
    title: `Shoot: ${shoot.shootTitle}`,
    description: parts.join("\n"),
    department: assignment.user?.department?.trim() || "Production",
  };
}

async function ensureTaskForAssignment(
  tx: TxClient,
  shoot: {
    id: string;
    shootTitle: string;
    startAt: Date;
    endAt: Date;
    shootDateKey: string;
    location: string | null;
  },
  assignment: {
    id: string;
    userId: string;
    roleNote: string | null;
    user?: { department?: string | null } | null;
    dopCategory?: { name?: string; code?: string } | null;
  },
  actor: { id: string; name: string }
) {
  const content = buildShootTaskContent(shoot, assignment);
  const now = new Date();
  const newTaskId = crypto.randomUUID();

  // Use ON CONFLICT DO NOTHING so a concurrent/retry collision on
  // shootAssignmentId never raises 23505/P2002 or aborts the PG transaction (25P02).
  const inserted = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "tasks" (
      "id", "title", "description", "priority", "department",
      "assignedToId", "createdById", "shootLogId", "shootAssignmentId",
      "startDate", "deadline", "status", "stage", "completionPercent",
      "stageLinks", "timeSpentMinutes", "lastUpdatedById", "lastUpdatedAt",
      "createdAt", "updatedAt"
    )
    VALUES (
      ${newTaskId}::uuid, ${content.title}, ${content.description},
      'MEDIUM'::"TaskPriority", ${content.department},
      ${assignment.userId}::uuid, ${actor.id}::uuid,
      ${shoot.id}::uuid, ${assignment.id}::uuid,
      ${shoot.startAt}, ${shoot.endAt},
      'PENDING'::"TaskStatus", 'CHECKLIST'::"TaskStage", 0,
      ARRAY[]::TEXT[], 0, ${actor.id}::uuid, ${now},
      ${now}, ${now}
    )
    ON CONFLICT ("shootAssignmentId") DO NOTHING
    RETURNING "id"
  `;

  if (inserted[0]?.id) {
    await tx.taskTimelineEntry.create({
      data: {
        taskId: inserted[0].id,
        timestamp: now,
        authorId: actor.id,
        authorName: actor.name,
        action: "Task assigned via shoot scheduling",
      },
    });
  }

  return tx.task.findUniqueOrThrow({
    where: { shootAssignmentId: assignment.id },
  });
}

async function cancelTasksForAssignmentIds(
  tx: TxClient,
  assignmentIds: string[],
  actor: { id: string; name: string },
  actionLabel: string
) {
  if (assignmentIds.length === 0) return;
  const linkedTasks = await tx.task.findMany({
    where: {
      shootAssignmentId: { in: assignmentIds },
      status: { notIn: ["COMPLETED", "CANCELLED"] },
    },
    select: { id: true },
  });

  const now = new Date();
  for (const task of linkedTasks) {
    await tx.task.update({
      where: { id: task.id },
      data: {
        status: "CANCELLED",
        lastUpdatedById: actor.id,
        lastUpdatedAt: now,
        timeline: {
          create: {
            timestamp: now,
            authorId: actor.id,
            authorName: actor.name,
            action: actionLabel,
          },
        },
      },
    });
  }
}

async function cancelLinkedTasksForShoot(
  tx: TxClient,
  shootLogId: string,
  actor: { id: string; name: string },
  reason?: string | null
) {
  const pendingTasks = await tx.task.findMany({
    where: {
      shootLogId,
      status: { notIn: ["COMPLETED", "CANCELLED"] },
    },
    select: { id: true },
  });
  const now = new Date();
  const action = reason
    ? `Shoot cancelled (${reason}); task cancelled`
    : "Shoot cancelled; task cancelled";
  for (const task of pendingTasks) {
    await tx.task.update({
      where: { id: task.id },
      data: {
        status: "CANCELLED",
        lastUpdatedById: actor.id,
        lastUpdatedAt: now,
        timeline: {
          create: {
            timestamp: now,
            authorId: actor.id,
            authorName: actor.name,
            action,
          },
        },
      },
    });
  }
}

function serializeShootLog(row: any, now = Date.now()) {
  const endAtTime = row.endAt ? new Date(row.endAt).getTime() : 0;
  const isUnreturned =
    row.status === "OUT" && !row.cancelledAt && endAtTime > 0 && endAtTime <= now;

  return {
    _id: row.id,
    id: row.id,
    shootTitle: row.shootTitle,
    shootDate: row.shootDate,
    startAt: row.startAt,
    endAt: row.endAt,
    shootDateKey: row.shootDateKey,
    location: row.location ?? undefined,
    takenBy: row.takenById,
    takenByName: row.takenByName,
    takenByRole: row.takenByRole,
    items: Array.isArray(row.items)
      ? row.items.map((item: any) => {
          const hasReturnedQty =
            item.returnedQuantity !== null && item.returnedQuantity !== undefined;
          const missingQuantity = hasReturnedQty
            ? Math.max(0, item.quantity - item.returnedQuantity)
            : item.returnCondition === "MISSING"
              ? item.quantity
              : 0;

          return {
            _id: item.id,
            equipment: item.equipmentId,
            equipmentName: item.equipmentName,
            category: item.category,
            quantity: item.quantity,
            returnedQuantity: hasReturnedQty ? item.returnedQuantity : undefined,
            missingQuantity,
            takeNote: item.takeNote ?? undefined,
            returnCondition: item.returnCondition ?? undefined,
            returnNote: item.returnNote ?? undefined,
          };
        })
      : [],
    assignments: Array.isArray(row.assignments)
      ? row.assignments.map((a: any) => ({
          _id: a.id,
          id: a.id,
          userId: a.userId,
          userName: a.user?.name,
          userEmail: a.user?.email,
          dopCategoryId: a.dopCategoryId,
          dopCategoryName: a.dopCategory?.name,
          dopCategoryCode: a.dopCategory?.code,
          roleNote: a.roleNote ?? undefined,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
        }))
      : [],
    status: row.status,
    isUnreturned,
    checkedOutAt: row.checkedOutAt,
    returnedAt: row.returnedAt ?? undefined,
    returnNote: row.returnNote ?? undefined,
    cancelledAt: row.cancelledAt ?? undefined,
    cancelReason: row.cancelReason ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Locks assigned User rows FOR UPDATE in sorted UUID order and validates:
 * - No duplicate userId in the same shoot
 * - All assigned users exist and are active
 * - Newly assigned/changed DOP categories exist, are active, and are mapped to the user
 * - No overlapping non-cancelled shoot assignment exists for [startAt, endAt)
 */
async function validateAndLockAssignments(
  tx: TxClient,
  params: {
    assignments: ShootAssignmentInput[];
    startAt: Date;
    endAt: Date;
    excludeShootId?: string;
    retainedAssignmentPairs?: Set<string>;
    lockContext?: DistributedLockContext;
  }
) {
  const {
    assignments,
    startAt,
    endAt,
    excludeShootId,
    retainedAssignmentPairs,
    lockContext,
  } = params;
  if (assignments.length === 0) return;

  const seenUsers = new Set<string>();
  for (const a of assignments) {
    if (!isValidUuid(a.userId) || !isValidUuid(a.dopCategoryId)) {
      throw new ShootValidationError("Invalid employee or DOP category ID");
    }
    if (seenUsers.has(a.userId)) {
      throw new ShootValidationError(
        "An employee cannot be assigned twice to the same shoot"
      );
    }
    seenUsers.add(a.userId);
  }

  const sortedUserIds = Array.from(seenUsers).sort();
  if (lockContext) throwIfDistributedLockAborted(lockContext);

  const lockedUsers = await tx.$queryRaw<
    Array<{ id: string; name: string; isActive: boolean }>
  >`
    SELECT "id", "name", "isActive"
    FROM "users"
    WHERE "id" IN (${Prisma.join(sortedUserIds.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY "id" ASC
    FOR UPDATE
  `;
  if (lockContext) throwIfDistributedLockAborted(lockContext);

  const userMap = new Map(lockedUsers.map((u) => [u.id, u]));
  for (const uid of sortedUserIds) {
    const user = userMap.get(uid);
    if (!user) {
      throw new ShootValidationError("One of the assigned employees was not found");
    }
    if (!user.isActive) {
      throw new ShootValidationError(
        `Employee "${user.name}" is inactive and cannot be assigned to a shoot`
      );
    }
  }

  const categoryIds = Array.from(
    new Set(assignments.map((a) => a.dopCategoryId))
  );
  const [categories, userCategories] = await Promise.all([
    tx.dopCategory.findMany({
      where: { id: { in: categoryIds } },
      select: { id: true, name: true, isActive: true },
    }),
    tx.userDopCategory.findMany({
      where: {
        userId: { in: sortedUserIds },
        dopCategoryId: { in: categoryIds },
      },
      select: { userId: true, dopCategoryId: true },
    }),
  ]);
  if (lockContext) throwIfDistributedLockAborted(lockContext);

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const mappingSet = new Set(
    userCategories.map((m) => `${m.userId}:${m.dopCategoryId}`)
  );

  for (const a of assignments) {
    const cat = categoryMap.get(a.dopCategoryId);
    if (!cat) {
      throw new ShootValidationError("One of the selected DOP categories was not found");
    }
    const pairKey = `${a.userId}:${a.dopCategoryId}`;
    const isRetained = retainedAssignmentPairs?.has(pairKey) ?? false;
    if (!isRetained) {
      if (!cat.isActive) {
        throw new ShootValidationError(
          `DOP category "${cat.name}" is inactive and cannot be assigned`
        );
      }
      if (!mappingSet.has(pairKey)) {
        const userName = userMap.get(a.userId)?.name ?? "Employee";
        throw new ShootValidationError(
          `${userName} does not hold the required "${cat.name}" DOP category`
        );
      }
    }
  }

  const conflicts = await tx.shootAssignment.findMany({
    where: {
      userId: { in: sortedUserIds },
      shootLog: {
        cancelledAt: null,
        startAt: { lt: endAt },
        endAt: { gt: startAt },
        ...(excludeShootId && isValidUuid(excludeShootId)
          ? { id: { not: excludeShootId } }
          : {}),
      },
    },
    select: {
      userId: true,
      shootLog: {
        select: { shootTitle: true },
      },
    },
  });
  if (lockContext) throwIfDistributedLockAborted(lockContext);

  if (conflicts.length > 0) {
    const first = conflicts[0];
    const userName = userMap.get(first.userId)?.name ?? "Employee";
    throw new ShootConflictError(
      `${userName} is already assigned to overlapping shoot "${first.shootLog.shootTitle}"`
    );
  }
}

export const shootLogService = {
  /**
   * Creates a shoot booking + physical checkout log inside a distributed lock
   * and PostgreSQL ACID transaction with row-level `FOR UPDATE` locking on
   * equipment and assigned user rows.
   */
  async create(input: {
    shootTitle: string;
    shootDate: string;
    endDate?: string;
    startAt?: string;
    endAt?: string;
    location?: string;
    items: { equipmentId: string; quantity: number; takeNote?: string }[];
    assignments?: ShootAssignmentInput[];
    takenBy: { id: string; name: string; role: UserRole };
  }) {
    if (!input.items || input.items.length === 0) {
      throw new ShootValidationError("At least one equipment item is required");
    }

    const { startAt, endAt, shootDateKey } = resolveShootBookingWindow({
      shootDate: input.shootDate,
      endDate: input.endDate,
      startAt: input.startAt,
      endAt: input.endAt,
    });
    const assignments = input.assignments ?? [];

    return withDistributedLock(
      "equipment_checkout",
      async (lockContext: DistributedLockContext) => {
        throwIfDistributedLockAborted(lockContext);
        const created = await prisma.$transaction(async (tx) => {
          await assertDistributedLockOwnedInTransaction(tx, lockContext);
          const sortedIds = Array.from(
            new Set(input.items.map((i) => i.equipmentId).filter(isValidUuid))
          ).sort();

          const catalogRows =
            sortedIds.length > 0
              ? await tx.$queryRaw<
                  Array<{
                    id: string;
                    name: string;
                    category: EquipmentCategory;
                    totalQuantity: number;
                  }>
                >`
                  SELECT "id", "name", "category", "totalQuantity"
                  FROM "equipment"
                  WHERE "id" IN (${Prisma.join(
                    sortedIds.map((id) => Prisma.sql`${id}::uuid`)
                  )})
                  ORDER BY "id" ASC
                  FOR UPDATE
                `
              : [];
          throwIfDistributedLockAborted(lockContext);

          const catalogMap = new Map(catalogRows.map((c) => [c.id, c]));
          const [reserved, damagedOrMissing] = await Promise.all([
            getReservedQuantitiesForWindow(
              { startAt, endAt },
              { equipmentIds: sortedIds },
              tx
            ),
            getDamagedOrMissingQuantities(sortedIds, tx),
          ]);
          throwIfDistributedLockAborted(lockContext);

          const itemsToCreate = input.items.map((i) => {
            const catalogItem = catalogMap.get(i.equipmentId);
            if (!catalogItem) {
              throw new ShootValidationError(
                "One of the selected equipment items no longer exists"
              );
            }

            const damagedOrLoss = damagedOrMissing.get(i.equipmentId) ?? 0;
            const usable = Math.max(0, catalogItem.totalQuantity - damagedOrLoss);
            const alreadyReserved = reserved.get(i.equipmentId) ?? 0;
            const available = Math.max(0, usable - alreadyReserved);
            if (i.quantity > available) {
              throw new ShootConflictError(
                `Only ${available} of "${catalogItem.name}" available for the selected booking window`
              );
            }

            reserved.set(i.equipmentId, alreadyReserved + i.quantity);

            return {
              equipmentId: i.equipmentId,
              equipmentName: catalogItem.name,
              category: catalogItem.category,
              quantity: i.quantity,
              takeNote: i.takeNote?.trim() || null,
            };
          });

          await validateAndLockAssignments(tx, {
            assignments,
            startAt,
            endAt,
            lockContext,
          });

          throwIfDistributedLockAborted(lockContext);
          const shootLog = await tx.shootLog.create({
            data: {
              shootTitle: input.shootTitle.trim(),
              shootDate: new Date(input.shootDate),
              startAt,
              endAt,
              shootDateKey,
              location: input.location?.trim() || null,
              takenById: input.takenBy.id,
              takenByName: input.takenBy.name,
              takenByRole: input.takenBy.role,
              status: "OUT",
              checkedOutAt: new Date(),
              items: {
                create: itemsToCreate,
              },
              ...(assignments.length > 0
                ? {
                    assignments: {
                      create: assignments.map((a) => ({
                        userId: a.userId,
                        dopCategoryId: a.dopCategoryId,
                        roleNote: a.roleNote?.trim() || null,
                      })),
                    },
                  }
                : {}),
            },
            include: shootLogFullInclude,
          });
          if (assignments.length > 0 && Array.isArray(shootLog.assignments)) {
            for (const assignment of shootLog.assignments) {
              await ensureTaskForAssignment(tx, shootLog, assignment, {
                id: input.takenBy.id,
                name: input.takenBy.name,
              });
            }
          }
          throwIfDistributedLockAborted(lockContext);
          await renewDistributedLockInTransaction(
            tx,
            lockContext,
            EQUIPMENT_CHECKOUT_LOCK_TTL_MS
          );
          return shootLog;
        });

        throwIfDistributedLockAborted(lockContext);

        return serializeShootLog(created);
      },
      {
        ttlMs: EQUIPMENT_CHECKOUT_LOCK_TTL_MS,
        waitTimeoutMs: 5_000,
      }
    );
  },

  /**
   * Reschedules, reassigns crew, or cancels an existing shoot log atomically
   * inside the distributed lock and database transaction. Preserves assignment
   * history on cancellation while releasing date conflicts.
   */
  async update(
    id: string,
    input: {
      shootTitle?: string;
      shootDate?: string;
      endDate?: string;
      startAt?: string;
      endAt?: string;
      location?: string;
      assignments?: ShootAssignmentInput[];
      cancel?: boolean;
      cancelReason?: string;
    },
    actor?: { id: string; name: string }
  ) {
    if (!isValidUuid(id)) {
      throw new ShootNotFoundError();
    }

    const hasDateChange =
      input.shootDate !== undefined ||
      input.endDate !== undefined ||
      input.startAt !== undefined ||
      input.endAt !== undefined;

    return withDistributedLock(
      "equipment_checkout",
      async (lockContext: DistributedLockContext) => {
        throwIfDistributedLockAborted(lockContext);
        const updated = await prisma.$transaction(async (tx) => {
          await assertDistributedLockOwnedInTransaction(tx, lockContext);

          const existing = await tx.shootLog.findUnique({
            where: { id },
            include: shootLogFullInclude,
          });
          if (!existing) {
            throw new ShootNotFoundError();
          }

          const effectiveActor = actor ?? {
            id: existing.takenById,
            name: existing.takenByName,
          };

          if (input.cancel) {
            if (existing.cancelledAt) {
              throw new ShootValidationError("Shoot is already cancelled");
            }
            const cancelReason = input.cancelReason?.trim() || null;
            const cancelled = await tx.shootLog.update({
              where: { id },
              data: {
                cancelledAt: new Date(),
                cancelReason,
              },
              include: shootLogFullInclude,
            });
            await cancelLinkedTasksForShoot(
              tx,
              id,
              effectiveActor,
              cancelReason
            );
            await renewDistributedLockInTransaction(
              tx,
              lockContext,
              EQUIPMENT_CHECKOUT_LOCK_TTL_MS
            );
            return cancelled;
          }

          if (existing.cancelledAt) {
            throw new ShootValidationError("Cannot modify a cancelled shoot");
          }

          let nextStartAt = existing.startAt;
          let nextEndAt = existing.endAt;
          let nextShootDateKey = existing.shootDateKey;
          let nextShootDate = existing.shootDate;

          if (hasDateChange) {
            const resolved = resolveShootBookingWindow({
              shootDate:
                input.shootDate ?? existing.shootDateKey,
              endDate: input.endDate,
              startAt: input.startAt,
              endAt: input.endAt,
            });
            nextStartAt = resolved.startAt;
            nextEndAt = resolved.endAt;
            nextShootDateKey = resolved.shootDateKey;
            nextShootDate = input.shootDate
              ? new Date(input.shootDate)
              : resolved.startAt;
          }

          const datesActuallyChanged =
            nextStartAt.getTime() !== existing.startAt.getTime() ||
            nextEndAt.getTime() !== existing.endAt.getTime();

          // Revalidate equipment availability across the new window if dates changed
          if (datesActuallyChanged && existing.items.length > 0) {
            const sortedEquipmentIds = Array.from(
              new Set(existing.items.map((item) => item.equipmentId))
            ).sort();
            const catalogRows = await tx.$queryRaw<
              Array<{ id: string; name: string; totalQuantity: number }>
            >`
              SELECT "id", "name", "totalQuantity"
              FROM "equipment"
              WHERE "id" IN (${Prisma.join(
                sortedEquipmentIds.map((eqId) => Prisma.sql`${eqId}::uuid`)
              )})
              ORDER BY "id" ASC
              FOR UPDATE
            `;
            const catalogMap = new Map(catalogRows.map((c) => [c.id, c]));
            const [reserved, damagedOrMissing] = await Promise.all([
              getReservedQuantitiesForWindow(
                { startAt: nextStartAt, endAt: nextEndAt },
                { equipmentIds: sortedEquipmentIds, excludeShootId: id },
                tx
              ),
              getDamagedOrMissingQuantities(sortedEquipmentIds, tx),
            ]);

            for (const item of existing.items) {
              const cat = catalogMap.get(item.equipmentId);
              if (!cat) continue;
              const usable = Math.max(
                0,
                cat.totalQuantity - (damagedOrMissing.get(item.equipmentId) ?? 0)
              );
              const alreadyReserved = reserved.get(item.equipmentId) ?? 0;
              const available = Math.max(0, usable - alreadyReserved);
              if (item.quantity > available) {
                throw new ShootConflictError(
                  `Only ${available} of "${cat.name}" available for the rescheduled window`
                );
              }
              reserved.set(item.equipmentId, alreadyReserved + item.quantity);
            }
          }

          const retainedPairs = new Set(
            existing.assignments.map((a) => `${a.userId}:${a.dopCategoryId}`)
          );
          const targetAssignments: ShootAssignmentInput[] =
            input.assignments !== undefined
              ? input.assignments
              : existing.assignments.map((a) => ({
                  userId: a.userId,
                  dopCategoryId: a.dopCategoryId,
                  roleNote: a.roleNote ?? undefined,
                }));

          if (
            (datesActuallyChanged || input.assignments !== undefined) &&
            targetAssignments.length > 0
          ) {
            await validateAndLockAssignments(tx, {
              assignments: targetAssignments,
              startAt: nextStartAt,
              endAt: nextEndAt,
              excludeShootId: id,
              retainedAssignmentPairs: retainedPairs,
              lockContext,
            });
          }

          if (input.assignments !== undefined) {
            const incomingByUser = new Map(
              input.assignments.map((a) => [a.userId, a])
            );
            const existingByUser = new Map(
              existing.assignments.map((a) => [a.userId, a])
            );

            const toDeleteIds = existing.assignments
              .filter((a) => !incomingByUser.has(a.userId))
              .map((a) => a.id);
            if (toDeleteIds.length > 0) {
              await cancelTasksForAssignmentIds(
                tx,
                toDeleteIds,
                effectiveActor,
                "Removed from shoot assignment; task cancelled"
              );
              await tx.shootAssignment.deleteMany({
                where: { id: { in: toDeleteIds } },
              });
            }

            for (const a of input.assignments) {
              const prev = existingByUser.get(a.userId);
              if (prev) {
                await tx.shootAssignment.update({
                  where: { id: prev.id },
                  data: {
                    dopCategoryId: a.dopCategoryId,
                    roleNote: a.roleNote?.trim() || null,
                  },
                });
              } else {
                await tx.shootAssignment.create({
                  data: {
                    shootLogId: id,
                    userId: a.userId,
                    dopCategoryId: a.dopCategoryId,
                    roleNote: a.roleNote?.trim() || null,
                  },
                });
              }
            }
          }

          const saved = await tx.shootLog.update({
            where: { id },
            data: {
              ...(input.shootTitle !== undefined
                ? { shootTitle: input.shootTitle.trim() }
                : {}),
              ...(input.location !== undefined
                ? { location: input.location.trim() || null }
                : {}),
              ...(hasDateChange
                ? {
                    shootDate: nextShootDate,
                    startAt: nextStartAt,
                    endAt: nextEndAt,
                    shootDateKey: nextShootDateKey,
                  }
                : {}),
            },
            include: shootLogFullInclude,
          });

          const detailsChanged =
            datesActuallyChanged ||
            input.shootTitle !== undefined ||
            input.location !== undefined;

          for (const assignment of saved.assignments) {
            const linked = await tx.task.findUnique({
              where: { shootAssignmentId: assignment.id },
              select: { id: true, status: true },
            });
            if (!linked) {
              await ensureTaskForAssignment(tx, saved, assignment, effectiveActor);
              continue;
            }
            if (
              (detailsChanged || input.assignments !== undefined) &&
              linked.status !== "COMPLETED" &&
              linked.status !== "CANCELLED"
            ) {
              const content = buildShootTaskContent(saved, assignment);
              const now = new Date();
              await tx.task.update({
                where: { id: linked.id },
                data: {
                  title: content.title,
                  description: content.description,
                  startDate: saved.startAt,
                  deadline: saved.endAt,
                  lastUpdatedById: effectiveActor.id,
                  lastUpdatedAt: now,
                  timeline: {
                    create: {
                      timestamp: now,
                      authorId: effectiveActor.id,
                      authorName: effectiveActor.name,
                      action: datesActuallyChanged
                        ? "Shoot rescheduled; task dates updated"
                        : "Shoot assignment updated",
                    },
                  },
                },
              });
            }
          }

          await renewDistributedLockInTransaction(
            tx,
            lockContext,
            EQUIPMENT_CHECKOUT_LOCK_TTL_MS
          );
          return saved;
        });

        return serializeShootLog(updated);
      },
      {
        ttlMs: EQUIPMENT_CHECKOUT_LOCK_TTL_MS,
        waitTimeoutMs: 5_000,
      }
    );
  },

  /**
   * Idempotently ensures every active assignment on a shoot has exactly one
   * linked task, without duplicating tasks on repeated invocations.
   */
  async syncShootTasks(id: string, actor?: { id: string; name: string }) {
    if (!isValidUuid(id)) {
      throw new ShootNotFoundError();
    }
    return withDistributedLock(
      "equipment_checkout",
      async (lockContext: DistributedLockContext) => {
        throwIfDistributedLockAborted(lockContext);
        await prisma.$transaction(async (tx) => {
          await assertDistributedLockOwnedInTransaction(tx, lockContext);
          const shoot = await tx.shootLog.findUnique({
            where: { id },
            include: shootLogFullInclude,
          });
          if (!shoot) throw new ShootNotFoundError();
          const effectiveActor = actor ?? {
            id: shoot.takenById,
            name: shoot.takenByName,
          };
          if (shoot.cancelledAt) {
            await cancelLinkedTasksForShoot(
              tx,
              shoot.id,
              effectiveActor,
              shoot.cancelReason
            );
          } else {
            for (const assignment of shoot.assignments) {
              await ensureTaskForAssignment(tx, shoot, assignment, effectiveActor);
            }
          }
          await renewDistributedLockInTransaction(
            tx,
            lockContext,
            EQUIPMENT_CHECKOUT_LOCK_TTL_MS
          );
        });
      },
      {
        ttlMs: EQUIPMENT_CHECKOUT_LOCK_TTL_MS,
        waitTimeoutMs: 5_000,
      }
    );
  },

  async findById(id: string) {
    if (!isValidUuid(id)) return null;
    const row = await prisma.shootLog.findUnique({
      where: { id },
      include: shootLogFullInclude,
    });
    return row ? serializeShootLog(row) : null;
  },

  async listMine(userId: string) {
    if (!isValidUuid(userId)) return [];
    const rows = await prisma.shootLog.findMany({
      where: { takenById: userId },
      include: shootLogFullInclude,
      orderBy: { createdAt: "desc" },
    });
    return rows.map((row) => serializeShootLog(row));
  },

  async listTeam(viewerRole: UserRole) {
    const visibleRoles = getWorkLogVisibleRoles(viewerRole);
    if (visibleRoles.length === 0) return [];
    const rows = await prisma.shootLog.findMany({
      where: { takenByRole: { in: visibleRoles } },
      include: shootLogFullInclude,
      orderBy: { createdAt: "desc" },
    });
    return rows.map((row) => serializeShootLog(row));
  },

  /**
   * Lists active (non-cancelled) shoots whose booking window has ended (endAt <= now)
   * and whose physical status is still OUT (pending return).
   */
  async listUnreturned(viewerRole: UserRole, userId: string) {
    const visibleRoles = getWorkLogVisibleRoles(viewerRole);
    const now = new Date();
    const scopeWhere: Prisma.ShootLogWhereInput =
      visibleRoles.length > 0
        ? {
            OR: [
              { takenByRole: { in: visibleRoles } },
              ...(isValidUuid(userId) ? [{ takenById: userId }] : []),
            ],
          }
        : isValidUuid(userId)
          ? { takenById: userId }
          : { id: { in: [] } };

    const rows = await prisma.shootLog.findMany({
      where: {
        ...scopeWhere,
        status: "OUT",
        cancelledAt: null,
        endAt: { lte: now },
      },
      include: shootLogFullInclude,
      orderBy: { endAt: "asc" },
    });
    return rows.map((row) => serializeShootLog(row, now.getTime()));
  },

  async listForCalendar(year: number, month: number) {
    const mm = String(month).padStart(2, "0");
    const lastDayNum = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const lastDay = String(lastDayNum).padStart(2, "0");
    const monthStart = getISTDayBoundsInUTC(`${year}-${mm}-01`).startUtc;
    const monthEndExclusive = getISTDayBoundsInUTC(`${year}-${mm}-${lastDay}`).endUtcExclusive;

    const rows = await prisma.shootLog.findMany({
      where: {
        cancelledAt: null,
        startAt: { lt: monthEndExclusive },
        endAt: { gt: monthStart },
      },
      include: shootLogFullInclude,
      orderBy: { startAt: "asc" },
    });
    return rows.map((row) => serializeShootLog(row));
  },

  async markReturned(
    id: string,
    input: {
      returnNote?: string;
      items: {
        equipmentId: string;
        returnCondition: "OK" | "DAMAGED" | "MISSING";
        returnedQuantity?: number;
        returnNote?: string;
      }[];
    }
  ) {
    if (!isValidUuid(id)) {
      throw new ShootNotFoundError();
    }

    const updated = await prisma.$transaction(async (tx) => {
      const log = await tx.shootLog.findUnique({
        where: { id },
        include: { items: true },
      });

      if (!log) {
        throw new ShootNotFoundError();
      }

      const returnMap = new Map(input.items.map((r) => [r.equipmentId, r]));

      for (const item of log.items) {
        const ret = returnMap.get(item.equipmentId);
        if (!ret) continue;
        if (ret.returnedQuantity !== undefined) {
          if (ret.returnedQuantity < 0 || ret.returnedQuantity > item.quantity) {
            throw new ShootValidationError(
              `Returned quantity for "${item.equipmentName}" must be between 0 and ${item.quantity}`
            );
          }
        }
      }

      const claim = await tx.shootLog.updateMany({
        where: {
          id,
          status: "OUT",
        },
        data: {
          status: "RETURNED",
          returnedAt: new Date(),
          returnNote: input.returnNote?.trim() || null,
        },
      });

      if (claim.count !== 1) {
        throw new ShootValidationError(
          "This equipment has already been marked as returned"
        );
      }

      for (const item of log.items) {
        const ret = returnMap.get(item.equipmentId);
        if (ret) {
          const returnedQuantity =
            ret.returnedQuantity !== undefined
              ? ret.returnedQuantity
              : ret.returnCondition === "MISSING"
                ? 0
                : item.quantity;

          await tx.shootLogItem.update({
            where: { id: item.id },
            data: {
              returnCondition: ret.returnCondition,
              returnedQuantity,
              returnNote: ret.returnNote?.trim() || null,
            },
          });
        }
      }

      return tx.shootLog.findUniqueOrThrow({
        where: { id },
        include: shootLogFullInclude,
      });
    });

    return serializeShootLog(updated);
  },
};
