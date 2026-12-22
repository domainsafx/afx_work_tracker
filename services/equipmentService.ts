import { prisma } from "@/lib/prisma";
import { isValidUuid, withMongoId, type TxClient } from "@/lib/prisma-helpers";
import type { EquipmentCategory } from "@/generated/prisma/enums";

function serializeEquipment(row: any) {
  return {
    ...withMongoId(row),
    createdBy: row.createdById,
  };
}

/** How much of each equipment item is currently checked out (status "OUT"), keyed by equipment id. */
export async function getOutstandingQuantities(
  tx?: TxClient
): Promise<Map<string, number>> {
  const client = tx ?? prisma;
  const rows = await client.shootLogItem.groupBy({
    by: ["equipmentId"],
    where: {
      shootLog: {
        status: "OUT",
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
   * Each item is annotated with `availableQuantity`.
   */
  async list(includeInactive = false) {
    const where = includeInactive ? {} : { isActive: true };
    const [items, outstanding] = await Promise.all([
      prisma.equipment.findMany({
        where,
        orderBy: [{ category: "asc" }, { name: "asc" }],
      }),
      getOutstandingQuantities(),
    ]);

    return items.map((item) => ({
      ...serializeEquipment(item),
      availableQuantity: Math.max(
        0,
        item.totalQuantity - (outstanding.get(item.id) ?? 0)
      ),
    }));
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
