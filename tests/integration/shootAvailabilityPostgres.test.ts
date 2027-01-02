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
  "PostgreSQL Integration: Phase 2 Equipment Date-Window Availability",
  () => {
    let pool: Pool;
    let testPrisma: PrismaClient;
    let equipmentService: typeof import("@/services/equipmentService").equipmentService;
    let shootLogService: typeof import("@/services/shootLogService").shootLogService;

    const originalDatabaseUrl = process.env.DATABASE_URL;
    const runId = crypto.randomUUID().slice(0, 8);
    const userEmail = `phase2-test-${runId}@avanflix.local`;
    let userId = "";
    let cameraId = "";

    beforeAll(async () => {
      process.env.DATABASE_URL = rawTestUrl;
      pool = new Pool({ connectionString: rawTestUrl, max: 10 });
      testPrisma = new PrismaClient({ adapter: new PrismaPg(pool) });
      globalThis._prismaPgPool = pool;
      globalThis._prismaClient = testPrisma;

      ({ equipmentService } = await import("@/services/equipmentService"));
      ({ shootLogService } = await import("@/services/shootLogService"));

      const user = await testPrisma.user.create({
        data: {
          name: "Phase 2 PG Test",
          email: userEmail,
          passwordHash: "test-hash",
          role: "ADMIN",
          isActive: true,
        },
      });
      userId = user.id;

      const eq = await testPrisma.equipment.create({
        data: {
          name: `PG Test Camera ${runId}`,
          category: "CAMERA",
          totalQuantity: 5,
          createdById: userId,
          createdByName: user.name,
        },
      });
      cameraId = eq.id;
    });

    beforeEach(async () => {
      await testPrisma.shootLog.deleteMany({ where: { takenById: userId } });
      await testPrisma.systemLock.deleteMany({ where: { key: "equipment_checkout" } });
    });

    afterAll(async () => {
      if (testPrisma) {
        await testPrisma.shootLog.deleteMany({ where: { takenById: userId } }).catch(() => {});
        await testPrisma.equipment.deleteMany({ where: { id: cameraId } }).catch(() => {});
        await testPrisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
        await testPrisma.systemLock.deleteMany({ where: { key: "equipment_checkout" } }).catch(() => {});
        await testPrisma.$disconnect().catch(() => {});
      }
      if (pool) await pool.end().catch(() => {});
      globalThis._prismaClient = undefined;
      globalThis._prismaPgPool = undefined;
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
    });

    it("computes Jan 1-2 / Jan 2 / Jan 3 availability and keeps unreturned shoots non-blocking after endAt", async () => {
      await shootLogService.create({
        shootTitle: "PG Shoot A",
        shootDate: "2026-01-01",
        endDate: "2026-01-02",
        items: [{ equipmentId: cameraId, quantity: 3 }],
        takenBy: { id: userId, name: "Phase 2 PG Test", role: "ADMIN" },
      });
      await shootLogService.create({
        shootTitle: "PG Shoot B",
        shootDate: "2026-01-02",
        items: [{ equipmentId: cameraId, quantity: 2 }],
        takenBy: { id: userId, name: "Phase 2 PG Test", role: "ADMIN" },
      });

      const jan1 = (await equipmentService.list(false, { shootDate: "2026-01-01" })).find(
        (e) => e.id === cameraId
      )!;
      const jan2 = (await equipmentService.list(false, { shootDate: "2026-01-02" })).find(
        (e) => e.id === cameraId
      )!;
      const jan3 = (await equipmentService.list(false, { shootDate: "2026-01-03" })).find(
        (e) => e.id === cameraId
      )!;

      expect(jan1.availableQuantity).toBe(2);
      expect(jan2.availableQuantity).toBe(0);
      expect(jan3.availableQuantity).toBe(5);

      const shootC = await shootLogService.create({
        shootTitle: "PG Shoot C",
        shootDate: "2026-01-03",
        items: [{ equipmentId: cameraId, quantity: 4 }],
        takenBy: { id: userId, name: "Phase 2 PG Test", role: "ADMIN" },
      });
      expect(shootC.status).toBe("OUT");

      const unreturned = await shootLogService.listUnreturned("ADMIN", userId);
      expect(unreturned.length).toBe(3);
    });

    it("enforces concurrent booking limits with PostgreSQL FOR UPDATE + distributed lock", async () => {
      const results = await Promise.allSettled([
        shootLogService.create({
          shootTitle: "PG Race 1",
          shootDate: "2026-07-10",
          items: [{ equipmentId: cameraId, quantity: 4 }],
          takenBy: { id: userId, name: "Phase 2 PG Test", role: "ADMIN" },
        }),
        shootLogService.create({
          shootTitle: "PG Race 2",
          shootDate: "2026-07-10",
          items: [{ equipmentId: cameraId, quantity: 4 }],
          takenBy: { id: userId, name: "Phase 2 PG Test", role: "ADMIN" },
        }),
      ]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    });

    it("persists returnedQuantity and reduces usable stock for MISSING/DAMAGED items", async () => {
      const log = await shootLogService.create({
        shootTitle: "PG Return Test",
        shootDate: "2026-08-01",
        items: [{ equipmentId: cameraId, quantity: 3 }],
        takenBy: { id: userId, name: "Phase 2 PG Test", role: "ADMIN" },
      });

      const returned = await shootLogService.markReturned(log.id, {
        items: [{ equipmentId: cameraId, returnCondition: "MISSING", returnedQuantity: 2 }],
      });
      expect(returned.items[0].returnedQuantity).toBe(2);
      expect(returned.items[0].missingQuantity).toBe(1);

      const future = (await equipmentService.list(false, { shootDate: "2026-08-10" })).find(
        (e) => e.id === cameraId
      )!;
      expect(future.usableQuantity).toBe(4);
      expect(future.availableQuantity).toBe(4);
    });
  }
);
