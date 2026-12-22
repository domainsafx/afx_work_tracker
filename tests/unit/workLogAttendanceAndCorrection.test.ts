import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import {
  getISTDateKey,
  getISTTodayDateKey,
  getISTYesterdayDateKey,
  getISTDayBoundsInUTC,
  isISTDayClosed,
  formatISTDateTime,
} from "@/lib/timezone";
import { canReviewCorrectionOf, can } from "@/utils/permissions";
import { workLogService } from "@/services/workLogServices";
import { attendanceService } from "@/services/attendanceService";
import { correctionRequestService } from "@/services/correctionRequestService";

const { mockPrisma } = vi.hoisted(() => {
  const client: any = {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    workLog: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      count: vi.fn(),
    },
    workLogTask: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    workLogActivity: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    leaveRequest: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    holiday: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    attendance: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
    },
    attendanceAuditLog: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
    workLogCorrectionRequest: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (arg: any) => {
      if (typeof arg === "function") return arg(client);
      if (Array.isArray(arg)) return Promise.all(arg);
      return null;
    }),
  };
  return { mockPrisma: client };
});

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
  default: mockPrisma,
}));

vi.mock("@/services/notificationService", () => ({
  notificationService: {
    create: vi.fn().mockResolvedValue({ _id: "notif-1" }),
  },
}));

import { notificationService } from "@/services/notificationService";

const EMP_1 = "11111111-1111-4111-8111-111111111101";
const EMP_2 = "11111111-1111-4111-8111-111111111102";
const EMP_3 = "11111111-1111-4111-8111-111111111103";
const EMP_4 = "11111111-1111-4111-8111-111111111104";
const ADM_1 = "22222222-2222-4222-8222-222222222201";
const SA_1 = "33333333-3333-4333-8333-333333333301";
const TASK_1 = "55555555-5555-4555-8555-555555555501";
const TASK_2 = "55555555-5555-4555-8555-555555555502";
const WL_1 = "66666666-6666-4666-8666-666666666601";
const WL_2 = "66666666-6666-4666-8666-666666666602";
const ATT_1 = "77777777-7777-4777-8777-777777777701";
const AUD_1 = "88888888-8888-4888-8888-888888888801";
const CORR_1 = "99999999-9999-4999-8999-999999999901";
const CORR_2 = "99999999-9999-4999-8999-999999999902";

