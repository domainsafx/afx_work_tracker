import { prisma } from "@/lib/prisma";
import {
  isUniqueConstraintError,
  isValidUuid,
  withMongoId,
} from "@/lib/prisma-helpers";
import {
  resolveShootBookingWindow,
  type ShootBookingWindowInput,
} from "@/services/equipmentService";

export class DopCategoryConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DopCategoryConflictError";
  }
}

export class DopCategoryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DopCategoryValidationError";
  }
}

export class DopCategoryNotFoundError extends Error {
  constructor(message = "DOP category not found") {
    super(message);
    this.name = "DopCategoryNotFoundError";
  }
}

function serializeDopCategory(row: any) {
  return {
    ...withMongoId(row),
    ...(row._count
      ? {
          userCount: row._count.userDopCategories ?? 0,
          assignmentCount: row._count.shootAssignments ?? 0,
        }
      : {}),
  };
}

export const dopCategoryService = {
  async list(includeInactive = false) {
    const rows = await prisma.dopCategory.findMany({
      where: includeInactive ? {} : { isActive: true },
      include: {
        _count: {
          select: {
            userDopCategories: true,
            shootAssignments: true,
          },
        },
      },
      orderBy: [{ name: "asc" }],
    });
    return rows.map(serializeDopCategory);
  },

  async create(input: {
    name: string;
    code: string;
    description?: string;
    isActive?: boolean;
  }) {
    const code = input.code.trim().toUpperCase();
    try {
      const created = await prisma.dopCategory.create({
        data: {
          name: input.name.trim(),
          code,
          description: input.description?.trim() || null,
          isActive: input.isActive ?? true,
        },
      });
      return serializeDopCategory(created);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new DopCategoryConflictError(
          `DOP category code "${code}" already exists`
        );
      }
      throw err;
    }
  },

  async update(
    id: string,
    input: Partial<{
      name: string;
      code: string;
      description: string;
      isActive: boolean;
    }>
  ) {
    if (!isValidUuid(id)) {
      throw new DopCategoryNotFoundError();
    }

    const existing = await prisma.dopCategory.findUnique({ where: { id } });
    if (!existing) {
      throw new DopCategoryNotFoundError();
    }

    const data: Record<string, unknown> = {};
    if (input.name !== undefined) data.name = input.name.trim();
    if (input.code !== undefined) data.code = input.code.trim().toUpperCase();
    if (input.description !== undefined) {
      data.description = input.description.trim() || null;
    }
    if (input.isActive !== undefined) data.isActive = input.isActive;

    try {
      const updated = await prisma.dopCategory.update({ where: { id }, data });
      return serializeDopCategory(updated);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new DopCategoryConflictError(
          `DOP category code "${String(data.code)}" already exists`
        );
      }
      throw err;
    }
  },

  async delete(id: string) {
    if (!isValidUuid(id)) {
      throw new DopCategoryNotFoundError();
    }

    const existing = await prisma.dopCategory.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            userDopCategories: true,
            shootAssignments: true,
          },
        },
      },
    });
    if (!existing) {
      throw new DopCategoryNotFoundError();
    }

    if (
      existing._count.userDopCategories > 0 ||
      existing._count.shootAssignments > 0
    ) {
      throw new DopCategoryConflictError(
        "Cannot delete a DOP category assigned to employees or shoots. Deactivate it instead."
      );
    }

    const deleted = await prisma.dopCategory.delete({ where: { id } });
    return serializeDopCategory(deleted);
  },

  async getUserCategories(userId: string) {
    if (!isValidUuid(userId)) {
      throw new DopCategoryNotFoundError("Employee not found");
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, isActive: true },
    });
    if (!user) {
      throw new DopCategoryNotFoundError("Employee not found");
    }

    const mappings = await prisma.userDopCategory.findMany({
      where: { userId },
      include: { dopCategory: true },
      orderBy: { dopCategory: { name: "asc" } },
    });

    return mappings.map((m) => ({
      ...serializeDopCategory(m.dopCategory),
      assignedAt: m.createdAt,
    }));
  },

  async setUserCategories(userId: string, categoryIds: string[]) {
    if (!isValidUuid(userId)) {
      throw new DopCategoryNotFoundError("Employee not found");
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, isActive: true },
    });
    if (!user) {
      throw new DopCategoryNotFoundError("Employee not found");
    }

    const uniqueIds = Array.from(new Set(categoryIds));
    if (uniqueIds.length > 0 && !user.isActive) {
      throw new DopCategoryValidationError(
        "Cannot assign DOP categories to an inactive employee"
      );
    }

    if (uniqueIds.some((id) => !isValidUuid(id))) {
      throw new DopCategoryValidationError("Invalid DOP category ID");
    }

    if (uniqueIds.length > 0) {
      const categories = await prisma.dopCategory.findMany({
        where: { id: { in: uniqueIds } },
        select: { id: true, isActive: true, name: true },
      });
      if (categories.length !== uniqueIds.length) {
        throw new DopCategoryNotFoundError("One or more DOP categories were not found");
      }
      const inactive = categories.find((c) => !c.isActive);
      if (inactive) {
        throw new DopCategoryValidationError(
          `DOP category "${inactive.name}" is inactive and cannot be newly assigned`
        );
      }
    }

    await prisma.$transaction(async (tx) => {
      if (uniqueIds.length === 0) {
        await tx.userDopCategory.deleteMany({ where: { userId } });
        return;
      }

      await tx.userDopCategory.deleteMany({
        where: {
          userId,
          dopCategoryId: { notIn: uniqueIds },
        },
      });

      await tx.userDopCategory.createMany({
        data: uniqueIds.map((dopCategoryId) => ({
          userId,
          dopCategoryId,
        })),
        skipDuplicates: true,
      });
    });

    return this.getUserCategories(userId);
  },

  async addUserCategory(userId: string, dopCategoryId: string) {
    if (!isValidUuid(userId)) {
      throw new DopCategoryNotFoundError("Employee not found");
    }
    if (!isValidUuid(dopCategoryId)) {
      throw new DopCategoryNotFoundError("DOP category not found");
    }

    const [user, category] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, isActive: true },
      }),
      prisma.dopCategory.findUnique({
        where: { id: dopCategoryId },
        select: { id: true, name: true, isActive: true },
      }),
    ]);

    if (!user) throw new DopCategoryNotFoundError("Employee not found");
    if (!user.isActive) {
      throw new DopCategoryValidationError(
        "Cannot assign DOP categories to an inactive employee"
      );
    }
    if (!category) throw new DopCategoryNotFoundError("DOP category not found");
    if (!category.isActive) {
      throw new DopCategoryValidationError(
        `DOP category "${category.name}" is inactive`
      );
    }

    try {
      await prisma.userDopCategory.create({
        data: { userId, dopCategoryId },
      });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new DopCategoryConflictError(
          "Employee is already assigned to this DOP category"
        );
      }
      throw err;
    }

    return this.getUserCategories(userId);
  },

  async removeUserCategory(userId: string, dopCategoryId: string) {
    if (!isValidUuid(userId) || !isValidUuid(dopCategoryId)) {
      throw new DopCategoryNotFoundError("Mapping not found");
    }

    const deleted = await prisma.userDopCategory.deleteMany({
      where: { userId, dopCategoryId },
    });
    if (deleted.count === 0) {
      throw new DopCategoryNotFoundError("DOP category assignment not found");
    }

    return this.getUserCategories(userId);
  },

  async listUsersByCategory(dopCategoryId: string, includeInactiveUsers = false) {
    if (!isValidUuid(dopCategoryId)) {
      throw new DopCategoryNotFoundError();
    }
    const category = await prisma.dopCategory.findUnique({
      where: { id: dopCategoryId },
      select: { id: true, name: true, code: true, isActive: true },
    });
    if (!category) throw new DopCategoryNotFoundError();

    const mappings = await prisma.userDopCategory.findMany({
      where: {
        dopCategoryId,
        ...(includeInactiveUsers ? {} : { user: { isActive: true } }),
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            department: true,
            designation: true,
            isActive: true,
          },
        },
      },
      orderBy: { user: { name: "asc" } },
    });

    return {
      category: serializeDopCategory(category),
      users: mappings.map((m) => ({
        ...withMongoId(m.user),
        assignedAt: m.createdAt,
      })),
    };
  },

  /**
   * Returns active employees eligible for the requested [startAt, endAt)
   * window and optional DOP category filter(s), annotating any overlapping
   * non-cancelled shoot conflicts.
   */
  async findEligibleCrew(
    input: ShootBookingWindowInput & {
      dopCategoryIds?: string[];
      excludeShootId?: string;
      includeAdminDetails?: boolean;
    }
  ) {
    const includeAdminDetails = input.includeAdminDetails ?? true;
    const window = resolveShootBookingWindow(input);
    const filterIds = Array.from(
      new Set((input.dopCategoryIds ?? []).filter(isValidUuid))
    );
    if (input.dopCategoryIds && input.dopCategoryIds.length > 0 && filterIds.length === 0) {
      throw new DopCategoryValidationError("Invalid DOP category ID filter");
    }

    const excludeId =
      input.excludeShootId && isValidUuid(input.excludeShootId)
        ? input.excludeShootId
        : undefined;

    const candidates = await prisma.user.findMany({
      where: {
        isActive: true,
        ...(filterIds.length > 0
          ? {
              dopCategories: {
                some: {
                  dopCategoryId: { in: filterIds },
                  dopCategory: { isActive: true },
                },
              },
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        department: true,
        designation: true,
        dopCategories: {
          where: { dopCategory: { isActive: true } },
          include: { dopCategory: true },
        },
      },
      orderBy: { name: "asc" },
    });

    if (candidates.length === 0) {
      return {
        window: {
          startAt: window.startAt.toISOString(),
          endAt: window.endAt.toISOString(),
          shootDateKey: window.shootDateKey,
        },
        items: [],
      };
    }

    const candidateIds = candidates.map((u) => u.id);
    const overlappingAssignments = await prisma.shootAssignment.findMany({
      where: {
        userId: { in: candidateIds },
        shootLog: {
          cancelledAt: null,
          startAt: { lt: window.endAt },
          endAt: { gt: window.startAt },
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
      },
      select: {
        userId: true,
        shootLog: {
          select: {
            id: true,
            shootTitle: true,
            startAt: true,
            endAt: true,
          },
        },
      },
    });

    const conflictsByUser = new Map<
      string,
      Array<{ id: string; shootTitle: string; startAt: Date; endAt: Date }>
    >();
    for (const row of overlappingAssignments) {
      const list = conflictsByUser.get(row.userId) ?? [];
      list.push(row.shootLog);
      conflictsByUser.set(row.userId, list);
    }

    return {
      window: {
        startAt: window.startAt.toISOString(),
        endAt: window.endAt.toISOString(),
        shootDateKey: window.shootDateKey,
      },
      items: candidates.map((u) => {
        const conflicts = conflictsByUser.get(u.id) ?? [];
        const base = {
          _id: u.id,
          id: u.id,
          name: u.name,
          role: u.role,
          department: u.department ?? undefined,
          dopCategories: u.dopCategories.map((m) => serializeDopCategory(m.dopCategory)),
          hasConflict: conflicts.length > 0,
          isEligible: conflicts.length === 0,
        };

        if (!includeAdminDetails) {
          return base;
        }

        return {
          ...base,
          email: u.email,
          designation: u.designation ?? undefined,
          conflictingShoots: conflicts,
        };
      }),
    };
  },
};
