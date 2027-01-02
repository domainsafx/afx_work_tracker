import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  computePeakConcurrentReserved,
  resolveShootBookingWindow,
} from "@/services/equipmentService";
import { getISTDayBoundsInUTC } from "@/lib/timezone";

interface MemEquipment {
  id: string;
  name: string;
  category: "CAMERA";
  totalQuantity: number;
  isActive: boolean;
  createdById: string;
  createdByName: string;
}

interface MemShootLog {
  id: string;
  shootTitle: string;
  shootDate: Date;
  startAt: Date;
  endAt: Date;
  shootDateKey: string;
  location: string | null;
  takenById: string;
  takenByName: string;
  takenByRole: "ADMIN" | "EMPLOYEE" | "SUPER_ADMIN";
  status: "OUT" | "RETURNED";
  checkedOutAt: Date;
  returnedAt: Date | null;
  returnNote: string | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MemShootLogItem {
  id: string;
  shootLogId: string;
  equipmentId: string;
  equipmentName: string;
  category: "CAMERA";
  quantity: number;
  returnedQuantity: number | null;
  takeNote: string | null;
  returnCondition: "OK" | "DAMAGED" | "MISSING" | null;
  returnNote: string | null;
}

const { state, mockPrisma } = vi.hoisted(() => {
  const testState = {
    equipment: new Map<string, MemEquipment>(),
    shoots: new Map<string, MemShootLog>(),
    items: new Map<string, MemShootLogItem>(),
    seq: 0,
    session: {
      user: { id: "11111111-1111-4111-8111-111111111101", name: "Admin", role: "ADMIN" },
    },
  };

  function nextUuid(prefix: string) {
    testState.seq += 1;
    return `${prefix}-0000-4000-8000-${String(testState.seq).padStart(12, "0")}`;
  }

  function hydrateShoot(s: MemShootLog) {
    return {
      ...s,
      items: Array.from(testState.items.values()).filter((i) => i.shootLogId === s.id),
    };
  }

  const client: any = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join(" ");
      if (sql.includes('SELECT "key" FROM "system_locks"')) return [{ key: "equipment_checkout" }];
      if (sql.includes('UPDATE "system_locks"')) return [{ key: "equipment_checkout" }];
      if (sql.includes('FROM "equipment"')) {
        return Array.from(testState.equipment.values()).map((e) => ({
          id: e.id,
          name: e.name,
          category: e.category,
          totalQuantity: e.totalQuantity,
        }));
      }
      return [];
    }),
    equipment: {
      findMany: vi.fn(async ({ where }: any) => {
        return Array.from(testState.equipment.values()).filter((e) =>
          where?.isActive === undefined ? true : e.isActive === where.isActive
        );
      }),
    },
    shootLogItem: {
      findMany: vi.fn(async ({ where }: any) => {
        const result: any[] = [];
        for (const item of testState.items.values()) {
          if (where?.equipmentId?.in && !where.equipmentId.in.includes(item.equipmentId)) {
            continue;
          }
          const shoot = testState.shoots.get(item.shootLogId);
          if (!shoot) continue;

          const slWhere = where?.shootLog;
          if (slWhere) {
            if (slWhere.cancelledAt === null && shoot.cancelledAt !== null) continue;
            if (slWhere.status !== undefined && shoot.status !== slWhere.status) continue;
            if (slWhere.id?.not && shoot.id === slWhere.id.not) continue;
            if (slWhere.startAt?.lt && !(shoot.startAt < slWhere.startAt.lt)) continue;
            if (slWhere.endAt?.gt && !(shoot.endAt > slWhere.endAt.gt)) continue;
          }

          if (where?.OR) {
            const matchesOr = where.OR.some((clause: any) => {
              if (clause.returnCondition?.in) {
                return clause.returnCondition.in.includes(item.returnCondition);
              }
              if (clause.returnedQuantity?.not === null) {
                return item.returnedQuantity !== null;
              }
              return false;
            });
            if (!matchesOr) continue;
          }

          result.push({
            ...item,
            shootLog: { startAt: shoot.startAt, endAt: shoot.endAt },
          });
        }
        return result;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const row = testState.items.get(where.id);
        if (!row) throw new Error("Not found");
        Object.assign(row, data);
        return row;
      }),
    },
    shootLog: {
      create: vi.fn(async ({ data }: any) => {
        const id = nextUuid("aaaaaaaa");
        const now = new Date();
        const row: MemShootLog = {
          id,
          shootTitle: data.shootTitle,
          shootDate: data.shootDate,
          startAt: data.startAt,
          endAt: data.endAt,
          shootDateKey: data.shootDateKey,
          location: data.location ?? null,
          takenById: data.takenById,
          takenByName: data.takenByName,
          takenByRole: data.takenByRole,
          status: data.status,
          checkedOutAt: data.checkedOutAt ?? now,
          returnedAt: null,
          returnNote: null,
          cancelledAt: null,
          cancelReason: null,
          createdAt: now,
          updatedAt: now,
        };
        testState.shoots.set(id, row);
        for (const item of data.items.create) {
          const itemId = nextUuid("bbbbbbbb");
          testState.items.set(itemId, {
            id: itemId,
            shootLogId: id,
            equipmentId: item.equipmentId,
            equipmentName: item.equipmentName,
            category: item.category,
            quantity: item.quantity,
            returnedQuantity: null,
            takeNote: item.takeNote ?? null,
            returnCondition: null,
            returnNote: null,
          });
        }
        return hydrateShoot(row);
      }),
      findUnique: vi.fn(async ({ where }: any) => {
        const row = testState.shoots.get(where.id);
        return row ? hydrateShoot(row) : null;
      }),
      findUniqueOrThrow: vi.fn(async ({ where }: any) => {
        const row = testState.shoots.get(where.id);
        if (!row) throw new Error("Not found");
        return hydrateShoot(row);
      }),
      findMany: vi.fn(async ({ where }: any) => {
        return Array.from(testState.shoots.values())
          .filter((s) => {
            if (where?.status && s.status !== where.status) return false;
            if (where?.cancelledAt === null && s.cancelledAt !== null) return false;
            if (where?.endAt?.lte && !(s.endAt <= where.endAt.lte)) return false;
            if (where?.startAt?.lt && !(s.startAt < where.startAt.lt)) return false;
            if (where?.endAt?.gt && !(s.endAt > where.endAt.gt)) return false;
            return true;
          })
          .map(hydrateShoot);
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const row = testState.shoots.get(where.id);
        if (!row || row.status !== where.status) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
    },
  };

  client.$transaction = vi.fn(async (fn: (tx: any) => Promise<unknown>) => fn(client));
  return { state: testState, mockPrisma: client };
});

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma, default: mockPrisma }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => state.session) }));
vi.mock("@/lib/distributedLock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/distributedLock")>();
  let chain = Promise.resolve();
  return {
    ...actual,
    withDistributedLock: vi.fn(async (key: string, fn: (ctx: any) => Promise<unknown>) => {
      const run = chain.then(() =>
        fn({ key, token: "lock-token", signal: new AbortController().signal })
      );
      chain = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    }),
  };
});

