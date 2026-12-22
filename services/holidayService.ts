import { prisma } from "@/lib/prisma";
import { isValidUuid, withMongoId } from "@/lib/prisma-helpers";

function serializeHoliday(row: any) {
  return {
    ...withMongoId(row),
    createdBy: row.createdById,
  };
}

export const holidayService = {
  /**
   * All holidays, optionally scoped to a year (and month) for calendar rendering.
   */
  async list(options: { year?: number; month?: number } = {}) {
    const where: Record<string, unknown> = {};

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

    const rows = await prisma.holiday.findMany({
      where,
      orderBy: { date: "asc" },
    });
    return rows.map(serializeHoliday);
  },

  async create(input: {
    title: string;
    date: string;
    description?: string;
    type?: "PUBLIC" | "OPTIONAL";
    createdBy: string;
    createdByName: string;
  }) {
    const [y, m, d] = input.date.split("-").map(Number);
    const holiday = await prisma.holiday.create({
      data: {
        title: input.title.trim(),
        date: new Date(Date.UTC(y, m - 1, d)),
        description: input.description?.trim() || null,
        type: input.type ?? "PUBLIC",
        createdById: input.createdBy,
        createdByName: input.createdByName,
      },
    });
    return serializeHoliday(holiday);
  },

  async delete(id: string) {
    if (!isValidUuid(id)) return null;
    try {
      const deleted = await prisma.holiday.delete({ where: { id } });
      return serializeHoliday(deleted);
    } catch {
      return null;
    }
  },
};
