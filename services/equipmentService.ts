import { prisma } from "@/lib/prisma";
import { isValidUuid, withMongoId, type TxClient } from "@/lib/prisma-helpers";
import { getISTDateKey, getISTDayBoundsInUTC } from "@/lib/timezone";
import type { EquipmentCategory } from "@/generated/prisma/enums";

export interface ShootBookingWindowInput {
  shootDate?: string;
  endDate?: string;
  startAt?: string | Date;
  endAt?: string | Date;
}

export interface ResolvedShootBookingWindow {
  startAt: Date;
  endAt: Date;
  shootDateKey: string;
}

function serializeEquipment(row: any) {
  return {
    ...withMongoId(row),
    createdBy: row.createdById,
  };
}

/**
 * Resolves a half-open [startAt, endAt) UTC booking window using Asia/Kolkata (IST)
 * for date-only inputs, or validates explicit startAt/endAt timestamps.
 */
export function resolveShootBookingWindow(
  input: ShootBookingWindowInput = {}
): ResolvedShootBookingWindow {
  const hasStartAt =
    input.startAt !== undefined &&
    input.startAt !== null &&
    String(input.startAt).trim() !== "";
  const hasEndAt =
    input.endAt !== undefined &&
    input.endAt !== null &&
    String(input.endAt).trim() !== "";

  if (hasStartAt || hasEndAt) {
    if (!hasStartAt || !hasEndAt) {
      throw new Error("Both startAt and endAt are required when specifying timestamps");
    }
    const startAt =
      input.startAt instanceof Date ? input.startAt : new Date(String(input.startAt));
    const endAt =
      input.endAt instanceof Date ? input.endAt : new Date(String(input.endAt));
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
      throw new Error("Invalid shoot startAt or endAt timestamp");
    }
    if (endAt.getTime() <= startAt.getTime()) {
      throw new Error("Shoot endAt must be after startAt");
    }
    return {
      startAt,
      endAt,
      shootDateKey: getISTDateKey(startAt),
    };
  }

  if (input.shootDate && input.shootDate.trim() !== "") {
    const startBounds = getISTDayBoundsInUTC(input.shootDate.trim());
    const endInput =
      input.endDate && input.endDate.trim() !== ""
        ? input.endDate.trim()
        : input.shootDate.trim();
    const endBounds = getISTDayBoundsInUTC(endInput);

    if (endBounds.endUtcExclusive.getTime() <= startBounds.startUtc.getTime()) {
      throw new Error("Shoot end date must be on or after start date");
    }

    return {
      startAt: startBounds.startUtc,
      endAt: endBounds.endUtcExclusive,
      shootDateKey: startBounds.dateKey,
    };
  }

  const today = getISTDayBoundsInUTC();
  return {
    startAt: today.startUtc,
    endAt: today.endUtcExclusive,
    shootDateKey: today.dateKey,
  };
}

/**
 * Computes the peak concurrent reserved quantity across [windowStart, windowEnd)
 * using a sweep-line over clipped half-open intervals.
 * End events are processed before start events at identical timestamps so
 * contiguous bookings [a, b) and [b, c) do not overlap.
 */
export function computePeakConcurrentReserved(
  intervals: Array<{ startAt: Date; endAt: Date; quantity: number }>,
  windowStart: Date,
  windowEnd: Date
): number {
  const wStart = windowStart.getTime();
  const wEnd = windowEnd.getTime();
  if (wEnd <= wStart || intervals.length === 0) return 0;

  const events: Array<{ time: number; delta: number }> = [];
  for (const item of intervals) {
    if (item.quantity <= 0) continue;
    const s = Math.max(wStart, item.startAt.getTime());
    const e = Math.min(wEnd, item.endAt.getTime());
    if (s < e) {
      events.push({ time: s, delta: item.quantity });
      events.push({ time: e, delta: -item.quantity });
    }
  }

  if (events.length === 0) return 0;

  events.sort((a, b) => (a.time !== b.time ? a.time - b.time : a.delta - b.delta));

  let current = 0;
  let peak = 0;
  for (const ev of events) {
    current += ev.delta;
    if (current > peak) peak = current;
  }
  return peak;
}