describe("Worklog, Automatic Leave & Correction Request System", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    mockPrisma.workLogCorrectionRequest.groupBy.mockResolvedValue([]);
  });

  // =========================================================================
  // 16. IST date boundaries work correctly around midnight
  // =========================================================================
  describe("IST Timezone & Midnight Boundary Handling", () => {
    it("16a. Converts UTC instants around IST midnight accurately to IST dates", () => {
      const beforeIstMidnight = new Date("2026-12-04T18:29:59.999Z");
      expect(getISTDateKey(beforeIstMidnight)).toBe("2026-12-04");

      const atIstMidnight = new Date("2026-12-04T18:30:00.000Z");
      expect(getISTDateKey(atIstMidnight)).toBe("2026-12-05");
      expect(getISTTodayDateKey(atIstMidnight)).toBe("2026-12-05");
      expect(getISTYesterdayDateKey(atIstMidnight)).toBe("2026-12-04");

      const bounds = getISTDayBoundsInUTC("2026-12-05");
      expect(bounds.startUtc.toISOString()).toBe("2026-12-04T18:30:00.000Z");
      expect(bounds.endUtcInclusive.toISOString()).toBe("2026-12-05T18:29:59.999Z");
      expect(bounds.endUtcExclusive.toISOString()).toBe("2026-12-05T18:30:00.000Z");

      expect(isISTDayClosed("2026-12-04", beforeIstMidnight)).toBe(false);
      expect(isISTDayClosed("2026-12-04", atIstMidnight)).toBe(true);
      expect(isISTDayClosed("2026-12-05", atIstMidnight)).toBe(false);
    });

    it("16b. Formats UTC timestamps in Asia/Kolkata (IST) reliably", () => {
      const utcInstant = "2026-12-04T19:00:00.000Z";
      const formatted = formatISTDateTime(utcInstant);
      expect(formatted).toContain("05");
      expect(formatted).toContain("Dec");
      expect(formatted).toContain("12:30");
    });
  });

  // =========================================================================
  // 1, 2, 3. Daily Worklog Submission, Duplicate Prevention & Multiple Activities
  // =========================================================================
  describe("Daily Worklog Submission & One-Day IST Restriction", () => {
    const fixedNow = new Date("2026-12-05T12:00:00.000Z");

    it("1 & 3. Employee submits today's worklog with multiple activities and marks attendance PRESENT", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: EMP_1,
        name: "Asha Rao",
        employeeId: "EMP-0001",
        department: "Editing",
        isActive: true,
      });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.workLog.findFirst.mockResolvedValue(null);
      mockPrisma.attendance.findUnique.mockResolvedValue(null);
      mockPrisma.attendance.upsert.mockResolvedValue({
        id: ATT_1,
        status: "PRESENT",
      });
      mockPrisma.attendanceAuditLog.create.mockResolvedValue({ id: AUD_1 });
      mockPrisma.workLog.create.mockResolvedValue({
        id: WL_1,
        employeeId: EMP_1,
        date: new Date("2026-12-05T00:00:00.000Z"),
        dateKey: "2026-12-05",
        summary: "Cut trailer v2\nColor grade reel",
        source: "MANUAL",
        submittedAt: fixedNow,
        lastUpdatedAt: fixedNow,
        employee: { id: EMP_1, name: "Asha Rao", employeeId: "EMP-0001" },
        tasks: [{ taskId: TASK_1 }, { taskId: TASK_2 }],
        activities: [
          { title: "Cut trailer v2", description: "", taskId: TASK_1, status: "COMPLETED", sortOrder: 0 },
          { title: "Color grade reel", description: "", taskId: TASK_2, status: "WORKING", sortOrder: 1 },
        ],
      });

      const saved = await workLogService.createDailyWorkLog(
        {
          employee: EMP_1,
          activities: [
            { title: "Cut trailer v2", status: "COMPLETED", task: TASK_1 },
            { title: "Color grade reel", status: "WORKING", task: TASK_2 },
          ],
          tasks: [TASK_1],
        },
        fixedNow
      );

      expect(saved).toBeDefined();
      expect(saved!.activities).toHaveLength(2);
      expect(saved!.tasks).toEqual([TASK_1, TASK_2]);
      expect(mockPrisma.workLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            employeeId: EMP_1,
            dateKey: "2026-12-05",
            source: "MANUAL",
            tasks: {
              createMany: {
                data: [{ taskId: TASK_1 }, { taskId: TASK_2 }],
                skipDuplicates: true,
              },
            },
          }),
        })
      );
      expect(mockPrisma.attendance.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            employeeId_dateKey: { employeeId: EMP_1, dateKey: "2026-12-05" },
          },
          create: expect.objectContaining({
            status: "PRESENT",
            source: "WORKLOG_SUBMISSION",
          }),
        })
      );
    });

    it("2. Duplicate daily worklog submission is rejected", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: EMP_1,
        name: "Asha",
        isActive: true,
      });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.workLog.findFirst.mockResolvedValue({
        id: WL_1,
        dateKey: "2026-12-05",
      });

      await expect(
        workLogService.createDailyWorkLog(
          { employee: EMP_1, summary: "Second entry today" },
          fixedNow
        )
      ).rejects.toThrow(/Duplicate worklog/i);

      expect(mockPrisma.workLog.create).not.toHaveBeenCalled();
    });

    it("Rejects normal worklog submission for a different date (past or future)", async () => {
      await expect(
        workLogService.createDailyWorkLog(
          {
            employee: EMP_1,
            date: "2026-12-04",
            summary: "Trying backfill directly",
          },
          fixedNow
        )
      ).rejects.toThrow(/correction request/i);
    });
  });

  // =========================================================================
  // 4, 5, 6, 7, 8. Automatic Leave Marking Job
  // =========================================================================
  describe("Automatic End-of-Day IST Leave Marking", () => {
    const afterSaturdayClosed = new Date("2026-12-05T18:35:00.000Z");

    it("Does NOT mark employees as Leave while the IST day is still in progress", async () => {
      const midDayDec5 = new Date("2026-12-05T10:00:00.000Z");
      const result = await attendanceService.markAutomaticLeaveForDate({
        targetDateKey: "2026-12-05",
        now: midDayDec5,
      });
      expect(result.skipped).toBe(true);
      expect(result.skipReason).toMatch(/has not closed/i);
      expect(mockPrisma.attendance.create).not.toHaveBeenCalled();
    });

    it("4, 5, 7. Marks employee without worklog as LEAVE, preserves employee with worklog, excludes inactive", async () => {
      mockPrisma.holiday.findFirst.mockResolvedValue(null);
      mockPrisma.user.findMany.mockResolvedValue([
        {
          id: EMP_2,
          name: "No Log Employee",
          employeeId: "EMP-0002",
          department: "Sound",
          role: "EMPLOYEE",
          joiningDate: new Date("2025-01-01T00:00:00.000Z"),
        },
        {
          id: EMP_3,
          name: "Submitted Employee",
          employeeId: "EMP-0003",
          department: "Editing",
          role: "EMPLOYEE",
          joiningDate: new Date("2025-01-01T00:00:00.000Z"),
        },
        {
          id: EMP_4,
          name: "Future Joiner",
          employeeId: "EMP-0004",
          department: "Editing",
          role: "EMPLOYEE",
          joiningDate: new Date("2026-12-10T00:00:00.000Z"),
        },
      ]);

      mockPrisma.attendance.findUnique.mockResolvedValue(null);
      mockPrisma.workLog.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: WL_1, source: "MANUAL" });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.attendance.create.mockResolvedValue({ id: ATT_1 });
      mockPrisma.attendanceAuditLog.create.mockResolvedValue({ id: AUD_1 });

      const result = await attendanceService.markAutomaticLeaveForDate({
        targetDateKey: "2026-12-05",
        now: afterSaturdayClosed,
      });

      expect(mockPrisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ isActive: true }),
        })
      );
      expect(result.evaluatedEmployees).toBe(2);
      expect(result.markedLeaveCount).toBe(1);
      expect(result.presentWorklogCount).toBe(1);

      expect(mockPrisma.attendance.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          employeeId: EMP_2,
          dateKey: "2026-12-05",
          status: "LEAVE",
          source: "AUTO_WORKLOG_MISSING",
        }),
      });
      expect(mockPrisma.attendanceAuditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          employeeId: EMP_2,
          action: "AUTO_MARKED_LEAVE",
          actorId: null,
          previousStatus: "NONE",
          newStatus: "LEAVE",
        }),
      });
      expect(notificationService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: EMP_2,
          type: "AUTO_LEAVE_MARKED",
          dedupeKey: `auto-leave:${EMP_2}:2026-12-05`,
        })
      );
    });

    it("6. Excludes Sundays and company holidays from automatic leave marking", async () => {
      const afterSundayClosed = new Date("2026-12-06T18:35:00.000Z");
      const sundayRes = await attendanceService.markAutomaticLeaveForDate({
        targetDateKey: "2026-12-06",
        now: afterSundayClosed,
      });
      expect(sundayRes.skipped).toBe(true);
      expect(sundayRes.skipReason).toMatch(/Sunday/i);

      mockPrisma.holiday.findFirst.mockResolvedValue({
        id: "hol-1",
        title: "Annual Day",
      });
      const holidayRes = await attendanceService.markAutomaticLeaveForDate({
        targetDateKey: "2026-12-05",
        now: afterSaturdayClosed,
      });
      expect(holidayRes.skipped).toBe(true);
      expect(holidayRes.skipReason).toMatch(/holiday/i);
      expect(mockPrisma.attendance.create).not.toHaveBeenCalled();
    });

    it("8. Re-running automatic marking job is idempotent and creates no duplicates", async () => {
      mockPrisma.holiday.findFirst.mockResolvedValue(null);
      mockPrisma.user.findMany.mockResolvedValue([
        { id: EMP_2, name: "No Log Employee", role: "EMPLOYEE" },
      ]);
      mockPrisma.attendance.findUnique.mockResolvedValue({
        id: ATT_1,
        status: "LEAVE",
        source: "AUTO_WORKLOG_MISSING",
      });

      const rerunResult = await attendanceService.markAutomaticLeaveForDate({
        targetDateKey: "2026-12-05",
        now: afterSaturdayClosed,
      });

      expect(rerunResult.markedLeaveCount).toBe(0);
      expect(rerunResult.alreadyRecordedCount).toBe(1);
      expect(mockPrisma.attendance.create).not.toHaveBeenCalled();
      expect(notificationService.create).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // 9, 10, 11, 12, 13, 14. Correction Request Lifecycle & Audit Integrity
  // =========================================================================
  describe("Worklog Correction Requests & Approval Workflow", () => {
    const nowDec6 = new Date("2026-12-06T06:00:00.000Z");

    it("9. Employee submits a correction request for a missed past working day", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: EMP_1,
        name: "Asha Rao",
        employeeId: "EMP-0001",
        role: "EMPLOYEE",
        department: "Editing",
        isActive: true,
      });
      mockPrisma.holiday.findFirst.mockResolvedValue(null);
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.workLog.findFirst.mockResolvedValue(null);
      mockPrisma.workLogCorrectionRequest.findFirst.mockResolvedValue(null);
      mockPrisma.attendance.findUnique.mockResolvedValue({
        status: "LEAVE",
      });
      mockPrisma.workLogCorrectionRequest.create.mockResolvedValue({
        id: CORR_1,
        employeeId: EMP_1,
        employeeName: "Asha Rao",
        employeeRole: "EMPLOYEE",
        status: "PENDING",
        dateKey: "2026-12-05",
        attendanceStatusAtRequest: "LEAVE",
        tasks: [],
        activities: [],
      });
      mockPrisma.user.findMany.mockResolvedValue([
        { id: ADM_1 },
        { id: SA_1 },
      ]);

      const created = await correctionRequestService.createRequest(
        {
          date: "2026-12-05",
          reason: "On outdoor client shoot with no internet",
          workPerformed: "Completed outdoor B-roll coverage for brand film",
        },
        { id: EMP_1, role: "EMPLOYEE" },
        nowDec6
      );

      expect(created).not.toBeNull();
      expect(created!.status).toBe("PENDING");
      expect(mockPrisma.workLogCorrectionRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            employeeId: EMP_1,
            dateKey: "2026-12-05",
            attendanceStatusAtRequest: "LEAVE",
            status: "PENDING",
          }),
        })
      );
      expect(notificationService.create).toHaveBeenCalledTimes(2);
    });

    it("10. Employee cannot approve their own correction request", async () => {
      expect(can("EMPLOYEE", "REVIEW_CORRECTION_REQUEST")).toBe(false);
      expect(canReviewCorrectionOf("EMPLOYEE", EMP_1, EMP_1, "EMPLOYEE")).toBe(
        false
      );
      expect(canReviewCorrectionOf("ADMIN", ADM_1, ADM_1, "ADMIN")).toBe(false);

      mockPrisma.workLogCorrectionRequest.findUnique.mockResolvedValue({
        id: CORR_1,
        employeeId: EMP_1,
        employeeRole: "EMPLOYEE",
        status: "PENDING",
        dateKey: "2026-12-05",
        tasks: [],
        activities: [],
      });

      await expect(
        correctionRequestService.reviewRequest(
          CORR_1,
          { status: "APPROVED" },
          { id: EMP_1, name: "Asha", role: "EMPLOYEE" }
        )
      ).rejects.toThrow(/FORBIDDEN/);

      mockPrisma.workLogCorrectionRequest.findUnique.mockResolvedValue({
        id: CORR_2,
        employeeId: ADM_1,
        employeeRole: "ADMIN",
        status: "PENDING",
        dateKey: "2026-12-05",
        tasks: [],
        activities: [],
      });

      await expect(
        correctionRequestService.reviewRequest(
          CORR_2,
          { status: "APPROVED" },
          { id: ADM_1, name: "Admin One", role: "ADMIN" }
        )
      ).rejects.toThrow(/FORBIDDEN/);
    });

    it("11. Duplicate correction requests for the same employee and date are rejected", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({
        id: EMP_1,
        name: "Asha",
        role: "EMPLOYEE",
        isActive: true,
      });
      mockPrisma.holiday.findFirst.mockResolvedValue(null);
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.workLog.findFirst.mockResolvedValue(null);
      mockPrisma.workLogCorrectionRequest.findFirst.mockResolvedValue({
        id: CORR_1,
        status: "PENDING",
      });

      await expect(
        correctionRequestService.createRequest(
          {
            date: "2026-12-05",
            reason: "Forgot to submit before midnight",
            workPerformed: "Edited footage all day",
          },
          { id: EMP_1, role: "EMPLOYEE" },
          nowDec6
        )
      ).rejects.toThrow(/already exists/i);
    });

    it("12 & 13. Admin approves correction -> creates WorkLog, marks attendance PRESENT, preserves original Leave audit log", async () => {
      mockPrisma.workLogCorrectionRequest.findUnique.mockResolvedValue({
        id: CORR_1,
        employeeId: EMP_1,
        employeeName: "Asha Rao",
        employeeRole: "EMPLOYEE",
        department: "Editing",
        date: new Date("2026-12-05T00:00:00.000Z"),
        dateKey: "2026-12-05",
        reason: "On shoot",
        workPerformed: "Captured outdoor shoot footage",
        tasks: [],
        activities: [],
        attendanceStatusAtRequest: "LEAVE",
        status: "PENDING",
      });

      mockPrisma.workLogCorrectionRequest.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.user.findUnique.mockResolvedValue({
        id: EMP_1,
        name: "Asha Rao",
        employeeId: "EMP-0001",
        department: "Editing",
        isActive: true,
      });
      mockPrisma.workLog.findFirst.mockResolvedValue(null);
      mockPrisma.workLog.create.mockResolvedValue({ id: WL_2 });
      mockPrisma.attendance.findUnique.mockResolvedValue({
        status: "LEAVE",
      });
      mockPrisma.attendance.upsert.mockResolvedValue({
        id: ATT_1,
        status: "PRESENT",
        source: "CORRECTION_APPROVAL",
      });
      mockPrisma.attendanceAuditLog.create.mockResolvedValue({ id: AUD_1 });
      mockPrisma.workLogCorrectionRequest.update.mockResolvedValue({
        id: CORR_1,
        employeeId: EMP_1,
        status: "APPROVED",
        createdWorkLogId: WL_2,
        tasks: [],
        activities: [],
      });

      const reviewed = await correctionRequestService.reviewRequest(
        CORR_1,
        { status: "APPROVED", reviewRemarks: "Verified with shoot log" },
        { id: ADM_1, name: "Studio Admin", role: "ADMIN" },
        nowDec6
      );

      expect(reviewed!.status).toBe("APPROVED");
      expect(mockPrisma.workLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          employeeId: EMP_1,
          dateKey: "2026-12-05",
          source: "CORRECTION_REQUEST",
          correctionRequestId: CORR_1,
        }),
      });
      expect(mockPrisma.attendance.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            employeeId_dateKey: { employeeId: EMP_1, dateKey: "2026-12-05" },
          },
          update: expect.objectContaining({
            status: "PRESENT",
            source: "CORRECTION_APPROVAL",
            correctionRequestId: CORR_1,
            approvedById: ADM_1,
            approvedByName: "Studio Admin",
          }),
        })
      );
      expect(mockPrisma.attendanceAuditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          employeeId: EMP_1,
          action: "CORRECTION_APPROVED",
          previousStatus: "LEAVE",
          newStatus: "PRESENT",
          actorId: ADM_1,
        }),
      });
      expect(notificationService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: EMP_1,
          type: "WORKLOG_CORRECTION_APPROVED",
        })
      );
    });

    it("14. Rejected correction keeps original Leave status unchanged and records audit entry", async () => {
      mockPrisma.workLogCorrectionRequest.findUnique
        .mockResolvedValueOnce({
          id: CORR_2,
          employeeId: EMP_1,
          employeeName: "Asha Rao",
          employeeRole: "EMPLOYEE",
          date: new Date("2026-12-05T00:00:00.000Z"),
          dateKey: "2026-12-05",
          attendanceStatusAtRequest: "LEAVE",
          status: "PENDING",
          tasks: [],
          activities: [],
        })
        .mockResolvedValueOnce({
          id: CORR_2,
          employeeId: EMP_1,
          status: "REJECTED",
          reviewRemarks: "No supporting proof provided",
          tasks: [],
          activities: [],
        });
      mockPrisma.workLogCorrectionRequest.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.attendance.findUnique.mockResolvedValue({
        id: ATT_1,
        status: "LEAVE",
      });
      mockPrisma.attendanceAuditLog.create.mockResolvedValue({ id: AUD_1 });

      const rejected = await correctionRequestService.reviewRequest(
        CORR_2,
        { status: "REJECTED", reviewRemarks: "No supporting proof provided" },
        { id: ADM_1, name: "Studio Admin", role: "ADMIN" },
        nowDec6
      );

      expect(rejected!.status).toBe("REJECTED");
      expect(mockPrisma.attendance.upsert).not.toHaveBeenCalled();
      expect(mockPrisma.workLog.create).not.toHaveBeenCalled();
      expect(mockPrisma.attendanceAuditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          action: "CORRECTION_REJECTED",
          previousStatus: "LEAVE",
          newStatus: "LEAVE",
        }),
      });
      expect(notificationService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: EMP_1,
          type: "WORKLOG_CORRECTION_REJECTED",
        })
      );
    });

    it("cancels a pending correction only with an atomic owner-and-status condition", async () => {
      mockPrisma.workLogCorrectionRequest.findUnique
        .mockResolvedValueOnce({
          id: CORR_1,
          employeeId: EMP_1,
          status: "PENDING",
        })
        .mockResolvedValueOnce({
          id: CORR_1,
          employeeId: EMP_1,
          status: "CANCELLED",
          tasks: [],
          activities: [],
        });
      mockPrisma.workLogCorrectionRequest.updateMany.mockResolvedValue({
        count: 1,
      });

      const cancelled = await correctionRequestService.cancelRequest(
        CORR_1,
        EMP_1
      );

      expect(cancelled?.status).toBe("CANCELLED");
      expect(mockPrisma.workLogCorrectionRequest.updateMany).toHaveBeenCalledWith({
        where: {
          id: CORR_1,
          employeeId: EMP_1,
          status: "PENDING",
        },
        data: { status: "CANCELLED" },
      });
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it("does not overwrite a correction changed after the initial pending check", async () => {
      mockPrisma.workLogCorrectionRequest.findUnique
        .mockResolvedValueOnce({
          id: CORR_1,
          employeeId: EMP_1,
          status: "PENDING",
        })
        .mockResolvedValueOnce({
          id: CORR_1,
          employeeId: EMP_1,
          status: "APPROVED",
        });
      mockPrisma.workLogCorrectionRequest.updateMany.mockResolvedValue({
        count: 0,
      });

      await expect(
        correctionRequestService.cancelRequest(CORR_1, EMP_1)
      ).rejects.toThrow("INVALID_STATE: Only pending requests can be cancelled.");

      expect(mockPrisma.workLogCorrectionRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: CORR_1,
            employeeId: EMP_1,
            status: "PENDING",
          }),
        })
      );
      expect(mockPrisma.workLogCorrectionRequest.update).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // 15. Unauthorized Access Isolation & Recent Worklog RBAC
  // =========================================================================
  describe("RBAC Privacy & Recent Worklogs Scoping", () => {
    it("15a. Unauthorized employees cannot access recent team worklogs or another employee's attendance/corrections", async () => {
      await expect(
        workLogService.getRecentByEmployee({}, { id: EMP_1, role: "EMPLOYEE" })
      ).rejects.toThrow("FORBIDDEN");

      await expect(
        attendanceService.getAttendanceOverview({
          requestingUserRole: "EMPLOYEE",
        })
      ).rejects.toThrow("FORBIDDEN");

      mockPrisma.user.findUnique.mockResolvedValue({ role: "EMPLOYEE" });
      const canAccess = await workLogService.assertCanAccessEmployee(
        { id: EMP_1, role: "EMPLOYEE" },
        EMP_2
      );
      expect(canAccess).toBe(false);
    });

    it("15b. Correction request listing scopes EMPLOYEE strictly to own records", async () => {
      mockPrisma.workLogCorrectionRequest.findMany.mockResolvedValue([]);
      mockPrisma.workLogCorrectionRequest.count.mockResolvedValue(0);

      await correctionRequestService.listRequests(
        { employeeId: EMP_2 },
        { id: EMP_1, role: "EMPLOYEE" }
      );

      expect(mockPrisma.workLogCorrectionRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ employeeId: EMP_1 }),
        })
      );
    });

    it("15c. Recent worklogs automatically aggregates one latest worklog per employee and sorts by activity", async () => {
      mockPrisma.user.findMany.mockResolvedValue([
        {
          id: EMP_1,
          name: "Alice",
          employeeId: "EMP-01",
          department: "Editing",
          role: "EMPLOYEE",
          isActive: true,
        },
        {
          id: EMP_2,
          name: "Bob",
          employeeId: "EMP-02",
          department: "Sound",
          role: "EMPLOYEE",
          isActive: true,
        },
      ]);
      mockPrisma.$queryRaw.mockResolvedValue([{ id: WL_1 }, { id: WL_2 }]);
      mockPrisma.workLog.findMany.mockResolvedValue([
        {
          id: WL_1,
          employeeId: EMP_1,
          date: new Date("2026-12-04T00:00:00.000Z"),
          dateKey: "2026-12-04",
          summary: "Alice work",
          lastUpdatedAt: new Date("2026-12-04T12:00:00.000Z"),
          tasks: [],
          activities: [],
        },
        {
          id: WL_2,
          employeeId: EMP_2,
          date: new Date("2026-12-05T00:00:00.000Z"),
          dateKey: "2026-12-05",
          summary: "Bob work (more recent)",
          lastUpdatedAt: new Date("2026-12-05T15:00:00.000Z"),
          tasks: [],
          activities: [],
        },
      ]);
      mockPrisma.attendance.findMany.mockResolvedValue([]);

      const res = await workLogService.getRecentByEmployee(
        {},
        { id: ADM_1, role: "ADMIN" }
      );

      expect(mockPrisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ role: { in: ["EMPLOYEE"] } }),
        })
      );
      expect(res.items).toHaveLength(2);
      expect(res.items[0].employee.name).toBe("Bob");
      expect(res.items[1].employee.name).toBe("Alice");
    });
  });

  describe("Work-log deletion error handling", () => {
    it("returns null only for Prisma record-not-found and propagates infrastructure failures", async () => {
      mockPrisma.workLog.delete.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError("Record not found", {
          code: "P2025",
          clientVersion: "unit-test",
        })
      );

      await expect(workLogService.delete(WL_1)).resolves.toBeNull();

      const databaseError = new Error("Database connection lost");
      mockPrisma.workLog.delete.mockRejectedValueOnce(databaseError);

      await expect(workLogService.delete(WL_1)).rejects.toBe(databaseError);
    });
  });
});
