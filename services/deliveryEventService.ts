import { prisma } from "@/lib/prisma";
import { isValidUuid, withMongoId } from "@/lib/prisma-helpers";

function serializeDeliveryEvent(row: any) {
  return {
    ...withMongoId(row),
    client: row.clientId,
    createdBy: row.createdById,
  };
}

export const deliveryEventService = {
  async list(clientId: string, options: { year?: number; month?: number } = {}) {
    if (!isValidUuid(clientId)) return [];

    const where: Record<string, unknown> = { clientId };

    if (options.year) {
      const month = options.month ? options.month - 1 : 0;
      const start = options.month
        ? new Date(Date.UTC(options.year, month, 1))
        : new Date(Date.UTC(options.year, 0, 1));
      const end = options.month
        ? new Date(Date.UTC(options.year, month + 1, 1))
        : new Date(Date.UTC(options.year + 1, 0, 1));
      where.date = { gte: start, lt: end };
    }

    const rows = await prisma.deliveryEvent.findMany({
      where,
      orderBy: { date: "asc" },
    });
    return rows.map(serializeDeliveryEvent);
  },

  async findById(id: string) {
    if (!isValidUuid(id)) return null;
    const row = await prisma.deliveryEvent.findUnique({ where: { id } });
    return row ? serializeDeliveryEvent(row) : null;
  },

  async create(input: {
    client: string;
    title: string;
    date: string;
    description?: string;
    createdBy: string;
    createdByName: string;
  }) {
    const [y, m, d] = input.date.split("-").map(Number);
    const event = await prisma.deliveryEvent.create({
      data: {
        clientId: input.client,
        title: input.title.trim(),
        date: new Date(Date.UTC(y, m - 1, d)),
        description: input.description?.trim() || null,
        createdById: input.createdBy,
        createdByName: input.createdByName,
      },
    });
    return serializeDeliveryEvent(event);
  },

  async update(
    id: string,
    input: Partial<{ title: string; date: string; description: string }>
  ) {
    if (!isValidUuid(id)) return null;

    const data: Record<string, unknown> = {};
    if (input.title !== undefined) data.title = input.title.trim();
    if (input.description !== undefined) {
      data.description = input.description?.trim() || null;
    }
    if (input.date) {
      const [y, m, d] = input.date.split("-").map(Number);
      data.date = new Date(Date.UTC(y, m - 1, d));
    }

    try {
      const updated = await prisma.deliveryEvent.update({ where: { id }, data });
      return serializeDeliveryEvent(updated);
    } catch {
      return null;
    }
  },

  async delete(id: string) {
    if (!isValidUuid(id)) return null;
    try {
      const deleted = await prisma.deliveryEvent.delete({ where: { id } });
      return serializeDeliveryEvent(deleted);
    } catch {
      return null;
    }
  },
};