/**
 * Computes quantities permanently or temporarily unavailable due to DAMAGED,
 * MISSING, or short-returned items on RETURNED (non-cancelled) shoot logs.
 */
export async function getDamagedOrMissingQuantities(
  equipmentIds?: string[],
  tx?: TxClient
): Promise<Map<string, number>> {
  const client = tx ?? prisma;
  const validIds = equipmentIds?.filter(isValidUuid);
  if (equipmentIds && (!validIds || validIds.length === 0)) {
    return new Map();
  }

  const rows = await client.shootLogItem.findMany({
    where: {
      ...(validIds ? { equipmentId: { in: validIds } } : {}),
      shootLog: {
        status: "RETURNED",
        cancelledAt: null,
      },
      OR: [
        { returnCondition: { in: ["DAMAGED", "MISSING"] } },
        { returnedQuantity: { not: null } },
      ],
    },
    select: {
      equipmentId: true,
      quantity: true,
      returnedQuantity: true,
      returnCondition: true,
    },
  });

  const totals = new Map<string, number>();
  for (const row of rows) {
    let unavailable = 0;
    if (row.returnCondition === "DAMAGED") {
      unavailable = row.quantity;
    } else if (row.returnCondition === "MISSING") {
      const returned = row.returnedQuantity ?? 0;
      unavailable = Math.max(0, row.quantity - returned);
    } else if (row.returnedQuantity !== null && row.returnedQuantity !== undefined) {
      unavailable = Math.max(0, row.quantity - row.returnedQuantity);
    }

    if (unavailable > 0) {
      totals.set(row.equipmentId, (totals.get(row.equipmentId) ?? 0) + unavailable);
    }
  }

  return totals;
}

/**
 * Computes peak concurrent reserved quantities for each equipment item within
 * the half-open [window.startAt, window.endAt) booking interval, independent of
 * physical return-log status. Cancelled bookings are excluded.
 */
