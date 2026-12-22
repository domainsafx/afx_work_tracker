import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { isValidUuid, serializeUser, withMongoId } from "@/lib/prisma-helpers";
import type { UserRole } from "@/types";
import { reconciliationService } from "./reconciliationService";

export interface UserQueryOptions {
  search?: string;
  department?: string;
  role?: UserRole | UserRole[];
  isActive?: boolean;
  page?: number;
  limit?: number;
  availabilityStatus?: "ACTIVE" | "ON_LEAVE" | "INACTIVE";
}

/**
 * Generates the next employee ID (e.g. EMP-0001).
 */
async function getNextEmployeeId() {
  const users = await prisma.user.findMany({
    where: { employeeId: { not: null } },
    select: { employeeId: true },
  });

  let max = 0;

  for (const user of users) {
    if (!user.employeeId) continue;

    const number = parseInt(user.employeeId.replace("EMP-", ""), 10);
    if (!Number.isNaN(number) && number > max) {
      max = number;
    }
  }

  return `EMP-${String(max + 1).padStart(4, "0")}`;
}

/**
 * Reconciles leave windows via the reconciliation service.
 * Separated from ordinary read paths for optimal database performance.
 */
async function reconcileLeaveWindows() {
  return reconciliationService.reconcileLeaveWindows();
}

/**
 * Repository-style data access layer for Users using Prisma 7.
 */
