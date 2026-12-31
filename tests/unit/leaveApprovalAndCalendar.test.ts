import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockPrisma, mockAuth, mockSettings } = vi.hoisted(() => {
  const client: any = {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    leaveRequest: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    workLog: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    holiday: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    attendance: {
      findMany: vi.fn(),
    },
    workLogCorrectionRequest: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    $transaction: vi.fn(async (fn: any) => fn(client)),
  };

  return {
    mockPrisma: client,
    mockAuth: vi.fn(),
    mockSettings: { get: vi.fn() },
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ auth: mockAuth }));
vi.mock("@/services/settingsService", () => ({ settingsService: mockSettings }));
vi.mock("@/services/notificationService", () => ({
  notificationService: { create: vi.fn(), notifyAdmins: vi.fn() },
}));

import { leaveService } from "@/services/leaveService";
import { workLogService } from "@/services/workLogServices";
import { correctionRequestService } from "@/services/correctionRequestService";
import { GET as getLeaves, POST as postLeave } from "@/app/api/leave/route";
import { PATCH as approveLeave } from "@/app/api/leave/[id]/approve/route";
import { PATCH as rejectLeave } from "@/app/api/leave/[id]/reject/route";
import { GET as getWorkLogCalendar } from "@/app/api/work-logs/calendar/route";

const EMP_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_EMP_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "33333333-3333-4333-8333-333333333333";
const SUPER_ADMIN_ID = "44444444-4444-4444-8444-444444444444";
const LEAVE_ID = "55555555-5555-4555-8555-555555555555";
const WORKLOG_ID = "66666666-6666-4666-8666-666666666666";

