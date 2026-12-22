import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isValidUuid } from "@/lib/prisma-helpers";
import { parseUserAgent } from "@/lib/userAgent";
import { getISTDayBoundsInUTC } from "@/lib/timezone";
import type { DeviceType } from "@/generated/prisma/enums";
import type { UserRole, ILoginActivity } from "@/types";

export interface RecordLoginParams {
  userId: string;
  ipAddress?: string;
  userAgent?: string;
  loginAt?: Date;
}

export interface LoginSummaryFilters {
  search?: string;
  department?: string;
  role?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
  requestingUserRole: UserRole;
  requestingUserId: string;
}

export interface LoginHistoryFilters {
  userId?: string;
  search?: string;
  department?: string;
  role?: string;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
  requestingUserRole: UserRole;
  requestingUserId: string;
}

function serializeLoginActivity(a: any): ILoginActivity {
  return {
    _id: a.id,
    user: a.userId ?? "",
    userName: a.userName,
    userEmail: a.userEmail,
    userRole: a.userRole,
    employeeId: a.employeeId || undefined,
    department: a.department || undefined,
    loginAt: a.loginAt,
    ipAddress: a.ipAddress,
    userAgent: a.userAgent,
    browser: a.browser,
    os: a.os,
    device: a.device,
    status: a.status,
  };
}

/**
 * Record a successful login activity event in PostgreSQL.
 * Enforces a 3-second deduplication guard and atomically updates `lastLoginAt`.
 */
export async function recordLoginActivity(
  params: RecordLoginParams
): Promise<ILoginActivity | null> {
  if (!isValidUuid(params.userId)) return null;

  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      employeeId: true,
      department: true,
      isActive: true,
    },
  });

  if (!user || !user.isActive) {
    return null;
  }

  const loginTime = params.loginAt || new Date();
  const threeSecondsAgo = new Date(loginTime.getTime() - 3000);

  const recent = await prisma.loginActivity.findFirst({
    where: {
      userId: user.id,
      loginAt: { gte: threeSecondsAgo },
    },
    orderBy: { loginAt: "desc" },
  });

  if (recent) {
    return serializeLoginActivity(recent);
  }

  const { browser, os, device } = parseUserAgent(params.userAgent);

  const [activity] = await prisma.$transaction([
    prisma.loginActivity.create({
      data: {
        userId: user.id,
        userName: user.name,
        userEmail: user.email.toLowerCase(),
        userRole: user.role,
        employeeId: user.employeeId || null,
        department: user.department || null,
        loginAt: loginTime,
        ipAddress: params.ipAddress || "Unknown",
        userAgent: params.userAgent || "Unknown",
        browser,
        os,
        device: (device || "unknown") as DeviceType,
        status: "SUCCESS",
      },
    }),
    prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: loginTime },
    }),
  ]);

  return serializeLoginActivity(activity);
}

/**
 * Get aggregated employee login activity summary with pagination and role-based scoping.
 */
