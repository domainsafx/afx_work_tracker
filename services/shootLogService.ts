import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isValidUuid } from "@/lib/prisma-helpers";
import { getOutstandingQuantities } from "./equipmentService";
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

function serializeShootLog(row: any) {
  return {
    _id: row.id,
    id: row.id,
    shootTitle: row.shootTitle,
    shootDate: row.shootDate,
    location: row.location ?? undefined,
    takenBy: row.takenById,
    takenByName: row.takenByName,
    takenByRole: row.takenByRole,
    items: Array.isArray(row.items)
      ? row.items.map((item: any) => ({
        _id: item.id,
        equipment: item.equipmentId,
        equipmentName: item.equipmentName,
        category: item.category,
        quantity: item.quantity,
        takeNote: item.takeNote ?? undefined,
        returnCondition: item.returnCondition ?? undefined,
        returnNote: item.returnNote ?? undefined,
      }))
      : [],
    status: row.status,
    checkedOutAt: row.checkedOutAt,
    returnedAt: row.returnedAt ?? undefined,
    returnNote: row.returnNote ?? undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const shootLogService = {
  /**
   * Checkout: creates the log with selected equipment inside a distributed lock
   * and PostgreSQL ACID transaction with row-level `FOR UPDATE` locking on
   * equipment rows to prevent double-booking or negative inventory.
   */
  async create(input: {
    shootTitle: string;
    shootDate: string;
    location?: string;
    items: { equipmentId: string; quantity: number; takeNote?: string }[];
    takenBy: { id: string; name: string; role: UserRole };
  }) {
    if (!input.items || input.items.length === 0) {
      throw new Error("At least one equipment item is required");
    }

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
          const outstanding = await getOutstandingQuantities(tx);
          throwIfDistributedLockAborted(lockContext);

          const itemsToCreate = input.items.map((i) => {
            const catalogItem = catalogMap.get(i.equipmentId);
            if (!catalogItem) {
              throw new Error("One of the selected equipment items no longer exists");
            }

            const alreadyOut = outstanding.get(i.equipmentId) ?? 0;
            const available = Math.max(0, catalogItem.totalQuantity - alreadyOut);
            if (i.quantity > available) {
              throw new Error(
                `Only ${available} of "${catalogItem.name}" available right now`
              );
            }

            // Increment in-memory map in case the same equipment appears twice
            outstanding.set(i.equipmentId, alreadyOut + i.quantity);

            return {
              equipmentId: i.equipmentId,
              equipmentName: catalogItem.name,
              category: catalogItem.category,
              quantity: i.quantity,
              takeNote: i.takeNote?.trim() || null,
            };
          });

          throwIfDistributedLockAborted(lockContext);
          const shootLog = await tx.shootLog.create({
            data: {
              shootTitle: input.shootTitle.trim(),
              shootDate: new Date(input.shootDate),
              location: input.location?.trim() || null,
              takenById: input.takenBy.id,
              takenByName: input.takenBy.name,
              takenByRole: input.takenBy.role,
              status: "OUT",
              checkedOutAt: new Date(),
              items: {
                create: itemsToCreate,
              },
            },
            include: { items: true },
          });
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

  async findById(id: string) {
    if (!isValidUuid(id)) return null;
    const row = await prisma.shootLog.findUnique({
      where: { id },
      include: { items: true },
    });
    return row ? serializeShootLog(row) : null;
  },

  async listMine(userId: string) {
    if (!isValidUuid(userId)) return [];
    const rows = await prisma.shootLog.findMany({
      where: { takenById: userId },
      include: { items: true },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(serializeShootLog);
  },

  async listTeam(viewerRole: UserRole) {
    const visibleRoles = getWorkLogVisibleRoles(viewerRole);
    if (visibleRoles.length === 0) return [];
    const rows = await prisma.shootLog.findMany({
      where: { takenByRole: { in: visibleRoles } },
      include: { items: true },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(serializeShootLog);
  },

  async listForCalendar(year: number, month: number) {
    const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
    const monthEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

    const rows = await prisma.shootLog.findMany({
      where: { shootDate: { gte: monthStart, lte: monthEnd } },
      include: { items: true },
      orderBy: { shootDate: "asc" },
    });
    return rows.map(serializeShootLog);
  },

  async markReturned(
    id: string,
    input: {
      returnNote?: string;
      items: {
        equipmentId: string;
        returnCondition: "OK" | "DAMAGED" | "MISSING";
        returnNote?: string;
      }[];
    }
  ) {
    if (!isValidUuid(id)) {
      throw new Error("Shoot log not found");
    }

    const updated = await prisma.$transaction(async (tx) => {

      const log = await tx.shootLog.findUnique({
        where: { id },
        include: { items: true },
      });

      if (!log) {
        throw new Error("Shoot log not found");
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
        throw new Error(
          "This equipment has already been marked as returned"
        );
      }

      const returnMap = new Map(input.items.map((r) => [r.equipmentId, r]));

      for (const item of log.items) {
        const ret = returnMap.get(item.equipmentId);
        if (ret) {
          await tx.shootLogItem.update({
            where: { id: item.id },
            data: {
              returnCondition: ret.returnCondition,
              returnNote: ret.returnNote?.trim() || null,
            },
          });
        }
      }

      return tx.shootLog.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
    });

    return serializeShootLog(updated);
  },
};
