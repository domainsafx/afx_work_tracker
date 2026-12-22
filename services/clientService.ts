import { prisma } from "@/lib/prisma";
import { isValidUuid, withMongoId } from "@/lib/prisma-helpers";

function serializeClient(row: any) {
  return {
    ...withMongoId(row),
    createdBy: row.createdById,
  };
}

export const clientService = {
  async list(includeInactive = false) {
    const where = includeInactive ? {} : { isActive: true };
    const rows = await prisma.client.findMany({
      where,
      orderBy: { name: "asc" },
    });
    return rows.map(serializeClient);
  },

  async findById(id: string) {
    if (!isValidUuid(id)) return null;
    const row = await prisma.client.findUnique({ where: { id } });
    return row ? serializeClient(row) : null;
  },

  async create(input: {
    name: string;
    description?: string;
    deckLink?: string;
    deliverablesLink?: string;
    contentLink?: string;
    mouLink?: string;
    createdBy: string;
    createdByName: string;
  }) {
    const trimmedName = input.name.trim();
    const existing = await prisma.client.findUnique({
      where: { name: trimmedName },
      select: { id: true },
    });
    if (existing) throw new Error("A client with this name already exists");

    const client = await prisma.client.create({
      data: {
        name: trimmedName,
        description: input.description?.trim() || null,
        deckLink: input.deckLink?.trim() || null,
        deliverablesLink: input.deliverablesLink?.trim() || null,
        contentLink: input.contentLink?.trim() || null,
        mouLink: input.mouLink?.trim() || null,
        createdById: input.createdBy,
        createdByName: input.createdByName,
      },
    });
    return serializeClient(client);
  },

  async update(
    id: string,
    input: Partial<{
      name: string;
      description: string;
      isActive: boolean;
      deckLink: string;
      deliverablesLink: string;
      contentLink: string;
      mouLink: string;
    }>
  ) {
    if (!isValidUuid(id)) return null;
    const data: Record<string, unknown> = {};
    if (input.name !== undefined) data.name = input.name.trim();
    if (input.description !== undefined) {
      data.description = input.description?.trim() || null;
    }
    if (input.isActive !== undefined) data.isActive = input.isActive;
    if (input.deckLink !== undefined) data.deckLink = input.deckLink?.trim() || null;
    if (input.deliverablesLink !== undefined) {
      data.deliverablesLink = input.deliverablesLink?.trim() || null;
    }
    if (input.contentLink !== undefined) {
      data.contentLink = input.contentLink?.trim() || null;
    }
    if (input.mouLink !== undefined) data.mouLink = input.mouLink?.trim() || null;

    try {
      const updated = await prisma.client.update({ where: { id }, data });
      return serializeClient(updated);
    } catch {
      return null;
    }
  },

  async delete(id: string) {
    if (!isValidUuid(id)) return null;
    try {
      const deleted = await prisma.client.delete({ where: { id } });
      return serializeClient(deleted);
    } catch {
      return null;
    }
  },
};
