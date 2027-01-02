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
  "PostgreSQL Integration: Phase 3 DOP Categories & Conflict-Safe Assignments",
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
    let inactiveId = "";
    let cameraId = "";
    let camCatId = "";
    let droneCatId = "";

    beforeAll(async () => {
      process.env.DATABASE_URL = rawTestUrl;
      pool = new Pool({ connectionString: rawTestUrl, max: 10 });
      testPrisma = new PrismaClient({ adapter: new PrismaPg(pool) });
      globalThis._prismaPgPool = pool;
      globalThis._prismaClient = testPrisma;

      ({ dopCategoryService } = await import("@/services/dopCategoryService"));
      ({ shootLogService } = await import("@/services/shootLogService"));

      const [admin, crewA, crewB, inactive] = await Promise.all([
        testPrisma.user.create({
          data: {
            name: "PG P3 Admin",
            email: `p3-admin-${runId}@avanflix.local`,
            passwordHash: "hash",
            role: "ADMIN",
            isActive: true,
          },
        }),
        testPrisma.user.create({
          data: {
            name: "PG Crew A",
            email: `p3-crewa-${runId}@avanflix.local`,
            passwordHash: "hash",
            role: "EMPLOYEE",
            isActive: true,
          },
        }),
        testPrisma.user.create({
          data: {
            name: "PG Crew B",
            email: `p3-crewb-${runId}@avanflix.local`,
            passwordHash: "hash",
            role: "EMPLOYEE",
            isActive: true,
          },
        }),
        testPrisma.user.create({
          data: {
            name: "PG Inactive",
            email: `p3-inactive-${runId}@avanflix.local`,
            passwordHash: "hash",
            role: "EMPLOYEE",
            isActive: false,
          },
        }),
      ]);

      adminId = admin.id;
      crewAId = crewA.id;
      crewBId = crewB.id;
      inactiveId = inactive.id;

      const eq = await testPrisma.equipment.create({
        data: {
          name: `P3 Camera ${runId}`,
          category: "CAMERA",
          totalQuantity: 10,
          createdById: adminId,
          createdByName: admin.name,
        },
      });
      cameraId = eq.id;

      const camCat = await dopCategoryService.create({
        name: `Camera Operator ${runId}`,
        code: `CAM_${runId.toUpperCase()}`,
      });
      const droneCat = await dopCategoryService.create({
        name: `Drone Pilot ${runId}`,
        code: `DRONE_${runId.toUpperCase()}`,
      });
      camCatId = camCat.id;
      droneCatId = droneCat.id;

      await dopCategoryService.setUserCategories(crewAId, [camCatId]);
      await dopCategoryService.setUserCategories(crewBId, [droneCatId]);
    });

    beforeEach(async () => {
      await testPrisma.task.deleteMany({
        where: { assignedToId: { in: [crewAId, crewBId, inactiveId] } },
      });
      await testPrisma.shootLog.deleteMany({ where: { takenById: adminId } });
      await testPrisma.systemLock.deleteMany({ where: { key: "equipment_checkout" } });
    });

    afterAll(async () => {
      if (testPrisma) {
        await testPrisma.shootLog.deleteMany({ where: { takenById: adminId } }).catch(() => {});
        await testPrisma.userDopCategory
          .deleteMany({ where: { userId: { in: [crewAId, crewBId, inactiveId] } } })
          .catch(() => {});
        await testPrisma.dopCategory
          .deleteMany({ where: { id: { in: [camCatId, droneCatId] } } })
          .catch(() => {});
        await testPrisma.equipment.deleteMany({ where: { id: cameraId } }).catch(() => {});
        await testPrisma.user
          .deleteMany({ where: { id: { in: [adminId, crewAId, crewBId, inactiveId] } } })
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

    it("rejects overlapping assignment, inactive member, and missing DOP qualification, while allowing exact boundary", async () => {
      // Inactive employee rejected
      await expect(
        shootLogService.create({
          shootTitle: "Inactive Crew Shoot",
          shootDate: "2026-09-01",
          items: [{ equipmentId: cameraId, quantity: 1 }],
          assignments: [{ userId: inactiveId, dopCategoryId: camCatId }],
          takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
        })
      ).rejects.toThrow(/inactive/);

      // Unqualified category rejected (crewA has CAM, not DRONE)
      await expect(
        shootLogService.create({
          shootTitle: "Wrong Category Shoot",
          shootDate: "2026-09-01",
          items: [{ equipmentId: cameraId, quantity: 1 }],
          assignments: [{ userId: crewAId, dopCategoryId: droneCatId }],
          takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
        })
      ).rejects.toThrow(/does not hold/);

      // Valid shoot on Sep 1-2
      const shoot1 = await shootLogService.create({
        shootTitle: "PG Shoot 1",
        shootDate: "2026-09-01",
        endDate: "2026-09-02",
        items: [{ equipmentId: cameraId, quantity: 2 }],
        assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
        takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
      });
      expect(shoot1.assignments).toHaveLength(1);

      // Overlapping Sep 2 assignment rejected (409 conflict error)
      await expect(
        shootLogService.create({
          shootTitle: "PG Shoot Overlap",
          shootDate: "2026-09-02",
          items: [{ equipmentId: cameraId, quantity: 1 }],
          assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
          takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
        })
      ).rejects.toThrow(/already assigned to overlapping shoot/);

      // Exact boundary Sep 3 assignment succeeds!
      const shootBoundary = await shootLogService.create({
        shootTitle: "PG Shoot Boundary",
        shootDate: "2026-09-03",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
        takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
      });
      expect(shootBoundary.assignments).toHaveLength(1);
    });

    it("enforces reschedule conflict check and releases conflicts on cancellation while preserving assignments", async () => {
      const s1 = await shootLogService.create({
        shootTitle: "Reschedule Target",
        shootDate: "2026-10-01",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
        takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
      });
      const s2 = await shootLogService.create({
        shootTitle: "Existing Oct 5",
        shootDate: "2026-10-05",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
        takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
      });

      // Rescheduling s1 onto Oct 5 must fail with conflict
      await expect(
        shootLogService.update(s1.id, { shootDate: "2026-10-05" })
      ).rejects.toThrow(/already assigned to overlapping shoot/);

      // Cancelling s2 preserves its assignments and releases Oct 5 for s1!
      const cancelled = await shootLogService.update(s2.id, {
        cancel: true,
        cancelReason: "Client postponed",
      });
      expect(cancelled.cancelledAt).toBeTruthy();
      expect(cancelled.assignments).toHaveLength(1);

      const rescheduled = await shootLogService.update(s1.id, {
        shootDate: "2026-10-05",
      });
      expect(rescheduled.shootDateKey).toBe("2026-10-05");
    });

    it("prevents concurrent overlapping shoot assignments for the same employee in PostgreSQL", async () => {
      const results = await Promise.allSettled([
        shootLogService.create({
          shootTitle: "Concurrent Crew 1",
          shootDate: "2026-11-12",
          items: [{ equipmentId: cameraId, quantity: 1 }],
          assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
          takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
        }),
        shootLogService.create({
          shootTitle: "Concurrent Crew 2",
          shootDate: "2026-11-12",
          items: [{ equipmentId: cameraId, quantity: 1 }],
          assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
          takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
        }),
      ]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
      expect(
        await testPrisma.task.count({ where: { assignedToId: crewAId } })
      ).toBe(1);
    });

    it("replaces shoot assignments on update and frees the removed member for that window", async () => {
      const shoot = await shootLogService.create({
        shootTitle: "Reassignable Shoot",
        shootDate: "2026-12-01",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
        takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
      });

      const replaced = await shootLogService.update(shoot.id, {
        assignments: [{ userId: crewBId, dopCategoryId: droneCatId, roleNote: "Drone lead" }],
      });
      expect(replaced.assignments).toHaveLength(1);
      expect(replaced.assignments[0].userId).toBe(crewBId);
      expect(replaced.assignments[0].roleNote).toBe("Drone lead");

      // Removed crewA is now free on 2026-12-01
      const crewANewShoot = await shootLogService.create({
        shootTitle: "Crew A Freed Shoot",
        shootDate: "2026-12-01",
        items: [{ equipmentId: cameraId, quantity: 1 }],
        assignments: [{ userId: crewAId, dopCategoryId: camCatId }],
        takenBy: { id: adminId, name: "PG P3 Admin", role: "ADMIN" },
      });
      expect(crewANewShoot.assignments[0].userId).toBe(crewAId);
    });
  }
);