describe("Leave Approval Flow & Work Log Calendar Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.user.findMany.mockResolvedValue([]);
    mockPrisma.holiday.findFirst.mockResolvedValue(null);
    mockPrisma.holiday.findMany.mockResolvedValue([]);
    mockPrisma.attendance.findMany.mockResolvedValue([]);
    mockPrisma.workLogCorrectionRequest.findMany.mockResolvedValue([]);
    mockPrisma.workLog.findMany.mockResolvedValue([]);
    mockPrisma.leaveRequest.findMany.mockResolvedValue([]);
    mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
    mockSettings.get.mockResolvedValue({ leaveApprover: null });
  });

  it("creates a PENDING leave request and validates dates/reason", async () => {
    await expect(
      leaveService.create({
        leaveFrom: "2026-12-20",
        leaveTo: "2026-12-18",
        reason: "Trip",
        requester: { id: EMP_ID, name: "Emp", role: "EMPLOYEE" },
      })
    ).rejects.toThrow(/cannot be after/i);

    await expect(
      leaveService.create({
        leaveFrom: "2026-12-20",
        leaveTo: "2026-12-20",
        reason: "   ",
        requester: { id: EMP_ID, name: "Emp", role: "EMPLOYEE" },
      })
    ).rejects.toThrow(/reason is required/i);

    mockPrisma.leaveRequest.create.mockResolvedValue({
      id: LEAVE_ID,
      requestedById: EMP_ID,
      requestedByName: "Emp",
      requestedByRole: "EMPLOYEE",
      department: "Camera",
      leaveFrom: new Date("2026-12-20T00:00:00.000Z"),
      leaveTo: new Date("2026-12-22T00:00:00.000Z"),
      reason: "Family trip",
      status: "PENDING",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const created = await leaveService.create({
      leaveFrom: "2026-12-20",
      leaveTo: "2026-12-22",
      reason: "Family trip",
      requester: { id: EMP_ID, name: "Emp", role: "EMPLOYEE", department: "Camera" },
    });

    expect(created.status).toBe("PENDING");
    expect(created.reason).toBe("Family trip");
    expect(mockPrisma.leaveRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          leaveFrom: new Date("2026-12-20T00:00:00.000Z"),
          leaveTo: new Date("2026-12-22T00:00:00.000Z"),
          status: "PENDING",
        }),
      })
    );
  });

  it("approves and rejects pending leave requests with reviewer info", async () => {
    const pendingRow = {
      id: LEAVE_ID,
      requestedById: EMP_ID,
      requestedByName: "Emp",
      requestedByRole: "EMPLOYEE",
      leaveFrom: new Date("2026-12-20T00:00:00.000Z"),
      leaveTo: new Date("2026-12-20T00:00:00.000Z"),
      reason: "Medical",
      status: "PENDING",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mockPrisma.leaveRequest.findUnique.mockResolvedValue(pendingRow);
    mockPrisma.leaveRequest.findFirst.mockResolvedValue({ id: LEAVE_ID });
    mockPrisma.leaveRequest.update.mockResolvedValue({
      ...pendingRow,
      status: "APPROVED",
      reviewedById: SUPER_ADMIN_ID,
      reviewedByName: "Boss",
      reviewedAt: new Date(),
    });
    mockPrisma.user.findUnique.mockResolvedValue({ isActive: true });

    const approved = await leaveService.decide(LEAVE_ID, "APPROVED", {
      id: SUPER_ADMIN_ID,
      name: "Boss",
    });
    expect(approved?.status).toBe("APPROVED");
    expect(approved?.reviewedByName).toBe("Boss");

    mockPrisma.leaveRequest.update.mockResolvedValue({
      ...pendingRow,
      status: "REJECTED",
      reviewedById: SUPER_ADMIN_ID,
      reviewedByName: "Boss",
      reviewedAt: new Date(),
    });

    const rejected = await leaveService.decide(LEAVE_ID, "REJECTED", {
      id: SUPER_ADMIN_ID,
      name: "Boss",
    });
    expect(rejected?.status).toBe("REJECTED");
  });

  it("maps single-day, cross-month, and cross-year approved leaves accurately in monthly() without off-by-one UTC drift", async () => {
    mockPrisma.leaveRequest.findMany.mockResolvedValue([
      {
        id: LEAVE_ID,
        requestedById: EMP_ID,
        leaveFrom: new Date("2026-12-30T00:00:00.000Z"),
        leaveTo: new Date("2027-01-02T00:00:00.000Z"),
        reason: "New Year Break",
        status: "APPROVED",
      },
    ]);

    const dec = await workLogService.monthly(EMP_ID, 2026, 12);
    const decLeaveDays = dec.days.filter((d) => d.leave !== null).map((d) => d.date);
    expect(decLeaveDays).toEqual(["2026-12-30", "2026-12-31"]);
    expect(dec.days.find((d) => d.date === "2026-12-31")?.isEditable).toBe(false);
    expect(dec.days.find((d) => d.date === "2026-12-31")?.canRequestCorrection).toBe(false);

    const jan = await workLogService.monthly(EMP_ID, 2027, 1);
    const janLeaveDays = jan.days.filter((d) => d.leave !== null).map((d) => d.date);
    expect(janLeaveDays).toEqual(["2027-01-01", "2027-01-02"]);
  });

  it("blocks Work Log creation, Work Log updates, and Correction Requests on approved leave dates", async () => {
    mockPrisma.leaveRequest.findFirst.mockResolvedValue({
      id: LEAVE_ID,
      status: "APPROVED",
    });

    await expect(
      workLogService.createDailyWorkLog({
        employee: EMP_ID,
        summary: "Tried to log on leave",
      })
    ).rejects.toThrow(/approved leave/i);

    mockPrisma.workLog.findUnique.mockResolvedValue({
      id: WORKLOG_ID,
      employeeId: EMP_ID,
      date: new Date("2026-12-31T00:00:00.000Z"),
      dateKey: "2026-12-31",
    });

    await expect(
      workLogService.update(
        WORKLOG_ID,
        { summary: "Updated summary" },
        new Date("2026-12-31T06:00:00.000Z")
      )
    ).rejects.toThrow(/approved leave/i);

    mockPrisma.user.findUnique.mockResolvedValue({
      id: EMP_ID,
      name: "Emp",
      email: "emp@example.com",
      employeeId: "E01",
      role: "EMPLOYEE",
      department: "Camera",
      isActive: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    await expect(
      correctionRequestService.createRequest(
        {
          date: "2026-12-21",
          reason: "Forgot to log",
          workPerformed: "Worked on edit",
        },
        { id: EMP_ID, role: "EMPLOYEE" }
      )
    ).rejects.toThrow(/approved leave/i);
  });

  it("enforces RBAC on leave approval, rejection, and worklog calendar endpoints", async () => {
    // EMPLOYEE cannot approve or reject leave
    mockAuth.mockResolvedValue({ user: { id: EMP_ID, role: "EMPLOYEE", name: "Emp" } });
    const empApproveRes = await approveLeave(
      new NextRequest("http://localhost/api/leave/1/approve", { method: "PATCH" }),
      { params: Promise.resolve({ id: LEAVE_ID }) }
    );
    expect(empApproveRes.status).toBe(403);

    const empRejectRes = await rejectLeave(
      new NextRequest("http://localhost/api/leave/1/reject", { method: "PATCH" }),
      { params: Promise.resolve({ id: LEAVE_ID }) }
    );
    expect(empRejectRes.status).toBe(403);

    // EMPLOYEE cannot view another employee's calendar (route forces own ID)
    await getWorkLogCalendar(
      new NextRequest(`http://localhost/api/work-logs/calendar?year=2026&month=12&employeeId=${OTHER_EMP_ID}`)
    );
    expect(mockPrisma.workLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ employeeId: EMP_ID }),
      })
    );

    // Non-approver ADMIN gets 403 on approve
    mockAuth.mockResolvedValue({ user: { id: ADMIN_ID, role: "ADMIN", name: "Admin" } });
    mockSettings.get.mockResolvedValue({ leaveApprover: SUPER_ADMIN_ID });
    const nonApproverRes = await approveLeave(
      new NextRequest("http://localhost/api/leave/1/approve", { method: "PATCH" }),
      { params: Promise.resolve({ id: LEAVE_ID }) }
    );
    expect(nonApproverRes.status).toBe(403);

    // EMPLOYEE can create own leave request
    mockAuth.mockResolvedValue({ user: { id: EMP_ID, role: "EMPLOYEE", name: "Emp" } });
    mockPrisma.leaveRequest.create.mockResolvedValue({
      id: LEAVE_ID,
      requestedById: EMP_ID,
      requestedByName: "Emp",
      requestedByRole: "EMPLOYEE",
      leaveFrom: new Date("2026-12-28T00:00:00.000Z"),
      leaveTo: new Date("2026-12-28T00:00:00.000Z"),
      reason: "Personal",
      status: "PENDING",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const postRes = await postLeave(
      new NextRequest("http://localhost/api/leave", {
        method: "POST",
        body: JSON.stringify({
          leaveFrom: "2026-12-28",
          leaveTo: "2026-12-28",
          reason: "Personal",
        }),
      })
    );
    expect(postRes.status).toBe(201);

    // EMPLOYEE GET /api/leave?scope=pending is forbidden (403); ?scope=mine returns own requests (200)
    mockPrisma.leaveRequest.findMany.mockResolvedValue([]);
    const empPendingRes = await getLeaves(new NextRequest("http://localhost/api/leave?scope=pending"));
    expect(empPendingRes.status).toBe(403);

    const getRes = await getLeaves(new NextRequest("http://localhost/api/leave?scope=mine"));
    expect(getRes.status).toBe(200);
    expect(mockPrisma.leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { requestedById: EMP_ID },
      })
    );
  });
});
