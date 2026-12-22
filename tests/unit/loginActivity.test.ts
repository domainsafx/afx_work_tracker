import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseUserAgent } from "@/lib/userAgent";
import { can } from "@/utils/permissions";
import {
  recordLoginActivity,
  getLoginSummary,
  getLoginHistory,
} from "@/services/loginActivityService";

const { mockPrisma } = vi.hoisted(() => {
  const client: any = {
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    loginActivity: {
      findFirst: vi.fn(),
      create: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (arg: any) => {
      if (Array.isArray(arg)) return Promise.all(arg);
      return arg(client);
    }),
  };
  return { mockPrisma: client };
});

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
  default: mockPrisma,
}));

const EMP_1 = "11111111-1111-4111-8111-111111111101";
const ADM_1 = "22222222-2222-4222-8222-222222222201";
const ADM_2 = "22222222-2222-4222-8222-222222222202";
const SA_1 = "33333333-3333-4333-8333-333333333301";
const ACT_1 = "44444444-4444-4444-8444-444444444401";

describe("Employee Login Tracking System", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.loginActivity.groupBy.mockResolvedValue([]);
  });

  describe("User-Agent Parsing (lib/userAgent.ts)", () => {
    it("should correctly parse Chrome on Windows 10/11 desktop", () => {
      const ua =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
      const result = parseUserAgent(ua);
      expect(result.browser).toBe("Chrome 124");
      expect(result.os).toBe("Windows 10/11");
      expect(result.device).toBe("desktop");
    });

    it("should correctly parse Safari on iPhone (mobile)", () => {
      const ua =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4.1 Mobile/15E148 Safari/604.1";
      const result = parseUserAgent(ua);
      expect(result.browser).toBe("Safari 17");
      expect(result.os).toBe("iOS 17.4.1");
      expect(result.device).toBe("mobile");
    });

    it("should correctly parse Chrome on iPad (tablet)", () => {
      const ua =
        "Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1";
      const result = parseUserAgent(ua);
      expect(result.device).toBe("tablet");
      expect(result.os).toBe("iOS 16.6");
    });

    it("should correctly parse Edge on Windows", () => {
      const ua =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.2478.80";
      const result = parseUserAgent(ua);
      expect(result.browser).toBe("Edge 124");
      expect(result.os).toBe("Windows 10/11");
      expect(result.device).toBe("desktop");
    });

    it("should return Unknown for null or empty strings", () => {
      expect(parseUserAgent(null)).toEqual({
        browser: "Unknown",
        os: "Unknown",
        device: "unknown",
      });
      expect(parseUserAgent("")).toEqual({
        browser: "Unknown",
        os: "Unknown",
        device: "unknown",
      });
    });
  });

  describe("RBAC Permissions (VIEW_LOGIN_ACTIVITY)", () => {
    it("SUPER_ADMIN should have login activity viewing permissions", () => {
      expect(can("SUPER_ADMIN", "VIEW_LOGIN_ACTIVITY")).toBe(true);
    });

    it("ADMIN should have login activity viewing permissions", () => {
      expect(can("ADMIN", "VIEW_LOGIN_ACTIVITY")).toBe(true);
    });

    it("EMPLOYEE should NOT have login activity viewing permissions", () => {
      expect(can("EMPLOYEE", "VIEW_LOGIN_ACTIVITY")).toBe(false);
    });

    it("undefined role should NOT have login activity viewing permissions", () => {
      expect(can(undefined, "VIEW_LOGIN_ACTIVITY")).toBe(false);
    });
  });

  describe("Activity Recording Service (recordLoginActivity)", () => {
    const mockUser = {
      id: EMP_1,
      name: "John Doe",
      email: "john@avanflix.com",
      role: "EMPLOYEE",
      employeeId: "AF-007",
      department: "Editing",
      isActive: true,
    };

    it("should record a successful login and update User.lastLoginAt", async () => {
      mockPrisma.user.findUnique.mockResolvedValue(mockUser);
      mockPrisma.loginActivity.findFirst.mockResolvedValue(null);

      const now = new Date();
      const fakeCreated = {
        id: ACT_1,
        userId: mockUser.id,
        userName: mockUser.name,
        userEmail: mockUser.email,
        userRole: mockUser.role,
        employeeId: mockUser.employeeId,
        department: mockUser.department,
        status: "SUCCESS",
        browser: "Chrome 124",
        os: "Windows 10/11",
        device: "desktop",
        ipAddress: "192.168.1.50",
        userAgent: "Chrome",
        loginAt: now,
      };

      mockPrisma.loginActivity.create.mockResolvedValue(fakeCreated);
      mockPrisma.user.update.mockResolvedValue({ ...mockUser, lastLoginAt: now });

      const result = await recordLoginActivity({
        userId: mockUser.id,
        ipAddress: "192.168.1.50",
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      });

      expect(result).toBeDefined();
      expect(mockPrisma.loginActivity.create).toHaveBeenCalledTimes(1);
      expect(mockPrisma.loginActivity.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userName: "John Doe",
          userEmail: "john@avanflix.com",
          userRole: "EMPLOYEE",
          status: "SUCCESS",
          browser: "Chrome 124",
          os: "Windows 10/11",
          device: "desktop",
          ipAddress: "192.168.1.50",
        }),
      });
      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: mockUser.id },
        data: expect.objectContaining({ lastLoginAt: expect.any(Date) }),
      });
    });

    it("should prevent duplicate records within 3-second deduplication window", async () => {
      mockPrisma.user.findUnique.mockResolvedValue(mockUser);
      mockPrisma.loginActivity.findFirst.mockResolvedValue({
        id: ACT_1,
        userId: mockUser.id,
        userName: mockUser.name,
        userEmail: mockUser.email,
        userRole: mockUser.role,
        status: "SUCCESS",
        loginAt: new Date(),
      });

      const result = await recordLoginActivity({
        userId: mockUser.id,
        ipAddress: "192.168.1.50",
      });

      expect(result?._id).toBe(ACT_1);
      expect(mockPrisma.loginActivity.create).not.toHaveBeenCalled();
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it("should return null and avoid recording for inactive users", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        ...mockUser,
        isActive: false,
      });

      const result = await recordLoginActivity({
        userId: mockUser.id,
      });

      expect(result).toBeNull();
      expect(mockPrisma.loginActivity.create).not.toHaveBeenCalled();
    });
  });

  describe("Login Summary & Role Scoping (getLoginSummary)", () => {
    it("ADMIN should be strictly scoped to EMPLOYEE role", async () => {
      mockPrisma.user.findMany.mockResolvedValue([]);
      mockPrisma.user.count.mockResolvedValue(0);
      mockPrisma.loginActivity.count.mockResolvedValue(0);
      mockPrisma.loginActivity.groupBy.mockResolvedValue([]);

      await getLoginSummary({
        requestingUserRole: "ADMIN",
        requestingUserId: ADM_1,
      });

      expect(mockPrisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ role: "EMPLOYEE" }),
        })
      );
    });

    it("SUPER_ADMIN should have global visibility across roles", async () => {
      mockPrisma.user.findMany.mockResolvedValue([]);
      mockPrisma.user.count.mockResolvedValue(0);
      mockPrisma.loginActivity.count.mockResolvedValue(0);
      mockPrisma.loginActivity.groupBy.mockResolvedValue([]);

      await getLoginSummary({
        requestingUserRole: "SUPER_ADMIN",
        requestingUserId: SA_1,
      });

      expect(mockPrisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} })
      );
    });

    it("EMPLOYEE requesting summary should throw FORBIDDEN", async () => {
      await expect(
        getLoginSummary({
          requestingUserRole: "EMPLOYEE",
          requestingUserId: EMP_1,
        })
      ).rejects.toThrow("FORBIDDEN");
    });
  });

  describe("Login History & Scoping (getLoginHistory)", () => {
    it("ADMIN viewing another ADMIN's login history should throw FORBIDDEN", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: ADM_2,
        role: "ADMIN",
        department: "Ops",
      });

      await expect(
        getLoginHistory({
          userId: ADM_2,
          requestingUserRole: "ADMIN",
          requestingUserId: ADM_1,
        })
      ).rejects.toThrow("FORBIDDEN");
    });

    it("ADMIN viewing an EMPLOYEE's login history should succeed", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: EMP_1,
        role: "EMPLOYEE",
        department: "Editing",
      });

      mockPrisma.loginActivity.findMany.mockResolvedValue([
        {
          id: ACT_1,
          userId: EMP_1,
          userName: "John",
          userEmail: "john@avanflix.com",
          userRole: "EMPLOYEE",
          employeeId: "EMP-001",
          department: "Editing",
          loginAt: new Date(),
          ipAddress: "127.0.0.1",
          userAgent: "Test",
          browser: "Chrome",
          os: "Windows",
          device: "desktop",
          status: "SUCCESS",
        },
      ]);
      mockPrisma.loginActivity.count.mockResolvedValue(1);

      const result = await getLoginHistory({
        userId: EMP_1,
        requestingUserRole: "ADMIN",
        requestingUserId: ADM_1,
      });

      expect(result.items.length).toBe(1);
      expect(result.items[0].userName).toBe("John");
    });

    it("EMPLOYEE requesting history should throw FORBIDDEN", async () => {
      await expect(
        getLoginHistory({
          requestingUserRole: "EMPLOYEE",
          requestingUserId: EMP_1,
        })
      ).rejects.toThrow("FORBIDDEN");
    });
  });
});
