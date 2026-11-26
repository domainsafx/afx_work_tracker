import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseUserAgent } from "@/lib/userAgent";
import { can } from "@/utils/permissions";
import {
  recordLoginActivity,
  getLoginSummary,
  getLoginHistory,
} from "@/services/loginActivityService";

// Mock DB connection
vi.mock("@/lib/db", () => ({
  connectDB: vi.fn().mockResolvedValue(true),
}));

// Mock User and LoginActivity models
vi.mock("@/models/User", () => ({
  default: {
    findById: vi.fn(),
    findByIdAndUpdate: vi.fn(),
    find: vi.fn(),
    countDocuments: vi.fn(),
  },
}));

vi.mock("@/models/LoginActivity", () => ({
  default: {
    create: vi.fn(),
    findOne: vi.fn(),
    find: vi.fn(),
    countDocuments: vi.fn(),
    distinct: vi.fn(),
  },
}));

import User from "@/models/User";
import LoginActivity from "@/models/LoginActivity";

describe("Employee Login Tracking System", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
      _id: "emp-101",
      name: "John Doe",
      email: "john@avanflix.com",
      role: "EMPLOYEE",
      employeeId: "AF-007",
      department: "Editing",
      isActive: true,
    };

    it("should record a successful login and update User.lastLoginAt", async () => {
      vi.mocked(User.findById).mockReturnValue({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue(mockUser),
        }),
      } as any);

      // No recent login activity (not a duplicate)
      vi.mocked(LoginActivity.findOne).mockReturnValue({
        lean: vi.fn().mockResolvedValue(null),
      } as any);

      const fakeCreatedDoc = {
        _id: "act-1",
        user: mockUser._id,
        userName: mockUser.name,
        userEmail: mockUser.email,
        userRole: mockUser.role,
        employeeId: mockUser.employeeId,
        department: mockUser.department,
        status: "SUCCESS",
        loginAt: new Date(),
        toObject: () => fakeCreatedDoc,
      };

      vi.mocked(LoginActivity.create).mockResolvedValue(fakeCreatedDoc as any);
      vi.mocked(User.findByIdAndUpdate).mockResolvedValue({} as any);

      const result = await recordLoginActivity({
        userId: mockUser._id,
        ipAddress: "192.168.1.50",
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      });

      expect(result).toBeDefined();
      expect(LoginActivity.create).toHaveBeenCalledTimes(1);
      expect(LoginActivity.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userName: "John Doe",
          userEmail: "john@avanflix.com",
          userRole: "EMPLOYEE",
          status: "SUCCESS",
          browser: "Chrome 124",
          os: "Windows 10/11",
          device: "desktop",
          ipAddress: "192.168.1.50",
        })
      );
      expect(User.findByIdAndUpdate).toHaveBeenCalledTimes(1);
      expect(User.findByIdAndUpdate).toHaveBeenCalledWith(
        mockUser._id,
        expect.objectContaining({
          $set: expect.objectContaining({ lastLoginAt: expect.any(Date) }),
        })
      );
    });

    it("should prevent duplicate records within 3-second deduplication window", async () => {
      vi.mocked(User.findById).mockReturnValue({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue(mockUser),
        }),
      } as any);

      const existingRecentLogin = {
        _id: "act-existing",
        user: mockUser._id,
        status: "SUCCESS",
        loginAt: new Date(),
      };

      vi.mocked(LoginActivity.findOne).mockReturnValue({
        lean: vi.fn().mockResolvedValue(existingRecentLogin),
      } as any);

      const result = await recordLoginActivity({
        userId: mockUser._id,
        ipAddress: "192.168.1.50",
      });

      expect(result).toEqual(existingRecentLogin);
      expect(LoginActivity.create).not.toHaveBeenCalled();
      expect(User.findByIdAndUpdate).not.toHaveBeenCalled();
    });

    it("should return null and avoid recording for inactive users", async () => {
      vi.mocked(User.findById).mockReturnValue({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue({ ...mockUser, isActive: false }),
        }),
      } as any);

      const result = await recordLoginActivity({
        userId: mockUser._id,
      });

      expect(result).toBeNull();
      expect(LoginActivity.create).not.toHaveBeenCalled();
    });
  });

  describe("Login Summary & Role Scoping (getLoginSummary)", () => {
    it("ADMIN should be strictly scoped to EMPLOYEE role", async () => {
      const mockFind = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        sort: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([]),
      });
      vi.mocked(User.find).mockImplementation(mockFind as any);
      vi.mocked(User.countDocuments).mockResolvedValue(0);
      vi.mocked(LoginActivity.countDocuments).mockResolvedValue(0);
      vi.mocked(LoginActivity.distinct).mockResolvedValue([]);

      await getLoginSummary({
        requestingUserRole: "ADMIN",
        requestingUserId: "admin-1",
      });

      expect(User.find).toHaveBeenCalledWith(
        expect.objectContaining({
          role: "EMPLOYEE",
        })
      );
    });

    it("SUPER_ADMIN should have global visibility across roles", async () => {
      const mockFind = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        sort: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([]),
      });
      vi.mocked(User.find).mockImplementation(mockFind as any);
      vi.mocked(User.countDocuments).mockResolvedValue(0);
      vi.mocked(LoginActivity.countDocuments).mockResolvedValue(0);
      vi.mocked(LoginActivity.distinct).mockResolvedValue([]);

      await getLoginSummary({
        requestingUserRole: "SUPER_ADMIN",
        requestingUserId: "sa-1",
      });

      // Role is not constrained to EMPLOYEE for SUPER_ADMIN
      expect(User.find).toHaveBeenCalledWith({});
    });

    it("EMPLOYEE requesting summary should throw FORBIDDEN", async () => {
      await expect(
        getLoginSummary({
          requestingUserRole: "EMPLOYEE",
          requestingUserId: "emp-1",
        })
      ).rejects.toThrow("FORBIDDEN");
    });
  });

  describe("Login History & Scoping (getLoginHistory)", () => {
    it("ADMIN viewing another ADMIN's login history should throw FORBIDDEN", async () => {
      vi.mocked(User.findById).mockReturnValue({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue({ _id: "adm-2", role: "ADMIN" }),
        }),
      } as any);

      await expect(
        getLoginHistory({
          userId: "adm-2",
          requestingUserRole: "ADMIN",
          requestingUserId: "adm-1",
        })
      ).rejects.toThrow("FORBIDDEN");
    });

    it("ADMIN viewing an EMPLOYEE's login history should succeed", async () => {
      vi.mocked(User.findById).mockReturnValue({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockResolvedValue({ _id: "emp-1", role: "EMPLOYEE" }),
        }),
      } as any);

      vi.mocked(LoginActivity.find).mockReturnValue({
        sort: vi.fn().mockReturnThis(),
        skip: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        lean: vi.fn().mockResolvedValue([
          {
            _id: "act-1",
            user: "emp-1",
            userName: "John",
            userEmail: "john@avanflix.com",
            userRole: "EMPLOYEE",
            loginAt: new Date(),
            ipAddress: "127.0.0.1",
            userAgent: "Test",
            browser: "Chrome",
            os: "Windows",
            device: "desktop",
            status: "SUCCESS",
          },
        ]),
      } as any);
      vi.mocked(LoginActivity.countDocuments).mockResolvedValue(1);

      const result = await getLoginHistory({
        userId: "emp-1",
        requestingUserRole: "ADMIN",
        requestingUserId: "adm-1",
      });

      expect(result.items.length).toBe(1);
      expect(result.items[0].userName).toBe("John");
    });

    it("EMPLOYEE requesting history should throw FORBIDDEN", async () => {
      await expect(
        getLoginHistory({
          requestingUserRole: "EMPLOYEE",
          requestingUserId: "emp-1",
        })
      ).rejects.toThrow("FORBIDDEN");
    });
  });
});