export async function getLoginSummary(filters: LoginSummaryFilters) {
  const {
    search,
    department,
    role,
    startDate,
    endDate,
    page = 1,
    limit = 20,
    requestingUserRole,
  } = filters;

  if (
    requestingUserRole !== "SUPER_ADMIN" &&
    requestingUserRole !== "ADMIN"
  ) {
    throw new Error("FORBIDDEN");
  }

  const userWhere: any = {};

  if (requestingUserRole === "ADMIN") {
    userWhere.role = "EMPLOYEE";
  } else if (role && ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"].includes(role)) {
    userWhere.role = role;
  }

  if (department && department !== "ALL") {
    userWhere.department = department;
  }

  if (search && search.trim()) {
    const s = search.trim();
    userWhere.OR = [
      { name: { contains: s, mode: "insensitive" } },
      { employeeId: { contains: s, mode: "insensitive" } },
      { email: { contains: s, mode: "insensitive" } },
    ];
  }

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const skip = (safePage - 1) * safeLimit;

  const [users, totalUsers] = await Promise.all([
    prisma.user.findMany({
      where: userWhere,
      select: {
        id: true,
        name: true,
        email: true,
        employeeId: true,
        department: true,
        role: true,
        lastLoginAt: true,
        isActive: true,
      },
      orderBy: { name: "asc" },
      skip,
      take: safeLimit,
    }),
    prisma.user.count({ where: userWhere }),
  ]);

  const dateFilter: Record<string, Date> = {};
  if (startDate) {
    dateFilter.gte = getISTDayBoundsInUTC(startDate).startUtc;
  }
  if (endDate) {
    dateFilter.lte = getISTDayBoundsInUTC(endDate).endUtcInclusive;
  }
  const hasDateFilter = Boolean(startDate || endDate);

  const userIds = users.map((u) => u.id);
  const validUserIds = userIds.filter(isValidUuid);

  const [latestPerUser, countGroups] = await Promise.all([
    validUserIds.length > 0
      ? prisma.$queryRaw<Array<any>>`
          SELECT DISTINCT ON ("userId")
            "id", "userId", "loginAt", "ipAddress", "browser", "os", "device", "status"
          FROM "login_activities"
          WHERE "userId" IN (${Prisma.join(
            validUserIds.map((id) => Prisma.sql`${id}::uuid`)
          )})
          ORDER BY "userId", "loginAt" DESC
        `
      : Promise.resolve([]),
    validUserIds.length > 0
      ? prisma.loginActivity.groupBy({
          by: ["userId"],
          where: {
            userId: { in: validUserIds },
            ...(hasDateFilter ? { loginAt: dateFilter } : {}),
          },
          _count: { _all: true },
        })
      : Promise.resolve([]),
  ]);

  const latestMap = new Map(latestPerUser.map((l) => [l.userId, l]));
  const countMap = new Map(
    countGroups.map((g) => [g.userId, g._count._all])
  );

  const items = users.map((u) => {
    const latestLogin = latestMap.get(u.id);
    const totalLogins = countMap.get(u.id) ?? 0;

    return {
      user: {
        _id: u.id,
        name: u.name,
        email: u.email,
        employeeId: u.employeeId || null,
        department: u.department || null,
        role: u.role,
        lastLoginAt: u.lastLoginAt || null,
        isActive: u.isActive,
      },
      latestLogin: latestLogin
        ? {
            _id: latestLogin.id,
            loginAt: latestLogin.loginAt,
            ipAddress: latestLogin.ipAddress,
            browser: latestLogin.browser,
            os: latestLogin.os,
            device: latestLogin.device,
            status: latestLogin.status,
          }
        : null,
      totalLogins,
    };
  });

  const activityScopeWhere: any = {};
  if (requestingUserRole === "ADMIN") {
    activityScopeWhere.userRole = "EMPLOYEE";
  }
  if (hasDateFilter) {
    activityScopeWhere.loginAt = dateFilter;
  }

  const [totalActivitiesCount, activeUsersGroups] = await Promise.all([
    prisma.loginActivity.count({ where: activityScopeWhere }),
    prisma.loginActivity.groupBy({
      by: ["userId"],
      where: {
        ...activityScopeWhere,
        userId: { not: null },
      },
    }),
  ]);

  return {
    items,
    pagination: {
      total: totalUsers,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(totalUsers / safeLimit) || 1,
    },
    stats: {
      totalLogins: totalActivitiesCount,
      activeUsersCount: activeUsersGroups.length,
      totalEmployees: totalUsers,
    },
  };
}

/**
 * Get detailed paginated login activity history with role-based scoping.
 */
export async function getLoginHistory(filters: LoginHistoryFilters) {
  const {
    userId,
    search,
    department,
    role,
    startDate,
    endDate,
    page = 1,
    limit = 20,
    requestingUserRole,
  } = filters;

  if (
    requestingUserRole !== "SUPER_ADMIN" &&
    requestingUserRole !== "ADMIN"
  ) {
    throw new Error("FORBIDDEN");
  }

  const where: any = {};

  if (userId) {
    if (!isValidUuid(userId)) {
      throw new Error("USER_NOT_FOUND");
    }
    const targetUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, department: true },
    });
    if (!targetUser) {
      throw new Error("USER_NOT_FOUND");
    }
    if (requestingUserRole === "ADMIN" && targetUser.role !== "EMPLOYEE") {
      throw new Error("FORBIDDEN");
    }
    where.userId = userId;
  } else {
    if (requestingUserRole === "ADMIN") {
      where.userRole = "EMPLOYEE";
    } else if (role && ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"].includes(role)) {
      where.userRole = role;
    }
  }

  if (department && department !== "ALL") {
    where.department = department;
  }

  if (search && search.trim()) {
    const s = search.trim();
    where.OR = [
      { userName: { contains: s, mode: "insensitive" } },
      { employeeId: { contains: s, mode: "insensitive" } },
      { userEmail: { contains: s, mode: "insensitive" } },
      { ipAddress: { contains: s, mode: "insensitive" } },
    ];
  }

  if (startDate || endDate) {
    where.loginAt = {};
    if (startDate) {
      where.loginAt.gte = getISTDayBoundsInUTC(startDate).startUtc;
    }
    if (endDate) {
      where.loginAt.lte = getISTDayBoundsInUTC(endDate).endUtcInclusive;
    }
  }

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const skip = (safePage - 1) * safeLimit;

  const [activities, total] = await Promise.all([
    prisma.loginActivity.findMany({
      where,
      orderBy: { loginAt: "desc" },
      skip,
      take: safeLimit,
    }),
    prisma.loginActivity.count({ where }),
  ]);

  return {
    items: activities.map((a) => ({
      _id: a.id,
      user: a.userId ?? null,
      userName: a.userName,
      userEmail: a.userEmail,
      userRole: a.userRole,
      employeeId: a.employeeId || null,
      department: a.department || null,
      loginAt: a.loginAt,
      ipAddress: a.ipAddress,
      userAgent: a.userAgent,
      browser: a.browser,
      os: a.os,
      device: a.device,
      status: a.status,
    })),
    pagination: {
      total,
      page: safePage,
      limit: safeLimit,
      totalPages: Math.ceil(total / safeLimit) || 1,
    },
  };
}
