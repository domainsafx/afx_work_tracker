import { describe, it, expect, vi, beforeEach } from "vitest";
import bcrypt from "bcryptjs";

const { mockPrisma } = vi.hoisted(() => {
  const client: any = {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
    },
    task: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      updateManyAndReturn: vi.fn(),
      count: vi.fn(),
    },
    taskUpdate: {
      create: vi.fn(),
    },
    taskPendingUpdate: {
      upsert: vi.fn(),
      delete: vi.fn(),
    },
    taskTimelineEntry: {
      create: vi.fn(),
      createMany: vi.fn(),
    },
    attendance: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    attendanceAuditLog: {
      findMany: vi.fn(),
    },
    workLog: {
      findFirst: vi.fn(),
    },
    notification: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    conversation: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    conversationParticipant: {
      findUnique: vi.fn(),
      createMany: vi.fn(),
    },
    message: {
      findMany: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    call: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    callParticipant: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    callSignal: {
      create: vi.fn(),
      findMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    meeting: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    passwordResetOTP: {
      deleteMany: vi.fn(),
    },
    $executeRaw: vi.fn(),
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

vi.mock("@/lib/whatsapp", () => ({
  sendWhatsAppNotification: vi.fn().mockResolvedValue({ skipped: true }),
}));

import { userService } from "@/services/userService";
import { taskService } from "@/services/taskService";
import { attendanceService } from "@/services/attendanceService";
import { notificationService } from "@/services/notificationService";
import { chatService } from "@/services/chatService";
import { callService } from "@/services/callService";
import { meetingService } from "@/services/meetingService";
import { reconciliationService } from "@/services/reconciliationService";

const U1 = "11111111-1111-4111-8111-111111111101";
const U2 = "11111111-1111-4111-8111-111111111102";
const ADM = "22222222-2222-4222-8222-222222222201";
const TASK_1 = "33333333-3333-4333-8333-333333333301";
const CONVO_1 = "44444444-4444-4444-8444-444444444401";
const MSG_1 = "55555555-5555-4555-8555-555555555501";
const CALL_1 = "66666666-6666-4666-8666-666666666601";
const MTG_1 = "77777777-7777-4777-8777-777777777701";
const NOTIF_1 = "88888888-8888-4888-8888-888888888801";

describe("Prisma 7 Migrated Service Layer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // =========================================================================
  // 1. Authentication & Employee CRUD
  // =========================================================================
  describe("Employee CRUD & Auth Compatibility", () => {
    it("creates a user with bcrypt passwordHash, sequential EMP-XXXX ID, and strips passwordHash from output", async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      mockPrisma.user.findMany.mockResolvedValue([
        { employeeId: "EMP-0004" },
        { employeeId: "EMP-0002" },
      ]);
      mockPrisma.user.create.mockImplementation(async ({ data }: any) => ({
        id: U1,
        ...data,
        createdAt: new Date(),
        updatedAt: new Date(),
      }));

      const created = await userService.create({
        firstName: "Asha",
        lastName: "Rao",
        email: "Asha.Rao@AVANFlix.com",
        password: "StrongPassword!123",
        role: "EMPLOYEE",
        department: "Editing",
      });

      expect(created._id).toBe(U1);
      expect(created.email).toBe("asha.rao@avanflix.com");
      expect(created.employeeId).toBe("EMP-0005");
      expect((created as any).passwordHash).toBeUndefined();

      const passedData = mockPrisma.user.create.mock.calls[0][0].data;
      expect(await bcrypt.compare("StrongPassword!123", passedData.passwordHash)).toBe(true);
    });

    it("rejects duplicate email on creation", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({ id: U1 });

      await expect(
        userService.create({
          name: "Duplicate",
          email: "dup@avanflix.com",
          password: "Password123!",
          role: "EMPLOYEE",
        })
      ).rejects.toThrow(/already exists/i);
    });

    it("maps WFH availability cleanly to PostgreSQL AvailabilityStatus=ACTIVE + AvailabilityType=WFH", async () => {
      mockPrisma.user.update.mockResolvedValue({
        id: U1,
        availabilityStatus: "ACTIVE",
        availability: "WFH",
      });

      const updated = await userService.updateAvailability({
        userId: U1,
        availabilityStatus: "WFH",
      });

      expect(updated).not.toBeNull();
      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: U1 },
        data: expect.objectContaining({
          availabilityStatus: "ACTIVE",
          availability: "WFH",
          leaveFrom: null,
          leaveTo: null,
        }),
      });
    });
  });

  // =========================================================================
  // 2. Task Creation, Updates, Pending Review & System Overdue Reconciliation
  // =========================================================================
  describe("Task Creation, Updates & Overdue Reconciliation", () => {
    it("creates a task with normalized initial timeline entry", async () => {
      mockPrisma.task.create.mockResolvedValue({
        id: TASK_1,
        title: "Cut Reel",
        description: "Edit scenes",
        priority: "HIGH",
        department: "Editing",
        assignedToId: U1,
        createdById: ADM,
        assignedTo: { id: U1, name: "Asha", email: "asha@avanflix.com", department: "Editing" },
        createdBy: { id: ADM, name: "Admin", email: "admin@avanflix.com" },
        startDate: new Date("2026-12-10T00:00:00.000Z"),
        deadline: new Date("2026-12-12T23:59:59.999Z"),
        status: "PENDING",
        stage: "CHECKLIST",
        completionPercent: 0,
        stageLinks: [],
        timeSpentMinutes: 0,
        timeline: [{ timestamp: new Date(), authorId: ADM, authorName: "Admin", action: "Task assigned" }],
        delaySubmission: null,
        pendingUpdate: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const task = await taskService.create({
        title: "Cut Reel",
        description: "Edit scenes",
        priority: "HIGH",
        department: "Editing",
        assignedTo: U1,
        createdBy: ADM,
        createdByName: "Admin",
        startDate: "2026-12-10",
        deadline: "2026-12-12",
      });

      expect(task._id).toBe(TASK_1);
      expect(task.timeline).toHaveLength(1);
      expect(task.timeline[0].action).toBe("Task assigned");
    });

    it("rejects unsupported task stages without updating the task or its timeline", async () => {
      const result = await taskService.updateStage(
        TASK_1,
        "NOT_A_TASK_STAGE",
        { id: ADM, name: "Admin" },
        { note: "should not be persisted" }
      );

      expect(result).toBeNull();
      expect(mockPrisma.task.update).not.toHaveBeenCalled();
    });

    it("accepts a supported task stage and creates its timeline entry", async () => {
      mockPrisma.task.update.mockResolvedValue({
        id: TASK_1,
        stage: "WIP",
        timeline: [],
      });

      const updated = await taskService.updateStage(
        TASK_1,
        "WIP",
        { id: ADM, name: "Admin" }
      );

      expect(updated?.stage).toBe("WIP");
      expect(mockPrisma.task.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: TASK_1 },
          data: expect.objectContaining({
            stage: "WIP",
            timeline: {
              create: expect.objectContaining({
                action: "Stage moved to WIP",
                authorId: ADM,
              }),
            },
          }),
        })
      );
    });

    it("parks non-COMPLETED progress update in pendingUpdate and applies atomically on approval", async () => {
      mockPrisma.task.findUnique
        .mockResolvedValueOnce({ id: TASK_1, pendingUpdate: null }) // submitProgressUpdate check
        .mockResolvedValueOnce({
          id: TASK_1,
          title: "Cut Reel",
          assignedToId: U1,
          createdById: ADM,
          timeline: [],
        }) // submitProgressUpdate final return
        .mockResolvedValueOnce({
          id: TASK_1,
          pendingUpdate: {
            status: "IN_PROGRESS",
            progressPercent: 60,
            workDone: "Rough cut complete",
            submittedById: U1,
            submittedByName: "Asha",
            reviewStatus: "PENDING",
            estimatedCompletionDate: null,
          },
        }); // reviewProgressUpdate check

      mockPrisma.taskPendingUpdate.upsert.mockResolvedValue({});
      mockPrisma.taskPendingUpdate.delete.mockResolvedValue({});
      mockPrisma.taskUpdate.create.mockResolvedValue({});
      mockPrisma.taskTimelineEntry.create.mockResolvedValue({});
      mockPrisma.task.update.mockResolvedValue({
        id: TASK_1,
        status: "IN_PROGRESS",
        completionPercent: 60,
        assignedToId: U1,
        createdById: ADM,
        timeline: [{ authorId: U1, authorName: "Asha", action: "Progress updated to 60%" }],
      });

      const staged = await taskService.submitProgressUpdate(
        TASK_1,
        { status: "IN_PROGRESS", progressPercent: 60, workDone: "Rough cut complete" },
        { id: U1, name: "Asha" }
      );
      expect(staged).toBeDefined();
      expect(mockPrisma.taskPendingUpdate.upsert).toHaveBeenCalledTimes(1);

      const approved = await taskService.reviewProgressUpdate(
        TASK_1,
        "APPROVED",
        { id: ADM, name: "Admin" }
      );
      expect(mockPrisma.taskPendingUpdate.delete).toHaveBeenCalledWith({
        where: { taskId: TASK_1 },
      });
      expect(mockPrisma.taskUpdate.create).toHaveBeenCalledTimes(1);
      expect(approved!.status).toBe("IN_PROGRESS");
    });

    it("supports nullable authorId: null on automated System overdue-task timeline entries & prunes expired OTP/Signals", async () => {
      mockPrisma.task.updateManyAndReturn.mockResolvedValue([
        { id: TASK_1 },
      ]);

      mockPrisma.taskTimelineEntry.createMany.mockResolvedValue({
        count: 1,
      });

      mockPrisma.passwordResetOTP.deleteMany.mockResolvedValue({
        count: 3,
      });

      mockPrisma.callSignal.deleteMany.mockResolvedValue({
        count: 8,
      });

      const delayedCount =
        await reconciliationService.reconcileOverdueTasks();

      expect(delayedCount).toBe(1);

      expect(mockPrisma.task.updateManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: {
              notIn: ["COMPLETED", "DELAYED", "CANCELLED"],
            },
          }),
          data: {
            status: "DELAYED",
          },
          select: {
            id: true,
          },
        })
      );

      expect(mockPrisma.taskTimelineEntry.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            taskId: TASK_1,
            authorId: null,
            authorName: "System",
          }),
        ],
      });

      const cleaned =
        await reconciliationService.cleanupExpiredEphemeralRecords(
          new Date("2026-12-11T10:00:00.000Z")
        );

      expect(cleaned).toEqual({
        cleanedOtps: 3,
        cleanedSignals: 8,
      });
    });
  });

  // =========================================================================
  // 3. Attendance History & Idempotent Notification Delivery
  // =========================================================================
  describe("Attendance History & Notification Idempotency", () => {
    it("returns structured employee attendance history & immutable audit trail", async () => {
      mockPrisma.workLog.findFirst.mockResolvedValue({ id: "wl-today" });
      mockPrisma.attendance.findUnique.mockResolvedValue({
        id: "att-today",
        status: "PRESENT",
        source: "WORKLOG_SUBMISSION",
        dateKey: "2026-12-11",
        markedAt: new Date(),
      });
      mockPrisma.attendance.findMany.mockResolvedValue([
        {
          id: "att-1",
          dateKey: "2026-12-05",
          status: "LEAVE",
          source: "AUTO_WORKLOG_MISSING",
          markedAt: new Date(),
          notes: "No worklog",
          correctionRequestId: null,
        },
      ]);
      mockPrisma.attendanceAuditLog.findMany.mockResolvedValue([
        {
          id: "aud-1",
          dateKey: "2026-12-05",
          actorName: "System (Auto Attendance)",
          actorRole: "SYSTEM",
          action: "AUTO_MARKED_LEAVE",
          source: "AUTO_WORKLOG_MISSING",
          previousStatus: "NONE",
          newStatus: "LEAVE",
          reason: "No worklog submitted",
          occurredAt: new Date(),
        },
      ]);

      const history = await attendanceService.getEmployeeAttendance(U1);
      expect(history.todayWorkLogSubmitted).toBe(true);
      expect(history.autoMarkedLeaveDates).toHaveLength(1);
      expect(history.auditLogs[0].action).toBe("AUTO_MARKED_LEAVE");
    });

    it("deduplicates notifications cleanly on P2002 unique constraint collision", async () => {
      mockPrisma.notification.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: NOTIF_1,
          recipientId: U1,
          title: "Auto Leave",
          message: "Marked leave",
          type: "AUTO_LEAVE_MARKED",
          dedupeKey: "auto-leave:u1:2026-12-05",
          isRead: false,
          createdAt: new Date(),
        });

      const p2002Error = Object.assign(new Error("Unique constraint failed"), {
        code: "P2002",
      });
      mockPrisma.notification.create.mockRejectedValueOnce(p2002Error);

      const notif = await notificationService.create({
        recipient: U1,
        title: "Auto Leave",
        message: "Marked leave",
        type: "AUTO_LEAVE_MARKED",
        dedupeKey: "auto-leave:u1:2026-12-05",
      });

      expect(notif).not.toBeNull();
      expect(notif!._id).toBe(NOTIF_1);
    });
  });

  // =========================================================================
  // 4. Chat, Message Read Receipts & Unread Batch Aggregation
  // =========================================================================
  describe("Chat, Messages & Read Receipts", () => {
    it("creates 1:1 conversation, sends message with initial read receipt, marks read, and aggregates unread counts", async () => {
      mockPrisma.user.findUnique.mockResolvedValue({ id: U2, isActive: true });
      mockPrisma.conversation.findFirst.mockResolvedValue(null);
      mockPrisma.conversation.create.mockResolvedValue({
        id: CONVO_1,
        type: "DIRECT",
        isGlobal: false,
        participants: [{ userId: U1 }, { userId: U2 }],
        lastMessageText: "",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const convo = await chatService.getOrCreateDirectConversation(U1, U2);
      expect(convo._id).toBe(CONVO_1);
      expect(convo.participants).toEqual([U1, U2]);

      mockPrisma.message.create.mockResolvedValue({
        id: MSG_1,
        conversationId: CONVO_1,
        senderId: U1,
        content: "Hello!",
        readReceipts: [{ userId: U1 }],
        createdAt: new Date(),
      });
      mockPrisma.conversation.update.mockResolvedValue({});

      const sent = await chatService.sendMessage(CONVO_1, U1, "Hello!");
      expect(sent.readBy).toEqual([U1]);
      expect(mockPrisma.conversation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: CONVO_1 },
          data: expect.objectContaining({ lastMessageText: "Hello!", lastMessageById: U1 }),
        })
      );

      mockPrisma.$executeRaw.mockResolvedValue(1);
      await chatService.markConversationRead(CONVO_1, U2);
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);

      mockPrisma.message.groupBy.mockResolvedValue([
        { conversationId: CONVO_1, _count: { _all: 3 } },
      ]);
      const unreadMap = await chatService.unreadCountsForUser([CONVO_1], U2);
      expect(unreadMap).toEqual({ [CONVO_1]: 3 });
    });
  });

  // =========================================================================
  // 5. Meetings & WebRTC Calls/Signaling
  // =========================================================================
  describe("Meetings & WebRTC Calls", () => {
    it("schedules a meeting with participants, joins its IN_APP call room, accepts/leaves call, and cleans signals", async () => {
      mockPrisma.meeting.create.mockResolvedValue({
        id: MTG_1,
        title: "Daily Standup",
        organizerId: ADM,
        scheduledAt: new Date("2026-12-12T10:00:00.000Z"),
        durationMinutes: 30,
        meetingType: "IN_APP",
        callType: "VIDEO",
        status: "SCHEDULED",
        participants: [{ userId: U1 }],
        calls: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.notification.findUnique.mockResolvedValue(null);
      mockPrisma.notification.create.mockResolvedValue({
        id: NOTIF_1,
        recipientId: U1,
        title: "New meeting scheduled",
        message: "Daily Standup",
        type: "MEETING_SCHEDULED",
        isRead: false,
        createdAt: new Date(),
      });
      mockPrisma.user.findUnique.mockResolvedValue({
        id: U1,
        isActive: true,
        whatsappOptIn: false,
      });

      const meeting = await meetingService.create({
        title: "Daily Standup",
        organizer: ADM,
        participantIds: [U1, ADM],
        scheduledAt: "2026-12-12T10:00:00.000Z",
        durationMinutes: 30,
        meetingType: "IN_APP",
      });

      expect(meeting._id).toBe(MTG_1);
      expect(meeting.participants).toEqual([U1]);

      mockPrisma.call.findFirst.mockResolvedValue(null);
      mockPrisma.call.create.mockResolvedValue({
        id: CALL_1,
        type: "DIRECT",
        callType: "VIDEO",
        initiatorId: U1,
        status: "RINGING",
        participants: [
          { userId: U1, status: "JOINED", joinedAt: new Date() },
          { userId: U2, status: "RINGING" },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const directCall = await callService.startDirectCall({
        initiatorId: U1,
        targetUserId: U2,
        callType: "VIDEO",
      });
      expect(directCall._id).toBe(CALL_1);
      expect(directCall.status).toBe("RINGING");

      mockPrisma.call.findUnique.mockResolvedValue({
        id: CALL_1,
        type: "DIRECT",
        status: "RINGING",
        participants: [
          { userId: U1, status: "JOINED" },
          { userId: U2, status: "RINGING" },
        ],
      });
      mockPrisma.callParticipant.update.mockResolvedValue({});
      mockPrisma.call.update.mockResolvedValue({
        id: CALL_1,
        type: "DIRECT",
        callType: "VIDEO",
        initiatorId: U1,
        status: "ACTIVE",
        participants: [
          { userId: U1, status: "JOINED" },
          { userId: U2, status: "JOINED" },
        ],
      });

      const accepted = await callService.acceptCall(CALL_1, U2);
      expect(accepted.status).toBe("ACTIVE");

      mockPrisma.call.findUnique.mockResolvedValue({
        id: CALL_1,
        type: "DIRECT",
        status: "ACTIVE",
        participants: [{ userId: U1, status: "JOINED" }],
      });
      mockPrisma.call.update.mockResolvedValue({
        id: CALL_1,
        type: "DIRECT",
        callType: "VIDEO",
        initiatorId: U1,
        status: "ENDED",
        participants: [{ userId: U1, status: "LEFT" }],
      });
      mockPrisma.callSignal.deleteMany.mockResolvedValue({ count: 2 });

      const left = await callService.leaveCall(CALL_1, U1);
      expect(left.status).toBe("ENDED");
      expect(mockPrisma.callSignal.deleteMany).toHaveBeenCalledWith({
        where: { callId: CALL_1 },
      });
    });
  });
});