import { equipmentService } from "@/services/equipmentService";
import { shootLogService } from "@/services/shootLogService";
import { GET as equipmentGET } from "@/app/api/equipment/route";
import { GET as shootsGET, POST as shootsPOST } from "@/app/api/shoots/route";
import { PATCH as returnPATCH } from "@/app/api/shoots/[id]/return/route";

const CAMERA_ID = "55555555-5555-4555-8555-555555555501";
const USER_ID = "11111111-1111-4111-8111-111111111101";

describe("Phase 2: Equipment Date-Window Availability & Unreturned Tracking", () => {
  beforeEach(() => {
    state.equipment.clear();
    state.shoots.clear();
    state.items.clear();
    state.seq = 0;
    state.equipment.set(CAMERA_ID, {
      id: CAMERA_ID,
      name: "Cinema Camera",
      category: "CAMERA",
      totalQuantity: 5,
      isActive: true,
      createdById: USER_ID,
      createdByName: "Admin",
    });
  });

  it("uses half-open IST bounds [startAt, endAt) so ending at Jan 3 00:00 IST does not overlap Jan 3", () => {
    const winA = resolveShootBookingWindow({ shootDate: "2026-01-01", endDate: "2026-01-02" });
    const winC = resolveShootBookingWindow({ shootDate: "2026-01-03" });

    expect(winA.startAt).toEqual(getISTDayBoundsInUTC("2026-01-01").startUtc);
    expect(winA.endAt).toEqual(getISTDayBoundsInUTC("2026-01-03").startUtc);
    expect(winA.endAt.getTime()).toBe(winC.startAt.getTime());

    // Peak reserved across Jan 3 when Shoot A occupies [Jan 1, Jan 3) must be 0
    const peakOnJan3 = computePeakConcurrentReserved(
      [{ startAt: winA.startAt, endAt: winA.endAt, quantity: 5 }],
      winC.startAt,
      winC.endAt
    );
    expect(peakOnJan3).toBe(0);
  });

  it("matches the Jan 1-2 / Jan 2 / Jan 3 availability example regardless of OUT return status", async () => {
    // Shoot A: Jan 1-2, quantity 3 (left OUT / unreturned)
    await shootLogService.create({
      shootTitle: "Shoot A",
      shootDate: "2026-01-01",
      endDate: "2026-01-02",
      items: [{ equipmentId: CAMERA_ID, quantity: 3 }],
      takenBy: { id: USER_ID, name: "Admin", role: "ADMIN" },
    });

    // Jan 1 availability: 5 - 3 = 2
    const jan1BeforeB = await equipmentService.list(false, { shootDate: "2026-01-01" });
    expect(jan1BeforeB[0].availableQuantity).toBe(2);

    // Shoot B: Jan 2, quantity 2 (left OUT / unreturned)
    await shootLogService.create({
      shootTitle: "Shoot B",
      shootDate: "2026-01-02",
      items: [{ equipmentId: CAMERA_ID, quantity: 2 }],
      takenBy: { id: USER_ID, name: "Admin", role: "ADMIN" },
    });

    // Jan 1: 2 available; Jan 2: 0 available; Jan 3: 5 available!
    expect((await equipmentService.list(false, { shootDate: "2026-01-01" }))[0].availableQuantity).toBe(2);
    expect((await equipmentService.list(false, { shootDate: "2026-01-02" }))[0].availableQuantity).toBe(0);
    expect((await equipmentService.list(false, { shootDate: "2026-01-03" }))[0].availableQuantity).toBe(5);

    // Jan 2 booking for 1 more must be rejected
    await expect(
      shootLogService.create({
        shootTitle: "Shoot B Overflow",
        shootDate: "2026-01-02",
        items: [{ equipmentId: CAMERA_ID, quantity: 1 }],
        takenBy: { id: USER_ID, name: "Admin", role: "ADMIN" },
      })
    ).rejects.toThrow(/Only 0 of "Cinema Camera" available/);

    // Shoot C: Jan 3, quantity 4 succeeds even though Shoot A and Shoot B were never returned
    const shootC = await shootLogService.create({
      shootTitle: "Shoot C",
      shootDate: "2026-01-03",
      items: [{ equipmentId: CAMERA_ID, quantity: 4 }],
      takenBy: { id: USER_ID, name: "Admin", role: "ADMIN" },
    });
    expect(shootC.status).toBe("OUT");
    expect((await equipmentService.list(false, { shootDate: "2026-01-03" }))[0].availableQuantity).toBe(1);
  });

  it("keeps expired unreturned shoots visible in listUnreturned without auto-returning them", async () => {
    const pastShoot = await shootLogService.create({
      shootTitle: "Past Shoot",
      shootDate: "2025-01-01",
      items: [{ equipmentId: CAMERA_ID, quantity: 4 }],
      takenBy: { id: USER_ID, name: "Admin", role: "ADMIN" },
    });
    expect(pastShoot.status).toBe("OUT");

    const unreturned = await shootLogService.listUnreturned("ADMIN", USER_ID);
    expect(unreturned).toHaveLength(1);
    expect(unreturned[0].id).toBe(pastShoot.id);
    expect(unreturned[0].status).toBe("OUT");
    expect(unreturned[0].isUnreturned).toBe(true);

    // Future date remains unblocked despite missing return
    const futureList = await equipmentService.list(false, { shootDate: "2026-02-01" });
    expect(futureList[0].availableQuantity).toBe(5);
  });

  it("excludes cancelled bookings from reserving equipment", async () => {
    const created = await shootLogService.create({
      shootTitle: "Cancelled Shoot",
      shootDate: "2026-03-10",
      items: [{ equipmentId: CAMERA_ID, quantity: 5 }],
      takenBy: { id: USER_ID, name: "Admin", role: "ADMIN" },
    });
    expect((await equipmentService.list(false, { shootDate: "2026-03-10" }))[0].availableQuantity).toBe(0);

    state.shoots.get(created.id)!.cancelledAt = new Date();
    expect((await equipmentService.list(false, { shootDate: "2026-03-10" }))[0].availableQuantity).toBe(5);
  });

  it("tracks returnedQuantity, rejects exceeding checked-out quantity, and deducts DAMAGED/MISSING stock", async () => {
    const log = await shootLogService.create({
      shootTitle: "Damaged/Missing Test",
      shootDate: "2026-04-01",
      items: [{ equipmentId: CAMERA_ID, quantity: 3 }],
      takenBy: { id: USER_ID, name: "Admin", role: "ADMIN" },
    });

    // Reject returnedQuantity > quantity
    await expect(
      shootLogService.markReturned(log.id, {
        items: [{ equipmentId: CAMERA_ID, returnCondition: "OK", returnedQuantity: 4 }],
      })
    ).rejects.toThrow(/must be between 0 and 3/);

    // Partial return with MISSING (2 returned, 1 missing)
    const returned = await shootLogService.markReturned(log.id, {
      items: [{ equipmentId: CAMERA_ID, returnCondition: "MISSING", returnedQuantity: 2 }],
    });
    expect(returned.status).toBe("RETURNED");
    expect(returned.items[0].returnedQuantity).toBe(2);
    expect(returned.items[0].missingQuantity).toBe(1);

    // 1 missing unit is no longer usable stock -> usableQuantity = 4, available on future date = 4
    const futureCatalog = await equipmentService.list(false, { shootDate: "2026-04-10" });
    expect(futureCatalog[0].damagedOrMissingQuantity).toBe(1);
    expect(futureCatalog[0].usableQuantity).toBe(4);
    expect(futureCatalog[0].availableQuantity).toBe(4);

    // Now return another shoot marked DAMAGED (qty 2) -> total damagedOrMissing = 3, usable = 2
    const log2 = await shootLogService.create({
      shootTitle: "Damaged Shoot",
      shootDate: "2026-04-05",
      items: [{ equipmentId: CAMERA_ID, quantity: 2 }],
      takenBy: { id: USER_ID, name: "Admin", role: "ADMIN" },
    });
    await shootLogService.markReturned(log2.id, {
      items: [{ equipmentId: CAMERA_ID, returnCondition: "DAMAGED", returnedQuantity: 2 }],
    });

    const afterDamage = await equipmentService.list(false, { shootDate: "2026-04-10" });
    expect(afterDamage[0].damagedOrMissingQuantity).toBe(3);
    expect(afterDamage[0].usableQuantity).toBe(2);
    expect(afterDamage[0].availableQuantity).toBe(2);
  });

  it("serializes concurrent overlapping bookings so total reserved never exceeds stock", async () => {
    const results = await Promise.allSettled([
      shootLogService.create({
        shootTitle: "Concurrent 1",
        shootDate: "2026-05-10",
        items: [{ equipmentId: CAMERA_ID, quantity: 3 }],
        takenBy: { id: USER_ID, name: "Admin", role: "ADMIN" },
      }),
      shootLogService.create({
        shootTitle: "Concurrent 2",
        shootDate: "2026-05-10",
        items: [{ equipmentId: CAMERA_ID, quantity: 3 }],
        takenBy: { id: USER_ID, name: "Admin", role: "ADMIN" },
      }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect((await equipmentService.list(false, { shootDate: "2026-05-10" }))[0].availableQuantity).toBe(2);
  });

  it("preserves checkout, availability query, unreturned scope, and return API route compatibility", async () => {
    // Legacy POST /api/shoots payload (shootDate only)
    const createRes = await shootsPOST(
      new NextRequest("http://localhost/api/shoots", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          shootTitle: "API Compat Shoot",
          shootDate: "2025-02-01",
          items: [{ equipmentId: CAMERA_ID, quantity: 2 }],
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();

    // GET /api/equipment with date window
    const eqRes = await equipmentGET(
      new NextRequest("http://localhost/api/equipment?startDate=2025-02-01&endDate=2025-02-01")
    );
    expect(eqRes.status).toBe(200);
    const eqBody = await eqRes.json();
    expect(eqBody.items[0].availableQuantity).toBe(3);

    // GET /api/shoots?scope=unreturned
    const unretRes = await shootsGET(
      new NextRequest("http://localhost/api/shoots?scope=unreturned")
    );
    expect(unretRes.status).toBe(200);
    const unretBody = await unretRes.json();
    expect(unretBody.items).toHaveLength(1);

    // PATCH /api/shoots/:id/return (legacy payload without returnedQuantity)
    const retRes = await returnPATCH(
      new NextRequest(`http://localhost/api/shoots/${created._id}/return`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: [{ equipmentId: CAMERA_ID, returnCondition: "OK" }],
        }),
      }),
      { params: Promise.resolve({ id: created._id }) }
    );
    expect(retRes.status).toBe(200);
    const retBody = await retRes.json();
    expect(retBody.status).toBe("RETURNED");
    expect(retBody.items[0].returnedQuantity).toBe(2);
  });
});