export const userService = {
  reconcileLeaveWindows,

  async list(options: UserQueryOptions = {}) {
    const {
      search,
      department,
      role,
      isActive,
      availabilityStatus,
      page = 1,
      limit = 20,
    } = options;

    const where: any = {};

    if (department) where.department = department;
    if (role) where.role = Array.isArray(role) ? { in: role } : role;
    if (typeof isActive === "boolean") where.isActive = isActive;
    if (availabilityStatus) where.availabilityStatus = availabilityStatus;

    if (search && search.trim()) {
      const s = search.trim();
      where.OR = [
        { name: { contains: s, mode: "insensitive" } },
        { firstName: { contains: s, mode: "insensitive" } },
        { lastName: { contains: s, mode: "insensitive" } },
        { email: { contains: s, mode: "insensitive" } },
        { department: { contains: s, mode: "insensitive" } },
        { employeeId: { contains: s, mode: "insensitive" } },
      ];
    }

    const safePage = Math.max(1, page);
    const safeLimit = Math.max(1, limit);
    const skip = (safePage - 1) * safeLimit;

    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: safeLimit,
      }),
      prisma.user.count({ where }),
    ]);

    return {
      items: rows.map((u) => serializeUser(u)!),
      total,
      page: safePage,
      limit: safeLimit,
    };
  },

  async findById(id: string) {
    if (!isValidUuid(id)) return null;
    const row = await prisma.user.findUnique({ where: { id } });
    return serializeUser(row);
  },

  async findByEmail(email: string) {
    const row = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
    });
    return serializeUser(row);
  },

  async create(input: {
    firstName?: string;
    lastName?: string;
    name?: string;
    email: string;
    password: string;
    role: UserRole;
    department?: string;
    designation?: string;
    joiningDate?: string;
    endDate?: string;
    employeeId?: string;
    phone?: string;
    whatsappOptIn?: boolean;
  }) {
    const email = input.email.toLowerCase().trim();
    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing) {
      throw new Error("A user with this email already exists");
    }

    const passwordHash = await bcrypt.hash(input.password, 10);
    const employeeId = input.employeeId?.trim() || (await getNextEmployeeId());

    const fullName =
      input.name?.trim() ||
      [input.firstName?.trim(), input.lastName?.trim()].filter(Boolean).join(" ") ||
      "Employee";

    const user = await prisma.user.create({
      data: {
        name: fullName,
        firstName: input.firstName?.trim() || null,
        lastName: input.lastName?.trim() || null,
        email,
        passwordHash,
        role: input.role,
        department: input.department?.trim() || null,
        designation: input.designation?.trim() || null,
        joiningDate: input.joiningDate ? new Date(input.joiningDate) : null,
        endDate: input.endDate ? new Date(input.endDate) : null,
        employeeId,
        isActive: true,
        phone: input.phone?.trim() || null,
        whatsappOptIn: input.whatsappOptIn ?? true,
        availabilityStatus: "ACTIVE",
        availability: "AVAILABLE",
        leaveFrom: null,
        leaveTo: null,
        leaveReason: "",
      },
    });

    return serializeUser(user)!;
  },

  async updateContactInfo(
    id: string,
    input: { phone?: string; whatsappOptIn?: boolean }
  ) {
    if (!isValidUuid(id)) return null;

    const data: Record<string, unknown> = {};
    if (input.phone !== undefined) data.phone = input.phone?.trim() || null;
    if (input.whatsappOptIn !== undefined) data.whatsappOptIn = input.whatsappOptIn;

    try {
      const updated = await prisma.user.update({ where: { id }, data });
      return serializeUser(updated);
    } catch {
      return null;
    }
  },

  async setActive(id: string, isActive: boolean) {
    if (!isValidUuid(id)) return null;

    try {
      const updated = await prisma.user.update({
        where: { id },
        data: {
          isActive,
          ...(isActive
            ? {}
            : { availabilityStatus: "INACTIVE", availability: "INACTIVE" }),
        },
      });
      return serializeUser(updated);
    } catch {
      return null;
    }
  },

  async updateAvailability(input: {
    userId: string;
    availabilityStatus:
      | "ACTIVE"
      | "ON_LEAVE"
      | "WFH"
      | "HALF_DAY"
      | "INACTIVE";
    leaveFrom?: string;
    leaveTo?: string;
    leaveReason?: string;
    updatedBy?: string;
  }) {
    if (!isValidUuid(input.userId)) return null;

    const mappedStatus: "ACTIVE" | "ON_LEAVE" | "INACTIVE" =
      input.availabilityStatus === "ON_LEAVE"
        ? "ON_LEAVE"
        : input.availabilityStatus === "INACTIVE"
          ? "INACTIVE"
          : "ACTIVE";

    const mappedType:
      | "AVAILABLE"
      | "ON_LEAVE"
      | "WFH"
      | "HALF_DAY"
      | "INACTIVE" =
      input.availabilityStatus === "ACTIVE" ? "AVAILABLE" : input.availabilityStatus;

    const data: Record<string, unknown> = {
      availabilityStatus: mappedStatus,
      availability: mappedType,
    };

    if (input.availabilityStatus === "ON_LEAVE") {
      data.leaveFrom = input.leaveFrom ? new Date(input.leaveFrom) : null;
      data.leaveTo = input.leaveTo ? new Date(input.leaveTo) : null;
      data.leaveReason = input.leaveReason ?? "";
    } else {
      data.leaveFrom = null;
      data.leaveTo = null;
      data.leaveReason = "";
    }

    try {
      const updated = await prisma.user.update({
        where: { id: input.userId },
        data,
      });
      return serializeUser(updated);
    } catch {
      return null;
    }
  },

  async update(
    id: string,
    input: {
      firstName?: string;
      lastName?: string;
      name?: string;
      email?: string;
      department?: string;
      designation?: string;
      joiningDate?: string;
      endDate?: string | null;
      phone?: string;
      whatsappOptIn?: boolean;
      role?: UserRole;
      isActive?: boolean;
    }
  ) {
    if (!isValidUuid(id)) return null;

    const existingUser = await prisma.user.findUnique({ where: { id } });
    if (!existingUser) return null;

    const data: Record<string, unknown> = {};

    if (input.firstName !== undefined) data.firstName = input.firstName.trim();
    if (input.lastName !== undefined) data.lastName = input.lastName.trim();

    if (input.firstName !== undefined || input.lastName !== undefined) {
      const fn =
        input.firstName !== undefined
          ? input.firstName.trim()
          : existingUser.firstName ?? "";
      const ln =
        input.lastName !== undefined
          ? input.lastName.trim()
          : existingUser.lastName ?? "";
      data.name =
        [fn, ln].filter(Boolean).join(" ") ||
        input.name ||
        existingUser.name ||
        "Employee";
    } else if (input.name !== undefined) {
      data.name = input.name.trim();
    }

    if (input.email !== undefined) {
      const normalizedEmail = input.email.toLowerCase().trim();
      const dup = await prisma.user.findFirst({
        where: { email: normalizedEmail, NOT: { id } },
        select: { id: true },
      });
      if (dup) throw new Error("A user with this email already exists");
      data.email = normalizedEmail;
    }

    if (input.department !== undefined) {
      data.department = input.department.trim() || null;
    }
    if (input.designation !== undefined) {
      data.designation = input.designation.trim() || null;
    }
    if (input.joiningDate !== undefined) {
      data.joiningDate = input.joiningDate ? new Date(input.joiningDate) : null;
    }
    if (input.endDate !== undefined) {
      data.endDate = input.endDate ? new Date(input.endDate) : null;
    }
    if (input.phone !== undefined) data.phone = input.phone.trim() || null;
    if (input.whatsappOptIn !== undefined) {
      data.whatsappOptIn = input.whatsappOptIn;
    }
    if (input.role !== undefined) data.role = input.role;
    if (input.isActive !== undefined) data.isActive = input.isActive;

    const updated = await prisma.user.update({ where: { id }, data });
    return serializeUser(updated);
  },

  async delete(id: string) {
    if (!isValidUuid(id)) return null;
    try {
      const deleted = await prisma.user.delete({ where: { id } });
      return serializeUser(deleted);
    } catch {
      return null;
    }
  },

  /**
   * All active Admin + Super Admin users.
   */
  async listAdmins() {
    const rows = await prisma.user.findMany({
      where: {
        role: { in: ["ADMIN", "SUPER_ADMIN"] },
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        department: true,
      },
      orderBy: { name: "asc" },
    });
    return rows.map(withMongoId);
  },
};
