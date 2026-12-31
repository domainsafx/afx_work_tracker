import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
} from "vitest";
import crypto from "crypto";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { getISTTodayDateKey } from "@/lib/timezone";

const rawTestUrl = process.env.TEST_DATABASE_URL?.trim() ?? "";

function isSafeTestDatabase(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const db = decodeURIComponent(parsed.pathname.replace(/^\/+/, "")).toLowerCase();
    const user = decodeURIComponent(parsed.username).toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if (!/(^|[_-])test([_-]|$)/.test(db)) return false;
    if (/supabase|avanflix_work_tracker|community[_-]?ott|production/.test(`${host}/${user}/${db}`)) {
      return false;
    }
    return host === "127.0.0.1" || host === "localhost";
  } catch {
    return false;
  }
}

const hasSafeTestDb = isSafeTestDatabase(rawTestUrl);

describe.skipIf(!hasSafeTestDb)(
  "PostgreSQL Integration: Leave Approval, Cross-Month Calendar & WorkLog Restrictions",
  () => {
    let pool: Pool;
    let testPrisma: PrismaClient;
    let leaveService: typeof import("@/services/leaveService").leaveService;
    let workLogService: typeof import("@/services/workLogServices").workLogService;
    let correctionRequestService: typeof import("@/services/correctionRequestService").correctionRequestService;

    const originalDatabaseUrl = process.env.DATABASE_URL;
    const runId = crypto.randomUUID().slice(0, 8);
    let adminId = "";
    let empId = "";

    beforeAll(async () => {
      process.env.DATABASE_URL = rawTestUrl;
      pool = new Pool({ connectionString: rawTestUrl, max: 10 });
      testPrisma = new PrismaClient({ adapter: new PrismaPg(pool) });
      globalThis._prismaPgPool = pool;
      globalThis._prismaClient = testPrisma;

      ({ leaveService } = await import("@/services/leaveService"));
      ({ workLogService } = await import("@/services/workLogServices"));
      ({ correctionRequestService } = await import("@/services/correctionRequestService"));

      const [admin, emp] = await Promise.all([
        testPrisma.user.create({
          data: {
            name: `Leave PG Admin ${runId}`,
            email: `leave_pg_admin_${runId}@example.com`,
            passwordHash: "hash",
            role: "SUPER_ADMIN",
            department: "Management",
            isActive: true,
          },
        }),
        testPrisma.user.create({
          data: {
            name: `Leave PG Emp ${runId}`,
            email: `leave_pg_emp_${runId}@example.com`,
            passwordHash: "hash",
            role: "EMPLOYEE",
            department: "Camera",
            isActive: true,
          },
        }),
      ]);
      adminId = admin.id;
      empId = emp.id;
    });

    beforeEach(async () => {
      await testPrisma.workLogCorrectionRequest.deleteMany({
        where: { employeeId: empId },
      });
      await testPrisma.workLog.deleteMany({
        where: { employeeId: empId },
      });
      await testPrisma.leaveRequest.deleteMany({
        where: { requestedById: empId },
      });
      await testPrisma.attendance.deleteMany({
        where: { employeeId: empId },
      });
    });

    afterAll(async () => {
      if (testPrisma) {
        await testPrisma.workLogCorrectionRequest
          .deleteMany({ where: { employeeId: empId } })
          .catch(() => { });
        await testPrisma.workLog
          .deleteMany({ where: { employeeId: empId } })
          .catch(() => { });
        await testPrisma.leaveRequest
          .deleteMany({ where: { requestedById: empId } })
          .catch(() => { });
        await testPrisma.attendance
          .deleteMany({ where: { employeeId: empId } })
          .catch(() => { });
        await testPrisma.user
          .deleteMany({ where: { id: { in: [adminId, empId] } } })
          .catch(() => { });
        await testPrisma.$disconnect().catch(() => { });
      }
      if (pool) await pool.end().catch(() => { });
      globalThis._prismaClient = undefined;
      globalThis._prismaPgPool = undefined;
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
    });

    it("supports leave creation, approval, cross-month/cross-year calendar mapping, and blocks worklog + correction submissions", async () => {
      const todayKey = getISTTodayDateKey();

      // 1. Cross-month & cross-year leave request: 2026-12-30 -> 2027-01-02
      const crossYearReq = await leaveService.create({
        leaveFrom: "2026-12-30",
        leaveTo: "2027-01-02",
        reason: "Year-end break",
        requester: {
          id: empId,
          name: `Leave PG Emp ${runId}`,
          role: "EMPLOYEE",
          department: "Camera",
        },
      });
      expect(crossYearReq.status).toBe("PENDING");

      const approvedCross = await leaveService.decide(
        crossYearReq.id,
        "APPROVED",
        { id: adminId, name: `Leave PG Admin ${runId}` }
      );
      expect(approvedCross?.status).toBe("APPROVED");

      // Verify December 2026 & January 2027 calendar mapping
      const decCal = await workLogService.monthly(empId, 2026, 12);
      const decLeaveDates = decCal.days.filter((d) => d.leave !== null).map((d) => d.date);
      expect(decLeaveDates).toEqual(["2026-12-30", "2026-12-31"]);

      const janCal = await workLogService.monthly(empId, 2027, 1);
      const janLeaveDates = janCal.days.filter((d) => d.leave !== null).map((d) => d.date);
      expect(janLeaveDates).toEqual(["2027-01-01", "2027-01-02"]);

      // 2. Approved leave covering today blocks Work Log creation
      const todayLeave = await leaveService.create({
        leaveFrom: todayKey,
        leaveTo: todayKey,
        reason: "Medical leave today",
        requester: {
          id: empId,
          name: `Leave PG Emp ${runId}`,
          role: "EMPLOYEE",
          department: "Camera",
        },
      });
      await leaveService.decide(todayLeave.id, "APPROVED", {
        id: adminId,
        name: `Leave PG Admin ${runId}`,
      });

      await expect(
        workLogService.createDailyWorkLog({
          employee: empId,
          summary: "Should be blocked on approved leave",
        })
      ).rejects.toThrow(/approved leave/i);

      // 3. Approved leave on a past weekday (2026-12-30, Wednesday) blocks Correction Request
      await expect(
        correctionRequestService.createRequest(
          {
            date: "2026-12-30",
            reason: "Forgot worklog",
            workPerformed: "Edited footage",
          },
          { id: empId, role: "EMPLOYEE" }
        )
      ).rejects.toThrow(/approved leave/i);
    });

    it("preserves normal Work Log & calendar rules when a leave request is rejected, and blocks updating an existing Work Log once leave is approved", async () => {
      const todayKey = getISTTodayDateKey();

      // 1. Rejected leave must not appear on calendar or block Work Log creation
      const rejectedReq = await leaveService.create({
        leaveFrom: todayKey,
        leaveTo: todayKey,
        reason: "Optional day off",
        requester: {
          id: empId,
          name: `Leave PG Emp ${runId}`,
          role: "EMPLOYEE",
          department: "Camera",
        },
      });
      const rejected = await leaveService.decide(rejectedReq.id, "REJECTED", {
        id: adminId,
        name: `Leave PG Admin ${runId}`,
      });
      expect(rejected?.status).toBe("REJECTED");

      const createdLog = await workLogService.createDailyWorkLog({
        employee: empId,
        summary: "Logged after rejection",
      });

      if (!createdLog) {
        throw new Error("Expected Work Log to be created, but received null.");
      }

      expect(createdLog._id).toBeTruthy();

      // 2. If a leave is subsequently approved for today, updating that existing Work Log is blocked
      const approvedReq = await leaveService.create({
        leaveFrom: todayKey,
        leaveTo: todayKey,
        reason: "Urgent leave",
        requester: {
          id: empId,
          name: `Leave PG Emp ${runId}`,
          role: "EMPLOYEE",
          department: "Camera",
        },
      });
      await leaveService.decide(approvedReq.id, "APPROVED", {
        id: adminId,
        name: `Leave PG Admin ${runId}`,
      });

      await expect(
        workLogService.update(String(createdLog._id), {
          summary: "Update should fail on approved leave",
        })
      ).rejects.toThrow(/approved leave/i);
    });
  }
);
