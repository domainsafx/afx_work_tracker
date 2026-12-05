import { connectDB } from "@/lib/db";
import User from "@/models/User";
import LoginActivity from "@/models/LoginActivity";
import { parseUserAgent } from "@/lib/userAgent";
import { getISTDayBoundsInUTC } from "@/lib/timezone";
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

/**
 * Record a successful login activity event.
 * Enforces a 3-second deduplication guard to eliminate duplicate triggers.
 * Updates the user's lastLoginAt timestamp.
 */
export async function recordLoginActivity(params: RecordLoginParams): Promise<ILoginActivity | null> {
  await connectDB();

  const user = await User.findById(params.userId).select("name email role employeeId department isActive").lean();
  if (!user || !user.isActive) {
    return null;
  }

  const loginTime = params.loginAt || new Date();

  // Deduplication guard: ignore duplicate calls for the same user within 3 seconds
  const threeSecondsAgo = new Date(loginTime.getTime() - 3000);
  const recent = await LoginActivity.findOne({
    user: user._id,
    loginAt: { $gte: threeSecondsAgo },
  }).lean();

  if (recent) {
    return recent as unknown as ILoginActivity;
  }

  const { browser, os, device } = parseUserAgent(params.userAgent);

  const activity = await LoginActivity.create({
    user: user._id,
    userName: user.name,
    userEmail: user.email.toLowerCase(),
    userRole: user.role,
    employeeId: user.employeeId || undefined,
    department: user.department || undefined,
    loginAt: loginTime,
    ipAddress: params.ipAddress || "Unknown",
    userAgent: params.userAgent || "Unknown",
    browser,
    os,
    device,
    status: "SUCCESS",
  });

  // Update user's lastLoginAt atomically
  await User.findByIdAndUpdate(user._id, {
    $set: { lastLoginAt: loginTime },
  });

  return (activity.toObject ? activity.toObject() : activity) as unknown as ILoginActivity;
}

/**
 * Get aggregated employee login activity summary with pagination and role-based scoping.
 * ADMIN can only view EMPLOYEE records.
 * SUPER_ADMIN has global visibility.
 */
export async function getLoginSummary(filters: LoginSummaryFilters) {
  await connectDB();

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

  if (requestingUserRole !== "SUPER_ADMIN" && requestingUserRole !== "ADMIN") {
    throw new Error("FORBIDDEN");
  }

  const userQuery: any = {};

  // Role scoping
  if (requestingUserRole === "ADMIN") {
    userQuery.role = "EMPLOYEE";
  } else if (role && ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"].includes(role)) {
    userQuery.role = role;
  }

  // Department filter
  if (department && department !== "ALL") {
    userQuery.department = department;
  }

  // Search filter
  if (search && search.trim()) {
    const s = search.trim();
    userQuery.$or = [
      { name: { $regex: s, $options: "i" } },
      { employeeId: { $regex: s, $options: "i" } },
      { email: { $regex: s, $options: "i" } },
    ];
  }

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const skip = (safePage - 1) * safeLimit;

  const [users, totalUsers] = await Promise.all([
    User.find(userQuery)
      .select("name email employeeId department role lastLoginAt isActive")
      .sort({ name: 1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    User.countDocuments(userQuery),
  ]);

  // IST Date filter for activity counts
  const dateMatch: any = {};
  if (startDate) {
    dateMatch.$gte = getISTDayBoundsInUTC(startDate).startUtc;
  }
  if (endDate) {
    dateMatch.$lte = getISTDayBoundsInUTC(endDate).endUtcInclusive;
  }
  const hasDateFilter = startDate || endDate;

  const items = await Promise.all(
    users.map(async (u) => {
      const [latestLogin, totalLogins] = await Promise.all([
        LoginActivity.findOne({ user: u._id }).sort({ loginAt: -1 }).lean(),
        LoginActivity.countDocuments({
          user: u._id,
          ...(hasDateFilter ? { loginAt: dateMatch } : {}),
        }),
      ]);

      return {
        user: {
          _id: u._id.toString(),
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
              _id: latestLogin._id.toString(),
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
    })
  );

  // Overall statistics for the monitoring view
  const activityScopeQuery: any = {};
  if (requestingUserRole === "ADMIN") {
    activityScopeQuery.userRole = "EMPLOYEE";
  }
  if (hasDateFilter) {
    activityScopeQuery.loginAt = dateMatch;
  }

  const [totalActivitiesCount, activeUsersList] = await Promise.all([
    LoginActivity.countDocuments(activityScopeQuery),
    LoginActivity.distinct("user", activityScopeQuery),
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
      activeUsersCount: activeUsersList.length,
      totalEmployees: totalUsers,
    },
  };
}

/**
 * Get detailed paginated login activity history with role-based scoping.
 */
export async function getLoginHistory(filters: LoginHistoryFilters) {
  await connectDB();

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

  if (requestingUserRole !== "SUPER_ADMIN" && requestingUserRole !== "ADMIN") {
    throw new Error("FORBIDDEN");
  }

  const query: any = {};

  // If viewing specific user history, verify permissions
  if (userId) {
    const targetUser = await User.findById(userId).select("role department").lean();
    if (!targetUser) {
      throw new Error("USER_NOT_FOUND");
    }
    if (requestingUserRole === "ADMIN" && targetUser.role !== "EMPLOYEE") {
      throw new Error("FORBIDDEN");
    }
    query.user = userId;
  } else {
    // Scoping for broad history view
    if (requestingUserRole === "ADMIN") {
      query.userRole = "EMPLOYEE";
    } else if (role && ["SUPER_ADMIN", "ADMIN", "EMPLOYEE"].includes(role)) {
      query.userRole = role;
    }
  }

  if (department && department !== "ALL") {
    query.department = department;
  }

  if (search && search.trim()) {
    const s = search.trim();
    query.$or = [
      { userName: { $regex: s, $options: "i" } },
      { employeeId: { $regex: s, $options: "i" } },
      { userEmail: { $regex: s, $options: "i" } },
      { ipAddress: { $regex: s, $options: "i" } },
    ];
  }

  if (startDate || endDate) {
    query.loginAt = {};
    if (startDate) {
      query.loginAt.$gte = getISTDayBoundsInUTC(startDate).startUtc;
    }
    if (endDate) {
      query.loginAt.$lte = getISTDayBoundsInUTC(endDate).endUtcInclusive;
    }
  }

  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  const skip = (safePage - 1) * safeLimit;

  const [activities, total] = await Promise.all([
    LoginActivity.find(query)
      .sort({ loginAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    LoginActivity.countDocuments(query),
  ]);

  return {
    items: activities.map((a) => ({
      _id: a._id.toString(),
      user: a.user.toString(),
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
