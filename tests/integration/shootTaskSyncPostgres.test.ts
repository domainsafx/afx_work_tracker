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
  "PostgreSQL Integration: Phase 4 Automatic Shoot Task Creation & Lifecycle Sync",
  () => {
    let pool: Pool;
    let testPrisma: PrismaClient;
    let dopCategoryService: typeof import("@/services/dopCategoryService").dopCategoryService;
    let shootLogService: typeof import("@/services/shootLogService").shootLogService;

    const originalDatabaseUrl = process.env.DATABASE_URL;
    const runId = crypto.randomUUID().slice(0, 8);
    let adminId = "";
    let crewAId = "";
    let crewBId = "";
    let cameraId = "";
    let camCatId = "";
    let manualTaskId = "";

    beforeAll(async () => {
      process.env.DATABASE_URL = rawTestUrl;
      pool = new Pool({ connectionString: rawTestUrl, max: 10 });
      testPrisma = new PrismaClient({ adapter: new PrismaPg(pool) });
      globalThis._prismaPgPool = pool;
      globalThis._prismaClient = testPrisma;

      ({ dopCategoryService } = await import("@/services/dopCategoryService"));
      ({ shootLogService } = await import("@/services/shootLogService"));

      const [admin, crewA, crewB] = await Promise.all([
        testPrisma.user.create({
          data: {
            name: "P4 Admin",
            email: `p4-admin-${runId}@avanflix.local`,
            passwordHash: "hash",
            role: "ADMIN",
            department: "Production",
            isActive: true,
          },
        }),
        testPrisma.user.create({
          data: {
            name: "P4 Crew A",
            email: `p4-crewa-${runId}@avanflix.local`,
            passwordHash: "hash",
            role: "EMPLOYEE",
            department: "Camera",
            isActive: true,
          },
        }),
        testPrisma.user.create({
          data: {
            name: "P4 Crew B",
            email: `p4-crewb-${runId}@avanflix.local`,
            passwordHash: "hash",
            role: "EMPLOYEE",
            department: "Lighting",
            isActive: true,
          },
        }),
      ]);
      adminId = admin.id;
      crewAId = crewA.id;
      crewBId = crewB.id;

      const eq = await testPrisma.equipment.create({
        data: {
          name: `P4 Camera ${runId}`,
          category: "CAMERA",
          totalQuantity: 10,
          createdById: adminId,
          createdByName: admin.name,
        },
      });
      cameraId = eq.id;

      const cat = await dopCategoryService.create({
        name: `P4 Camera Op ${runId}`,
        code: `P4_CAM_${runId.toUpperCase()}`,
      });
      camCatId = cat.id;

      await dopCategoryService.setUserCategories(crewAId, [camCatId]);
      await dopCategoryService.setUserCategories(crewBId, [camCatId]);

      const manualTask = await testPrisma.task.create({
        data: {
          title: `Manual Task ${runId}`,
          description: "Unrelated manual task",
          department: "Camera",
          assignedToId: crewAId,
          createdById: adminId,
          startDate: new Date("2026-10-01T00:00:00.000Z"),
          deadline: new Date("2026-10-02T00:00:00.000Z"),
          status: "IN_PROGRESS",
        },
      });
      manualTaskId = manualTask.id;
    });

    beforeEach(async () => {
      await testPrisma.task.deleteMany({
        where: { shootLogId: { not: null } },
      });
      await testPrisma.shootLog.deleteMany({ where: { takenById: adminId } });
      await testPrisma.systemLock.deleteMany({ where: { key: "equipment_checkout" } });
    });

    afterAll(async () => {
      if (testPrisma) {
        await testPrisma.task
          .deleteMany({
            where: {
              OR: [{ id: manualTaskId }, { createdById: adminId }],
            },
          })
          .catch(() => {});
        await testPrisma.shootLog.deleteMany({ where: { takenById: adminId } }).catch(() => {});
        await testPrisma.userDopCategory
          .deleteMany({ where: { userId: { in: [crewAId, crewBId] } } })
          .catch(() => {});
        await testPrisma.dopCategory.deleteMany({ where: { id: camCatId } }).catch(() => {});
        await testPrisma.equipment.deleteMany({ where: { id: cameraId } }).catch(() => {});
        await testPrisma.user
          .deleteMany({ where: { id: { in: [adminId, crewAId, crewBId] } } })
          .catch(() => {});
        await testPrisma.systemLock.deleteMany({ where: { key: "equipment_checkout" } }).catch(() => {});
        await testPrisma.$disconnect().catch(() => {});
      }
      if (pool) await pool.end().catch(() => {});
      globalThis._prismaClient = undefined;
      globalThis._prismaPgPool = undefined;
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
    });

    it("creates one task per assignment, none without assignments, and stays idempotent under repeated/concurrent sync", async () => {
      const noCrew = await shootLogService.create({
        shootTitle: "No Crew Shoot",
        shootDate: "2026-10-10",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        takenBy: { id: adminId, name: "P4 Admin", role: "ADMIN" },
      });
      expect(await testPrisma.task.count({ where: { shootLogId: noCrew.id } })).toBe(0);

      const withCrew = await shootLogService.create({
        shootTitle: "Multi Crew Shoot",
        shootDate: "2026-10-12",
        location: "Studio 1",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        assignments: [
          { userId: crewAId, dopCategoryId: camCatId, roleNote: "A-Cam" },
          { userId: crewBId, dopCategoryId: camCatId, roleNote: "B-Cam" },
        ],
        takenBy: { id: adminId, name: "P4 Admin", role: "ADMIN" },
      });

      const tasks = await testPrisma.task.findMany({
        where: { shootLogId: withCrew.id },
        include: { timeline: true },
      });
      expect(tasks).toHaveLength(2);
      expect(tasks.every((t) => t.shootAssignmentId !== null)).toBe(true);
      expect(tasks.every((t) => t.timeline.length === 1)).toBe(true);
      expect(tasks.find((t) => t.assignedToId === crewAId)?.department).toBe("Camera");

      // Repeated & concurrent syncShootTasks must never duplicate tasks
      await Promise.all([
        shootLogService.syncShootTasks(withCrew.id, { id: adminId, name: "P4 Admin" }),
        shootLogService.syncShootTasks(withCrew.id, { id: adminId, name: "P4 Admin" }),
      ]);
      expect(await testPrisma.task.count({ where: { shootLogId: withCrew.id } })).toBe(2);
    });

    it("updates linked tasks on reschedule while preserving status, timeline, and unrelated manual tasks", async () => {
      const shoot = await shootLogService.create({
        shootTitle: "Reschedule Shoot",
        shootDate: "2026-10-15",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
        takenBy: { id: adminId, name: "P4 Admin", role: "ADMIN" },
      });

      const taskBefore = await testPrisma.task.findFirstOrThrow({
        where: { shootLogId: shoot.id },
      });
      await testPrisma.task.update({
        where: { id: taskBefore.id },
        data: { status: "IN_PROGRESS" },
      });

      const rescheduled = await shootLogService.update(
        shoot.id,
        { shootDate: "2026-10-20", endDate: "2026-10-21" },
        { id: adminId, name: "P4 Admin" }
      );

      const taskAfter = await testPrisma.task.findUniqueOrThrow({
        where: { id: taskBefore.id },
        include: { timeline: true },
      });
      expect(taskAfter.status).toBe("IN_PROGRESS");
      expect(taskAfter.startDate).toEqual(rescheduled.startAt);
      expect(taskAfter.deadline).toEqual(rescheduled.endAt);
      expect(taskAfter.timeline.length).toBeGreaterThanOrEqual(2);

      // Unrelated manual task untouched
      const manual = await testPrisma.task.findUniqueOrThrow({
        where: { id: manualTaskId },
      });
      expect(manual.status).toBe("IN_PROGRESS");
      expect(manual.shootLogId).toBeNull();
    });

    it("cancels removed member pending task, preserves completed tasks, and creates task for new member", async () => {
      const shoot = await shootLogService.create({
        shootTitle: "Reassign Shoot",
        shootDate: "2026-11-01",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
        takenBy: { id: adminId, name: "P4 Admin", role: "ADMIN" },
      });

      const crewATask = await testPrisma.task.findFirstOrThrow({
        where: { shootLogId: shoot.id, assignedToId: crewAId },
      });

      // Replace crewA -> crewB
      await shootLogService.update(
        shoot.id,
        { assignments: [{ userId: crewBId, dopCategoryId: camCatId }] },
        { id: adminId, name: "P4 Admin" }
      );

      const crewATaskAfter = await testPrisma.task.findUniqueOrThrow({
        where: { id: crewATask.id },
        include: { timeline: true },
      });
      expect(crewATaskAfter.status).toBe("CANCELLED");
      expect(crewATaskAfter.shootAssignmentId).toBeNull();
      expect(crewATaskAfter.shootLogId).toBe(shoot.id);
      expect(crewATaskAfter.timeline.some((e) => e.action.includes("Removed"))).toBe(true);

      const crewBTask = await testPrisma.task.findFirstOrThrow({
        where: { shootLogId: shoot.id, assignedToId: crewBId },
      });
      expect(crewBTask.status).toBe("PENDING");

      // Mark crewB's task COMPLETED, then remove crewB -> completed task must remain COMPLETED!
      await testPrisma.task.update({
        where: { id: crewBTask.id },
        data: { status: "COMPLETED" },
      });
      await shootLogService.update(
        shoot.id,
        { assignments: [] },
        { id: adminId, name: "P4 Admin" }
      );
      const crewBTaskAfter = await testPrisma.task.findUniqueOrThrow({
        where: { id: crewBTask.id },
      });
      expect(crewBTaskAfter.status).toBe("COMPLETED");
      expect(crewBTaskAfter.shootLogId).toBe(shoot.id);
    });

    it("cancels pending tasks on shoot cancellation, preserves completed tasks and assignments, and avoids duplicate timeline entries", async () => {
      const shoot = await shootLogService.create({
        shootTitle: "Cancel Sync Shoot",
        shootDate: "2026-11-15",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        assignments: [
          { userId: crewAId, dopCategoryId: camCatId },
          { userId: crewBId, dopCategoryId: camCatId },
        ],
        takenBy: { id: adminId, name: "P4 Admin", role: "ADMIN" },
      });

      const taskB = await testPrisma.task.findFirstOrThrow({
        where: { shootLogId: shoot.id, assignedToId: crewBId },
      });
      await testPrisma.task.update({
        where: { id: taskB.id },
        data: { status: "COMPLETED" },
      });

      const cancelled = await shootLogService.update(
        shoot.id,
        { cancel: true, cancelReason: "Weather" },
        { id: adminId, name: "P4 Admin" }
      );
      expect(cancelled.assignments).toHaveLength(2);

      const taskA = await testPrisma.task.findFirstOrThrow({
        where: { shootLogId: shoot.id, assignedToId: crewAId },
        include: { timeline: true },
      });
      const taskBAfter = await testPrisma.task.findUniqueOrThrow({
        where: { id: taskB.id },
        include: { timeline: true },
      });
      expect(taskA.status).toBe("CANCELLED");
      expect(taskBAfter.status).toBe("COMPLETED");
      const timelineCountBefore = taskA.timeline.length;

      // Repeated cancel rejects, and repeated syncShootTasks adds zero duplicate timeline entries
      await expect(
        shootLogService.update(shoot.id, { cancel: true }, { id: adminId, name: "P4 Admin" })
      ).rejects.toThrow(/already cancelled/);
      await shootLogService.syncShootTasks(shoot.id, { id: adminId, name: "P4 Admin" });

      const taskAAfterSync = await testPrisma.task.findUniqueOrThrow({
        where: { id: taskA.id },
        include: { timeline: true },
      });
      expect(taskAAfterSync.timeline).toHaveLength(timelineCountBefore);
    });

    it("handles duplicate shootAssignmentId conflict inside a transaction without 25P02 abort and keeps shoot immutable on employee task updates", async () => {
      const { taskService } = await import("@/services/taskService");

      const shoot = await shootLogService.create({
        shootTitle: "Conflict & Task Update Shoot",
        shootDate: "2026-12-10",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
        takenBy: { id: adminId, name: "P4 Admin", role: "ADMIN" },
      });

      // Re-run syncShootTasks (exercises ON CONFLICT DO NOTHING inside prisma.$transaction)
      await shootLogService.syncShootTasks(shoot.id, {
        id: adminId,
        name: "P4 Admin",
      });
      const linkedTask = await testPrisma.task.findFirstOrThrow({
        where: { shootLogId: shoot.id, assignedToId: crewAId },
        include: { timeline: true },
      });
      expect(linkedTask.timeline).toHaveLength(1);

      // Employee updates stage and completes the shoot-linked task -> ShootLog must remain unchanged
      const staged = await taskService.updateStage(
        linkedTask.id,
        "WIP",
        { id: crewAId, name: "P4 Crew A" },
        { note: "Working on footage" }
      );
      expect(staged?.stage).toBe("WIP");

      const completed = await taskService.submitProgressUpdate(
        linkedTask.id,
        { status: "COMPLETED", progressPercent: 100, workDone: "Delivered" },
        { id: crewAId, name: "P4 Crew A" }
      );
      expect(completed?.status).toBe("COMPLETED");

      const shootAfter = await testPrisma.shootLog.findUniqueOrThrow({
        where: { id: shoot.id },
        include: { assignments: true },
      });
      expect(shootAfter.startAt).toEqual(shoot.startAt);
      expect(shootAfter.endAt).toEqual(shoot.endAt);
      expect(shootAfter.cancelledAt).toBeNull();
      expect(shootAfter.assignments).toHaveLength(1);
    });
  }
);
