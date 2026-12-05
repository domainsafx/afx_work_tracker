import { describe, it, expect, vi, beforeEach } from "vitest";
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

// Mock DB connection
vi.mock("@/lib/db", () => ({
  connectDB: vi.fn().mockResolvedValue(true),
}));

vi.mock("@/services/notificationService", () => ({
  notificationService: {
    create: vi.fn().mockResolvedValue({ _id: "notif-1" }),
  },
}));

// Stateful Mongoose query builder helper
function makeLeanQuery(value: any) {
  const q: any = {
    select: () => q,
    populate: () => q,
    sort: () => q,
    skip: () => q,
    limit: () => q,
    session: () => q,
    lean: vi.fn().mockResolvedValue(value),
  };
  return q;
}

vi.mock("@/models/User", () => ({
  default: {
    findById: vi.fn(),
    find: vi.fn(),
  },
}));

vi.mock("@/models/WorkLog", () => ({
  WorkLog: {
    findOne: vi.fn(),
    findById: vi.fn(),
    create: vi.fn(),
    find: vi.fn(),
    countDocuments: vi.fn(),
    aggregate: vi.fn(),
  },
}));

vi.mock("@/models/LeaveRequest", () => ({
  default: {
    findOne: vi.fn(),
    find: vi.fn(),
  },
}));

vi.mock("@/models/Holiday", () => ({
  default: {
    findOne: vi.fn(),
    find: vi.fn(),
  },
}));

vi.mock("@/models/Attendance", () => ({
  default: {
    findOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    create: vi.fn(),
    find: vi.fn(),
  },
}));

vi.mock("@/models/AttendanceAuditLog", () => ({
  default: {
    create: vi.fn(),
    find: vi.fn(),
  },
}));

vi.mock("@/models/WorkLogCorrectionRequest", () => ({
  default: {
    findOne: vi.fn(),
    findById: vi.fn(),
    findOneAndUpdate: vi.fn(),
    create: vi.fn(),
    find: vi.fn(),
    countDocuments: vi.fn(),
    aggregate: vi.fn(),
  },
}));

import User from "@/models/User";
import { WorkLog } from "@/models/WorkLog";
import LeaveRequest from "@/models/LeaveRequest";
import Holiday from "@/models/Holiday";
import Attendance from "@/models/Attendance";
import AttendanceAuditLog from "@/models/AttendanceAuditLog";
import WorkLogCorrectionRequest from "@/models/WorkLogCorrectionRequest";
import { notificationService } from "@/services/notificationService";