export async function getReservedQuantitiesForWindow(
  window: { startAt: Date; endAt: Date },
  options?: { equipmentIds?: string[]; excludeShootId?: string },
  tx?: TxClient
): Promise<Map<string, number>> {
  const client = tx ?? prisma;
  const validIds = options?.equipmentIds?.filter(isValidUuid);
  if (options?.equipmentIds && (!validIds || validIds.length === 0)) {
    return new Map();
  }

  const excludeId =
    options?.excludeShootId && isValidUuid(options.excludeShootId)
      ? options.excludeShootId
      : undefined;

  const rows = await client.shootLogItem.findMany({
    where: {
      ...(validIds ? { equipmentId: { in: validIds } } : {}),
      shootLog: {
        cancelledAt: null,
        startAt: { lt: window.endAt },
        endAt: { gt: window.startAt },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    },
    select: {
      equipmentId: true,
      quantity: true,
      shootLog: {
        select: {
          startAt: true,
          endAt: true,
        },
      },
    },
  });

  const byEquipment = new Map<
    string,
    Array<{ startAt: Date; endAt: Date; quantity: number }>
  >();

  for (const row of rows) {
    if (!row.shootLog) continue;
    let list = byEquipment.get(row.equipmentId);
    if (!list) {
      list = [];
      byEquipment.set(row.equipmentId, list);
    }
    list.push({
      startAt: row.shootLog.startAt,
      endAt: row.shootLog.endAt,
      quantity: row.quantity,
    });
  }

  const peakMap = new Map<string, number>();
  for (const [equipmentId, intervals] of byEquipment.entries()) {
    const peak = computePeakConcurrentReserved(
      intervals,
      window.startAt,
      window.endAt
    );
    if (peak > 0) peakMap.set(equipmentId, peak);
  }
  return peakMap;
}

/**
 * Legacy helper retained for backward compatibility: returns quantities on
 * physical logs still in status "OUT" (pending return).
 */
export async function getOutstandingQuantities(
  tx?: TxClient
): Promise<Map<string, number>> {
  const client = tx ?? prisma;
  const rows = await client.shootLogItem.groupBy({
    by: ["equipmentId"],
    where: {
      shootLog: {
        status: "OUT",
        cancelledAt: null,
      },
    },
    _sum: {
      quantity: true,
    },
  });

  return new Map(rows.map((r) => [r.equipmentId, r._sum.quantity ?? 0]));
}

export const equipmentService = {
  /**
   * Active items by default — pass includeInactive for the management view.
   * Each item is annotated with `availableQuantity` for the requested booking
   * window (defaulting to the current IST calendar day) and `usableQuantity`
   * (after deducting damaged/missing units).
   */
  async list(
    includeInactive = false,
    windowOptions?: ShootBookingWindowInput & { excludeShootId?: string }
  ) {
    const window = resolveShootBookingWindow(windowOptions);
    const where = includeInactive ? {} : { isActive: true };
    const [items, reserved, damagedOrMissing] = await Promise.all([
      prisma.equipment.findMany({
        where,
        orderBy: [{ category: "asc" }, { name: "asc" }],
      }),
      getReservedQuantitiesForWindow(window, {
        excludeShootId: windowOptions?.excludeShootId,
      }),
      getDamagedOrMissingQuantities(),
    ]);

    return items.map((item) => {
      const damagedOrMissingQuantity = damagedOrMissing.get(item.id) ?? 0;
      const usableQuantity = Math.max(
        0,
        item.totalQuantity - damagedOrMissingQuantity
      );
      const reservedQuantity = reserved.get(item.id) ?? 0;
      return {
        ...serializeEquipment(item),
        damagedOrMissingQuantity,
        usableQuantity,
        availableQuantity: Math.max(0, usableQuantity - reservedQuantity),
      };
    });
  },

  async create(input: {
    name: string;
    category: string;
    code?: string;
    notes?: string;
    totalQuantity?: number;
    createdBy: string;
    createdByName: string;
  }) {
    const item = await prisma.equipment.create({
      data: {
        name: input.name.trim(),
        category: (input.category || "OTHER") as EquipmentCategory,
        code: input.code?.trim() || null,
        notes: input.notes?.trim() || null,
        totalQuantity: input.totalQuantity ?? 1,
        createdById: input.createdBy,
        createdByName: input.createdByName,
      },
    });
    return serializeEquipment(item);
  },

  async update(
    id: string,
    input: Partial<{
      name: string;
      category: string;
      code: string;
      notes: string;
      totalQuantity: number;
      isActive: boolean;
    }>
  ) {
    if (!isValidUuid(id)) return null;
    const data: Record<string, unknown> = {};
    if (input.name !== undefined) data.name = input.name.trim();
    if (input.category !== undefined) {
      data.category = input.category as EquipmentCategory;
    }
    if (input.code !== undefined) data.code = input.code?.trim() || null;
    if (input.notes !== undefined) data.notes = input.notes?.trim() || null;
    if (input.totalQuantity !== undefined) data.totalQuantity = input.totalQuantity;
    if (input.isActive !== undefined) data.isActive = input.isActive;

    try {
      const updated = await prisma.equipment.update({ where: { id }, data });
      return serializeEquipment(updated);
    } catch {
      return null;
    }
  },

  async delete(id: string) {
    if (!isValidUuid(id)) return null;
    try {
      const deleted = await prisma.equipment.delete({ where: { id } });
      return serializeEquipment(deleted);
    } catch {
      return null;
    }
  },

  async findByIds(ids: string[], tx?: TxClient) {
    const validIds = ids.filter((id) => isValidUuid(id));
    if (validIds.length === 0) return [];
    const client = tx ?? prisma;
    const rows = await client.equipment.findMany({
      where: { id: { in: validIds } },
    });
    return rows.map(serializeEquipment);
  },
};