describe("Worklog, Automatic Leave & Correction Request System", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // =========================================================================
  // 16. IST date boundaries work correctly around midnight
  // =========================================================================
  describe("IST Timezone & Midnight Boundary Handling", () => {
    it("16a. Converts UTC instants around IST midnight accurately to IST dates", () => {
      // 18:29:59.999 UTC on Dec 4 = 23:59:59.999 IST on Dec 4
      const beforeIstMidnight = new Date("2026-12-04T18:29:59.999Z");
      expect(getISTDateKey(beforeIstMidnight)).toBe("2026-12-04");

      // 18:30:00.000 UTC on Dec 4 = 00:00:00.000 IST on Dec 5
      const atIstMidnight = new Date("2026-12-04T18:30:00.000Z");
      expect(getISTDateKey(atIstMidnight)).toBe("2026-12-05");
      expect(getISTTodayDateKey(atIstMidnight)).toBe("2026-12-05");
      expect(getISTYesterdayDateKey(atIstMidnight)).toBe("2026-12-04");

      // Bounds in UTC for 2026-12-05 IST
      const bounds = getISTDayBoundsInUTC("2026-12-05");
      expect(bounds.startUtc.toISOString()).toBe("2026-12-04T18:30:00.000Z");
      expect(bounds.endUtcInclusive.toISOString()).toBe("2026-12-05T18:29:59.999Z");
      expect(bounds.endUtcExclusive.toISOString()).toBe("2026-12-05T18:30:00.000Z");

      // Day closure checks
      expect(isISTDayClosed("2026-12-04", beforeIstMidnight)).toBe(false);
      expect(isISTDayClosed("2026-12-04", atIstMidnight)).toBe(true);
      expect(isISTDayClosed("2026-12-05", atIstMidnight)).toBe(false);
    });

    it("16b. Formats UTC timestamps in Asia/Kolkata (IST) reliably", () => {
      const utcInstant = "2026-12-04T19:00:00.000Z"; // 00:30 AM IST on 05 Dec 2026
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
    const fixedNow = new Date("2026-12-05T12:00:00.000Z"); // 2026-12-05 17:30 IST (Saturday)

    it("1 & 3. Employee submits today's worklog with multiple activities and marks attendance PRESENT", async () => {
      vi.mocked(User.findById).mockReturnValue(
        makeLeanQuery({
          _id: "emp-1",
          name: "Asha Rao",
          employeeId: "EMP-0001",
          department: "Editing",
          isActive: true,
        })
      );
      vi.mocked(LeaveRequest.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(WorkLog.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(WorkLog.create).mockResolvedValue({ _id: "wl-1" } as any);
      vi.mocked(Attendance.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(Attendance.findOneAndUpdate).mockReturnValue(
        makeLeanQuery({ _id: "att-1", status: "PRESENT" })
      );
      vi.mocked(AttendanceAuditLog.create).mockResolvedValue({ _id: "aud-1" } as any);
      vi.mocked(WorkLog.findById).mockReturnValue(
        makeLeanQuery({
          _id: "wl-1",
          dateKey: "2026-12-05",
          activities: [
            { title: "Cut trailer v2", status: "COMPLETED", task: "task-1" },
            { title: "Color grade reel", status: "WORKING", task: "task-2" },
          ],
          summary: "Cut trailer v2; Color grade reel",
        })
      );

      const saved = await workLogService.createDailyWorkLog(
        {
          employee: "emp-1",
          activities: [
            { title: "Cut trailer v2", status: "COMPLETED", task: "task-1" },
            { title: "Color grade reel", status: "WORKING", task: "task-2" },
          ],
          tasks: ["task-1"],
        },
        fixedNow
      );

      expect(saved).toBeDefined();
      expect((saved as any).activities).toHaveLength(2);
      expect(WorkLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          employee: "emp-1",
          dateKey: "2026-12-05",
          source: "MANUAL",
          tasks: ["task-1", "task-2"],
        })
      );
      expect(Attendance.findOneAndUpdate).toHaveBeenCalledWith(
        { employee: "emp-1", dateKey: "2026-12-05" },
        expect.objectContaining({
          $set: expect.objectContaining({
            status: "PRESENT",
            source: "WORKLOG_SUBMISSION",
          }),
        }),
        expect.anything()
      );
    });

    it("2. Duplicate daily worklog submission is rejected", async () => {
      vi.mocked(User.findById).mockReturnValue(
        makeLeanQuery({ _id: "emp-1", name: "Asha", isActive: true })
      );
      vi.mocked(LeaveRequest.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(WorkLog.findOne).mockReturnValue(
        makeLeanQuery({ _id: "wl-existing", dateKey: "2026-12-05" })
      );

      await expect(
        workLogService.createDailyWorkLog(
          { employee: "emp-1", summary: "Second entry today" },
          fixedNow
        )
      ).rejects.toThrow(/Duplicate worklog/i);

      expect(WorkLog.create).not.toHaveBeenCalled();
    });

    it("Rejects normal worklog submission for a different date (past or future)", async () => {
      await expect(
        workLogService.createDailyWorkLog(
          { employee: "emp-1", date: "2026-12-04", summary: "Trying backfill directly" },
          fixedNow
        )
      ).rejects.toThrow(/correction request/i);
    });
  });

  // =========================================================================
  // 4, 5, 6, 7, 8. Automatic Leave Marking Job
  // =========================================================================
  describe("Automatic End-of-Day IST Leave Marking", () => {
    // 2026-12-06 00:05 IST = Sunday early morning; yesterday in IST is Saturday 2026-12-05
    const afterSaturdayClosed = new Date("2026-12-05T18:35:00.000Z");

    it("Does NOT mark employees as Leave while the IST day is still in progress", async () => {
      const midDayDec5 = new Date("2026-12-05T10:00:00.000Z"); // 15:30 IST on Dec 5
      const result = await attendanceService.markAutomaticLeaveForDate({
        targetDateKey: "2026-12-05",
        now: midDayDec5,
      });
      expect(result.skipped).toBe(true);
      expect(result.skipReason).toMatch(/has not closed/i);
      expect(Attendance.create).not.toHaveBeenCalled();
    });

    it("4, 5, 7. Marks employee without worklog as LEAVE, preserves employee with worklog, excludes inactive", async () => {
      vi.mocked(Holiday.findOne).mockReturnValue(makeLeanQuery(null));
      // Active query filters isActive: true
      vi.mocked(User.find).mockReturnValue(
        makeLeanQuery([
          {
            _id: "emp-missing",
            name: "No Log Employee",
            employeeId: "EMP-0002",
            department: "Sound",
            role: "EMPLOYEE",
            joiningDate: new Date("2025-01-01T00:00:00.000Z"),
          },
          {
            _id: "emp-submitted",
            name: "Submitted Employee",
            employeeId: "EMP-0003",
            department: "Editing",
            role: "EMPLOYEE",
            joiningDate: new Date("2025-01-01T00:00:00.000Z"),
          },
          {
            _id: "emp-not-joined-yet",
            name: "Future Joiner",
            employeeId: "EMP-0004",
            department: "Editing",
            role: "EMPLOYEE",
            joiningDate: new Date("2026-12-10T00:00:00.000Z"),
          },
        ])
      );

      vi.mocked(Attendance.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(WorkLog.findOne)
        .mockReturnValueOnce(makeLeanQuery(null)) // emp-missing has no log
        .mockReturnValueOnce(makeLeanQuery({ _id: "wl-ok", source: "MANUAL" })); // emp-submitted has log
      vi.mocked(LeaveRequest.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(Attendance.create).mockResolvedValue({ _id: "att-new" } as any);
      vi.mocked(AttendanceAuditLog.create).mockResolvedValue({ _id: "aud-new" } as any);

      const result = await attendanceService.markAutomaticLeaveForDate({
        targetDateKey: "2026-12-05",
        now: afterSaturdayClosed,
      });

      // Only active employees who already joined are evaluated (2 instead of 3)
      expect(User.find).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: true })
      );
      expect(result.evaluatedEmployees).toBe(2);
      expect(result.markedLeaveCount).toBe(1);
      expect(result.presentWorklogCount).toBe(1);

      expect(Attendance.create).toHaveBeenCalledWith(
        expect.objectContaining({
          employee: "emp-missing",
          dateKey: "2026-12-05",
          status: "LEAVE",
          source: "AUTO_WORKLOG_MISSING",
        })
      );
      expect(AttendanceAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          employee: "emp-missing",
          action: "AUTO_MARKED_LEAVE",
          previousStatus: "NONE",
          newStatus: "LEAVE",
        })
      );
      expect(notificationService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: "emp-missing",
          type: "AUTO_LEAVE_MARKED",
          dedupeKey: "auto-leave:emp-missing:2026-12-05",
        })
      );
    });

    it("6. Excludes Sundays and company holidays from automatic leave marking", async () => {
      // 2026-12-06 is Sunday; check after 2026-12-06 closes (Dec 7 IST)
      const afterSundayClosed = new Date("2026-12-06T18:35:00.000Z");
      const sundayRes = await attendanceService.markAutomaticLeaveForDate({
        targetDateKey: "2026-12-06",
        now: afterSundayClosed,
      });
      expect(sundayRes.skipped).toBe(true);
      expect(sundayRes.skipReason).toMatch(/Sunday/i);

      // 2026-12-05 has a Holiday record
      vi.mocked(Holiday.findOne).mockReturnValue(
        makeLeanQuery({ _id: "hol-1", title: "Annual Day", type: "PUBLIC" })
      );
      const holidayRes = await attendanceService.markAutomaticLeaveForDate({
        targetDateKey: "2026-12-05",
        now: afterSaturdayClosed,
      });
      expect(holidayRes.skipped).toBe(true);
      expect(holidayRes.skipReason).toMatch(/holiday/i);
      expect(Attendance.create).not.toHaveBeenCalled();
    });

    it("8. Re-running automatic marking job is idempotent and creates no duplicates", async () => {
      vi.mocked(Holiday.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(User.find).mockReturnValue(
        makeLeanQuery([
          {
            _id: "emp-missing",
            name: "No Log Employee",
            role: "EMPLOYEE",
          },
        ])
      );
      // Existing authoritative attendance record already exists from first job run
      vi.mocked(Attendance.findOne).mockReturnValue(
        makeLeanQuery({
          _id: "att-1",
          status: "LEAVE",
          source: "AUTO_WORKLOG_MISSING",
        })
      );

      const rerunResult = await attendanceService.markAutomaticLeaveForDate({
        targetDateKey: "2026-12-05",
        now: afterSaturdayClosed,
      });

      expect(rerunResult.markedLeaveCount).toBe(0);
      expect(rerunResult.alreadyRecordedCount).toBe(1);
      expect(Attendance.create).not.toHaveBeenCalled();
      expect(notificationService.create).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // 9, 10, 11, 12, 13, 14. Correction Request Lifecycle & Audit Integrity
  // =========================================================================
  describe("Worklog Correction Requests & Approval Workflow", () => {
    const nowDec6 = new Date("2026-12-06T06:00:00.000Z"); // 2026-12-06 11:30 IST

    it("9. Employee submits a correction request for a missed past working day", async () => {
      vi.mocked(User.findById).mockReturnValue(
        makeLeanQuery({
          _id: "emp-1",
          name: "Asha Rao",
          employeeId: "EMP-0001",
          role: "EMPLOYEE",
          department: "Editing",
          isActive: true,
        })
      );
      vi.mocked(Holiday.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(LeaveRequest.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(WorkLog.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(WorkLogCorrectionRequest.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(Attendance.findOne).mockReturnValue(
        makeLeanQuery({ _id: "att-1", status: "LEAVE", source: "AUTO_WORKLOG_MISSING" })
      );
      vi.mocked(WorkLogCorrectionRequest.create).mockResolvedValue({
        _id: "corr-1",
        status: "PENDING",
        dateKey: "2026-12-05",
        toObject: () => ({ _id: "corr-1", status: "PENDING", dateKey: "2026-12-05" }),
      } as any);
      vi.mocked(User.find).mockReturnValue(
        makeLeanQuery([{ _id: "adm-1" }, { _id: "sa-1" }])
      );

      const created = await correctionRequestService.createRequest(
        {
          date: "2026-12-05",
          reason: "On outdoor client shoot with no internet",
          workPerformed: "Completed outdoor B-roll coverage for brand film",
        },
        { id: "emp-1", role: "EMPLOYEE" },
        nowDec6
      );

      expect(created.status).toBe("PENDING");
      expect(WorkLogCorrectionRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          employee: "emp-1",
          dateKey: "2026-12-05",
          attendanceStatusAtRequest: "LEAVE",
          status: "PENDING",
        })
      );
      expect(notificationService.create).toHaveBeenCalledTimes(2);
    });

    it("10. Employee cannot approve their own correction request", async () => {
      expect(can("EMPLOYEE", "REVIEW_CORRECTION_REQUEST")).toBe(false);
      expect(canReviewCorrectionOf("EMPLOYEE", "emp-1", "emp-1", "EMPLOYEE")).toBe(false);
      expect(canReviewCorrectionOf("ADMIN", "adm-1", "adm-1", "ADMIN")).toBe(false);

      vi.mocked(WorkLogCorrectionRequest.findById).mockReturnValue(
        makeLeanQuery({
          _id: "corr-1",
          employee: "emp-1",
          employeeRole: "EMPLOYEE",
          status: "PENDING",
          dateKey: "2026-12-05",
        })
      );

      await expect(
        correctionRequestService.reviewRequest(
          "corr-1",
          { status: "APPROVED" },
          { id: "emp-1", name: "Asha", role: "EMPLOYEE" }
        )
      ).rejects.toThrow(/FORBIDDEN/);

      // Even an Admin cannot self-approve their own correction request
      vi.mocked(WorkLogCorrectionRequest.findById).mockReturnValue(
        makeLeanQuery({
          _id: "corr-adm",
          employee: "adm-1",
          employeeRole: "ADMIN",
          status: "PENDING",
          dateKey: "2026-12-05",
        })
      );

      await expect(
        correctionRequestService.reviewRequest(
          "corr-adm",
          { status: "APPROVED" },
          { id: "adm-1", name: "Admin One", role: "ADMIN" }
        )
      ).rejects.toThrow(/FORBIDDEN/);
    });

    it("11. Duplicate correction requests for the same employee and date are rejected", async () => {
      vi.mocked(User.findById).mockReturnValue(
        makeLeanQuery({ _id: "emp-1", name: "Asha", role: "EMPLOYEE", isActive: true })
      );
      vi.mocked(Holiday.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(LeaveRequest.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(WorkLog.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(WorkLogCorrectionRequest.findOne).mockReturnValue(
        makeLeanQuery({ _id: "corr-existing", status: "PENDING" })
      );

      await expect(
        correctionRequestService.createRequest(
          {
            date: "2026-12-05",
            reason: "Forgot to submit before midnight",
            workPerformed: "Edited footage all day",
          },
          { id: "emp-1", role: "EMPLOYEE" },
          nowDec6
        )
      ).rejects.toThrow(/already exists/i);
    });

    it("12 & 13. Admin approves correction -> creates WorkLog, marks attendance PRESENT, preserves original Leave audit log", async () => {
      vi.mocked(WorkLogCorrectionRequest.findById).mockReturnValue(
        makeLeanQuery({
          _id: "corr-1",
          employee: "emp-1",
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
        })
      );

      vi.mocked(User.findById).mockReturnValue(
        makeLeanQuery({
          _id: "emp-1",
          name: "Asha Rao",
          employeeId: "EMP-0001",
          department: "Editing",
          isActive: true,
        })
      );
      vi.mocked(WorkLog.findOne).mockReturnValue(makeLeanQuery(null));
      vi.mocked(WorkLog.create).mockResolvedValue({ _id: "wl-created" } as any);
      vi.mocked(Attendance.findOne).mockReturnValue(
        makeLeanQuery({ _id: "att-1", status: "LEAVE", source: "AUTO_WORKLOG_MISSING" })
      );
      vi.mocked(Attendance.findOneAndUpdate).mockReturnValue(
        makeLeanQuery({ _id: "att-1", status: "PRESENT", source: "CORRECTION_APPROVAL" })
      );
      vi.mocked(AttendanceAuditLog.create).mockResolvedValue({ _id: "aud-2" } as any);
      vi.mocked(WorkLogCorrectionRequest.findOneAndUpdate).mockReturnValue(
        makeLeanQuery({ _id: "corr-1", status: "APPROVED", createdWorkLog: "wl-created" })
      );

      const reviewed = await correctionRequestService.reviewRequest(
        "corr-1",
        { status: "APPROVED", reviewRemarks: "Verified with shoot log" },
        { id: "adm-1", name: "Studio Admin", role: "ADMIN" },
        nowDec6
      );

      expect((reviewed as any).status).toBe("APPROVED");
      expect(WorkLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          employee: "emp-1",
          dateKey: "2026-12-05",
          source: "CORRECTION_REQUEST",
          correctionRequest: "corr-1",
        })
      );
      expect(Attendance.findOneAndUpdate).toHaveBeenCalledWith(
        { employee: "emp-1", dateKey: "2026-12-05" },
        expect.objectContaining({
          $set: expect.objectContaining({
            status: "PRESENT",
            source: "CORRECTION_APPROVAL",
            correctionRequest: "corr-1",
            approvedBy: "adm-1",
            approvedByName: "Studio Admin",
          }),
        }),
        expect.anything()
      );
      // Original auto-leave audit record is preserved; new audit event appended
      expect(AttendanceAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          employee: "emp-1",
          action: "CORRECTION_APPROVED",
          previousStatus: "LEAVE",
          newStatus: "PRESENT",
          actor: "adm-1",
        })
      );
      expect(notificationService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: "emp-1",
          type: "WORKLOG_CORRECTION_APPROVED",
        })
      );
    });

    it("14. Rejected correction keeps original Leave status unchanged and records audit entry", async () => {
      vi.mocked(WorkLogCorrectionRequest.findById).mockReturnValue(
        makeLeanQuery({
          _id: "corr-2",
          employee: "emp-1",
          employeeName: "Asha Rao",
          employeeRole: "EMPLOYEE",
          date: new Date("2026-12-05T00:00:00.000Z"),
          dateKey: "2026-12-05",
          attendanceStatusAtRequest: "LEAVE",
          status: "PENDING",
        })
      );
      vi.mocked(WorkLogCorrectionRequest.findOneAndUpdate).mockReturnValue(
        makeLeanQuery({
          _id: "corr-2",
          status: "REJECTED",
          reviewRemarks: "No supporting proof provided",
        })
      );
      vi.mocked(Attendance.findOne).mockReturnValue(
        makeLeanQuery({ _id: "att-1", status: "LEAVE", source: "AUTO_WORKLOG_MISSING" })
      );
      vi.mocked(AttendanceAuditLog.create).mockResolvedValue({ _id: "aud-3" } as any);

      const rejected = await correctionRequestService.reviewRequest(
        "corr-2",
        { status: "REJECTED", reviewRemarks: "No supporting proof provided" },
        { id: "adm-1", name: "Studio Admin", role: "ADMIN" },
        nowDec6
      );

      expect((rejected as any).status).toBe("REJECTED");
      // Attendance must NOT be altered to PRESENT
      expect(Attendance.findOneAndUpdate).not.toHaveBeenCalled();
      expect(WorkLog.create).not.toHaveBeenCalled();
      expect(AttendanceAuditLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "CORRECTION_REJECTED",
          previousStatus: "LEAVE",
          newStatus: "LEAVE",
        })
      );
      expect(notificationService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: "emp-1",
          type: "WORKLOG_CORRECTION_REJECTED",
        })
      );
    });
  });

  // =========================================================================
  // 15. Unauthorized Access Isolation & Recent Worklog RBAC
  // =========================================================================
  describe("RBAC Privacy & Recent Worklogs Scoping", () => {
    it("15a. Unauthorized employees cannot access recent team worklogs or another employee's attendance/corrections", async () => {
      await expect(
        workLogService.getRecentByEmployee(
          {},
          { id: "emp-1", role: "EMPLOYEE" }
        )
      ).rejects.toThrow("FORBIDDEN");

      await expect(
        attendanceService.getAttendanceOverview({ requestingUserRole: "EMPLOYEE" })
      ).rejects.toThrow("FORBIDDEN");

      vi.mocked(User.findById).mockReturnValue(
        makeLeanQuery({ role: "EMPLOYEE" })
      );
      const canAccess = await workLogService.assertCanAccessEmployee(
        { id: "emp-1", role: "EMPLOYEE" },
        "emp-2"
      );
      expect(canAccess).toBe(false);
    });

    it("15b. Correction request listing scopes EMPLOYEE strictly to own records", async () => {
      vi.mocked(WorkLogCorrectionRequest.find).mockReturnValue(makeLeanQuery([]));
      vi.mocked(WorkLogCorrectionRequest.countDocuments).mockResolvedValue(0);

      await correctionRequestService.listRequests(
        { employeeId: "emp-other" },
        { id: "emp-1", role: "EMPLOYEE" }
      );

      expect(WorkLogCorrectionRequest.find).toHaveBeenCalledWith(
        expect.objectContaining({ employee: "emp-1" })
      );
    });

    it("15c. Recent worklogs automatically aggregates one latest worklog per employee and sorts by activity", async () => {
      vi.mocked(User.find).mockReturnValue(
        makeLeanQuery([
          { _id: "emp-a", name: "Alice", employeeId: "EMP-01", department: "Editing", role: "EMPLOYEE", isActive: true },
          { _id: "emp-b", name: "Bob", employeeId: "EMP-02", department: "Sound", role: "EMPLOYEE", isActive: true },
        ])
      );
      vi.mocked(WorkLog.aggregate).mockResolvedValue([
        {
          _id: "emp-a",
          latestLog: {
            _id: "wl-a",
            date: new Date("2026-12-04T00:00:00.000Z"),
            dateKey: "2026-12-04",
            summary: "Alice work",
            lastUpdatedAt: new Date("2026-12-04T12:00:00.000Z"),
          },
        },
        {
          _id: "emp-b",
          latestLog: {
            _id: "wl-b",
            date: new Date("2026-12-05T00:00:00.000Z"),
            dateKey: "2026-12-05",
            summary: "Bob work (more recent)",
            lastUpdatedAt: new Date("2026-12-05T15:00:00.000Z"),
          },
        },
      ]);
      vi.mocked(Attendance.find).mockReturnValue(makeLeanQuery([]));

      const res = await workLogService.getRecentByEmployee(
        {},
        { id: "adm-1", role: "ADMIN" }
      );

      // Admin query scoped only to EMPLOYEE role
      expect(User.find).toHaveBeenCalledWith(
        expect.objectContaining({ role: { $in: ["EMPLOYEE"] } })
      );
      expect(res.items).toHaveLength(2);
      // Sorted by most recent activity first (Bob before Alice)
      expect(res.items[0].employee.name).toBe("Bob");
      expect(res.items[1].employee.name).toBe("Alice");
    });
  });
});
