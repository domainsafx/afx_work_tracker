import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  session: {
    user: { id: "11111111-1111-4111-8111-111111111101", name: "Admin", role: "ADMIN" },
  },
  categories: new Map<string, any>(),
  users: new Map<string, any>(),
  userCategories: new Map<string, { id: string; userId: string; dopCategoryId: string; createdAt: Date }>(),
  assignments: new Map<string, any>(),
  shoots: new Map<string, any>(),
  seq: 0,
}));

const { mockPrisma } = vi.hoisted(() => {
  function uuid(prefix: string) {
    state.seq += 1;
    return `${prefix}-0000-4000-8000-${String(state.seq).padStart(12, "0")}`;
  }

  const client: any = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
      const sql = strings.join(" ");
      if (sql.includes('SELECT "key" FROM "system_locks"')) return [{ key: "equipment_checkout" }];
      if (sql.includes('UPDATE "system_locks"')) return [{ key: "equipment_checkout" }];
      if (sql.includes('FROM "users"')) {
        return Array.from(state.users.values())
          .filter((u) => vals.includes(u.id))
          .map((u) => ({ id: u.id, name: u.name, isActive: u.isActive }));
      }
      return [];
    }),
    dopCategory: {
      findMany: vi.fn(async ({ where }: any) =>
        Array.from(state.categories.values())
          .filter((c) => {
            if (where?.isActive !== undefined && c.isActive !== where.isActive) return false;
            if (where?.id?.in && !where.id.in.includes(c.id)) return false;
            return true;
          })
          .map((c) => ({
            ...c,
            _count: {
              userDopCategories: Array.from(state.userCategories.values()).filter(
                (m) => m.dopCategoryId === c.id
              ).length,
              shootAssignments: Array.from(state.assignments.values()).filter(
                (a) => a.dopCategoryId === c.id
              ).length,
            },
          }))
      ),
      findUnique: vi.fn(async ({ where }: any) => {
        const c = state.categories.get(where.id);
        if (!c) return null;
        return {
          ...c,
          _count: {
            userDopCategories: Array.from(state.userCategories.values()).filter(
              (m) => m.dopCategoryId === c.id
            ).length,
            shootAssignments: Array.from(state.assignments.values()).filter(
              (a) => a.dopCategoryId === c.id
            ).length,
          },
        };
      }),
      create: vi.fn(async ({ data }: any) => {
        for (const existing of state.categories.values()) {
          if (existing.code === data.code) {
            const err: any = new Error("Unique constraint");
            err.code = "P2002";
            throw err;
          }
        }
        const id = uuid("cccccccc");
        const row = { id, ...data, createdAt: new Date(), updatedAt: new Date() };
        state.categories.set(id, row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const row = state.categories.get(where.id);
        if (!row) throw new Error("Not found");
        if (data.code) {
          for (const existing of state.categories.values()) {
            if (existing.id !== where.id && existing.code === data.code) {
              const err: any = new Error("Unique constraint");
              err.code = "P2002";
              throw err;
            }
          }
        }
        Object.assign(row, data, { updatedAt: new Date() });
        return row;
      }),
      delete: vi.fn(async ({ where }: any) => {
        const row = state.categories.get(where.id);
        state.categories.delete(where.id);
        return row;
      }),
    },
    user: {
      findUnique: vi.fn(async ({ where }: any) => state.users.get(where.id) ?? null),
      findMany: vi.fn(async ({ where }: any) => {
        return Array.from(state.users.values())
          .filter((u) => {
            if (where?.isActive !== undefined && u.isActive !== where.isActive) return false;
            if (where?.dopCategories?.some) {
              const ids = where.dopCategories.some.dopCategoryId.in as string[];
              const has = Array.from(state.userCategories.values()).some(
                (m) =>
                  m.userId === u.id &&
                  ids.includes(m.dopCategoryId) &&
                  state.categories.get(m.dopCategoryId)?.isActive
              );
              if (!has) return false;
            }
            return true;
          })
          .map((u) => ({
            ...u,
            dopCategories: Array.from(state.userCategories.values())
              .filter(
                (m) => m.userId === u.id && state.categories.get(m.dopCategoryId)?.isActive
              )
              .map((m) => ({ dopCategory: state.categories.get(m.dopCategoryId) })),
          }));
      }),
    },
    userDopCategory: {
      findMany: vi.fn(async ({ where }: any) => {
        return Array.from(state.userCategories.values())
          .filter((m) => {
            if (where?.userId && typeof where.userId === "string" && m.userId !== where.userId) return false;
            if (where?.userId?.in && !where.userId.in.includes(m.userId)) return false;
            if (where?.dopCategoryId && typeof where.dopCategoryId === "string" && m.dopCategoryId !== where.dopCategoryId) return false;
            if (where?.dopCategoryId?.in && !where.dopCategoryId.in.includes(m.dopCategoryId)) return false;
            if (where?.user?.isActive && !state.users.get(m.userId)?.isActive) return false;
            return true;
          })
          .map((m) => ({
            ...m,
            dopCategory: state.categories.get(m.dopCategoryId),
            user: state.users.get(m.userId),
          }));
      }),
      create: vi.fn(async ({ data }: any) => {
        const key = `${data.userId}:${data.dopCategoryId}`;
        if (state.userCategories.has(key)) {
          const err: any = new Error("Unique constraint");
          err.code = "P2002";
          throw err;
        }
        const row = { id: uuid("dddddddd"), ...data, createdAt: new Date() };
        state.userCategories.set(key, row);
        return row;
      }),
      createMany: vi.fn(async ({ data }: any) => {
        let count = 0;
        for (const item of data) {
          const key = `${item.userId}:${item.dopCategoryId}`;
          if (!state.userCategories.has(key)) {
            state.userCategories.set(key, {
              id: uuid("dddddddd"),
              ...item,
              createdAt: new Date(),
            });
            count += 1;
          }
        }
        return { count };
      }),
      deleteMany: vi.fn(async ({ where }: any) => {
        let count = 0;
        for (const [k, m] of Array.from(state.userCategories.entries())) {
          if (where.userId && m.userId !== where.userId) continue;
          if (where.dopCategoryId && typeof where.dopCategoryId === "string" && m.dopCategoryId !== where.dopCategoryId) continue;
          if (where.dopCategoryId?.notIn && where.dopCategoryId.notIn.includes(m.dopCategoryId)) continue;
          state.userCategories.delete(k);
          count += 1;
        }
        return { count };
      }),
    },
    shootLog: {
      findUnique: vi.fn(async ({ where }: any) => {
        const s = state.shoots.get(where.id);
        if (!s) return null;
        return {
          ...s,
          items: [],
          assignments: Array.from(state.assignments.values()).filter(
            (a) => a.shootLogId === s.id
          ),
        };
      }),
    },
    shootAssignment: {
      findMany: vi.fn(async ({ where }: any) => {
        const result: any[] = [];
        for (const a of state.assignments.values()) {
          if (where?.userId?.in && !where.userId.in.includes(a.userId)) continue;
          const shoot = state.shoots.get(a.shootLogId);
          if (!shoot) continue;
          const sl = where?.shootLog;
          if (sl) {
            if (sl.cancelledAt === null && shoot.cancelledAt !== null) continue;
            if (sl.id?.not && shoot.id === sl.id.not) continue;
            if (sl.startAt?.lt && !(shoot.startAt < sl.startAt.lt)) continue;
            if (sl.endAt?.gt && !(shoot.endAt > sl.endAt.gt)) continue;
          }
          result.push({
            ...a,
            shootLog: shoot,
          });
        }
        return result;
      }),
    },
  };
  client.$transaction = vi.fn(async (fn: (tx: any) => Promise<unknown>) => fn(client));
  return { mockPrisma: client };
});

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma, default: mockPrisma }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => state.session) }));

import { dopCategoryService } from "@/services/dopCategoryService";
import { GET as catGET, POST as catPOST } from "@/app/api/dop-categories/route";
import { PATCH as catPATCH, DELETE as catDELETE } from "@/app/api/dop-categories/[id]/route";
import { GET as catUsersGET } from "@/app/api/dop-categories/[id]/users/route";
import { GET as userCatGET, PUT as userCatPUT, DELETE as userCatDELETE } from "@/app/api/users/[id]/dop-categories/route";
import { GET as shootGET, PATCH as shootPATCH } from "@/app/api/shoots/[id]/route";
import { GET as eligibleGET } from "@/app/api/shoots/eligible-members/route";

const ADMIN_ID = "11111111-1111-4111-8111-111111111101";
const EMP_ACTIVE = "22222222-2222-4222-8222-222222222201";
const EMP_INACTIVE = "22222222-2222-4222-8222-222222222202";

describe("Phase 3: DOP Categories & Eligible Crew Discovery", () => {
  beforeEach(() => {
    state.categories.clear();
    state.users.clear();
    state.userCategories.clear();
    state.assignments.clear();
    state.shoots.clear();
    state.seq = 0;
    state.session = { user: { id: ADMIN_ID, name: "Admin", role: "ADMIN" } };
    state.users.set(EMP_ACTIVE, {
      id: EMP_ACTIVE,
      name: "Active Camera Op",
      email: "cam@avanflix.local",
      role: "EMPLOYEE",
      department: "Production",
      designation: "Senior DOP",
      isActive: true,
    });
    state.users.set(EMP_INACTIVE, {
      id: EMP_INACTIVE,
      name: "Inactive Op",
      email: "inactive@avanflix.local",
      role: "EMPLOYEE",
      department: "Production",
      isActive: false,
    });
  });

  it("supports DOP category CRUD, enforces unique codes, and blocks deleting referenced categories", async () => {
    const createRes = await catPOST(
      new NextRequest("http://localhost/api/dop-categories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Cinematographer", code: "cam_lead" }),
      })
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.code).toBe("CAM_LEAD");

    // Duplicate code -> 409
    const dupRes = await catPOST(
      new NextRequest("http://localhost/api/dop-categories", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Lead Cam", code: "CAM_LEAD" }),
      })
    );
    expect(dupRes.status).toBe(409);

    // Assign to active employee -> deleting category must return 409
    const assignRes = await userCatPUT(
      new NextRequest(`http://localhost/api/users/${EMP_ACTIVE}/dop-categories`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ categoryIds: [created.id] }),
      }),
      { params: Promise.resolve({ id: EMP_ACTIVE }) }
    );
    expect(assignRes.status).toBe(200);

    const delBlocked = await catDELETE(
      new NextRequest(`http://localhost/api/dop-categories/${created.id}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(delBlocked.status).toBe(409);

    // Deactivating via PATCH succeeds
    const patchRes = await catPATCH(
      new NextRequest(`http://localhost/api/dop-categories/${created.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).isActive).toBe(false);

    // GET without all=1 returns 0 active categories; with all=1 returns 1
    expect((await (await catGET(new NextRequest("http://localhost/api/dop-categories"))).json()).items).toHaveLength(0);
    expect((await (await catGET(new NextRequest("http://localhost/api/dop-categories?all=1"))).json()).items).toHaveLength(1);
  });

  it("rejects assigning categories to inactive employees or assigning inactive categories", async () => {
    const cat = await dopCategoryService.create({ name: "Drone Pilot", code: "DRONE" });

    const inactiveEmpRes = await userCatPUT(
      new NextRequest(`http://localhost/api/users/${EMP_INACTIVE}/dop-categories`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ categoryIds: [cat.id] }),
      }),
      { params: Promise.resolve({ id: EMP_INACTIVE }) }
    );
    expect(inactiveEmpRes.status).toBe(400);

    await dopCategoryService.update(cat.id, { isActive: false });
    await expect(dopCategoryService.addUserCategory(EMP_ACTIVE, cat.id)).rejects.toThrow(/inactive/);
  });

  it("filters eligible crew by DOP category and detects [startAt, endAt) conflicts cleanly", async () => {
    const cat = await dopCategoryService.create({ name: "Gaffer", code: "GAFFER" });
    await dopCategoryService.setUserCategories(EMP_ACTIVE, [cat.id]);

    // Existing shoot: Jan 1-2 (half-open ends Jan 3 00:00 IST)
    const shootId = "99999999-9999-4999-8999-999999999901";
    state.shoots.set(shootId, {
      id: shootId,
      shootTitle: "Existing Shoot",
      startAt: new Date("2025-12-31T18:30:00.000Z"),
      endAt: new Date("2026-01-02T18:30:00.000Z"),
      cancelledAt: null,
    });
    state.assignments.set("a1", {
      id: "a1",
      shootLogId: shootId,
      userId: EMP_ACTIVE,
      dopCategoryId: cat.id,
    });

    // Overlapping date (Jan 2) -> hasConflict = true, isEligible = false
    const jan2Res = await eligibleGET(
      new NextRequest(`http://localhost/api/shoots/eligible-members?startDate=2026-01-02&dopCategoryId=${cat.id}`)
    );
    expect(jan2Res.status).toBe(200);
    const jan2Body = await jan2Res.json();
    expect(jan2Body.items).toHaveLength(1);
    expect(jan2Body.items[0].hasConflict).toBe(true);
    expect(jan2Body.items[0].isEligible).toBe(false);

    // Exact boundary (Jan 3) -> non-overlapping, isEligible = true!
    const jan3Res = await eligibleGET(
      new NextRequest(`http://localhost/api/shoots/eligible-members?startDate=2026-01-03&dopCategoryId=${cat.id}`)
    );
    const jan3Body = await jan3Res.json();
    expect(jan3Body.items[0].hasConflict).toBe(false);
    expect(jan3Body.items[0].isEligible).toBe(true);

    // Remove category mapping via DELETE
    const remRes = await userCatDELETE(
      new NextRequest(`http://localhost/api/users/${EMP_ACTIVE}/dop-categories?dopCategoryId=${cat.id}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: EMP_ACTIVE }) }
    );
    expect(remRes.status).toBe(200);
    expect((await remRes.json()).items).toHaveLength(0);
  });

  it("excludes self shoot via excludeShootId and redacts email/designation/conflictingShoots for EMPLOYEE callers", async () => {
    const cat = await dopCategoryService.create({ name: "Audio", code: "AUDIO_LEAD" });
    await dopCategoryService.setUserCategories(EMP_ACTIVE, [cat.id]);

    const shootId = "99999999-9999-4999-8999-999999999902";
    state.shoots.set(shootId, {
      id: shootId,
      shootTitle: "Confidential Client Shoot",
      startAt: new Date("2026-06-01T18:30:00.000Z"),
      endAt: new Date("2026-06-02T18:30:00.000Z"),
      cancelledAt: null,
    });
    state.assignments.set("a-priv", {
      id: "a-priv",
      shootLogId: shootId,
      userId: EMP_ACTIVE,
      dopCategoryId: cat.id,
    });

    // Admin sees email, designation, and conflictingShoots
    state.session = { user: { id: ADMIN_ID, name: "Admin", role: "ADMIN" } };
    const adminRes = await eligibleGET(
      new NextRequest(`http://localhost/api/shoots/eligible-members?startDate=2026-06-02&dopCategoryId=${cat.id}`)
    );
    expect(adminRes.status).toBe(200);
    const adminItem = (await adminRes.json()).items[0];
    expect(adminItem.email).toBe("cam@avanflix.local");
    expect(adminItem.designation).toBe("Senior DOP");
    expect(adminItem.conflictingShoots).toHaveLength(1);
    expect(adminItem.conflictingShoots[0].shootTitle).toBe("Confidential Client Shoot");

    // EMPLOYEE sees neither email, designation, nor conflictingShoots
    state.session = { user: { id: EMP_ACTIVE, name: "Emp", role: "EMPLOYEE" } };
    const empRes = await eligibleGET(
      new NextRequest(`http://localhost/api/shoots/eligible-members?startDate=2026-06-02&dopCategoryId=${cat.id}`)
    );
    expect(empRes.status).toBe(200);
    const empItem = (await empRes.json()).items[0];
    expect(empItem.hasConflict).toBe(true);
    expect(empItem.isEligible).toBe(false);
    expect(empItem.email).toBeUndefined();
    expect(empItem.designation).toBeUndefined();
    expect(empItem.conflictingShoots).toBeUndefined();

    // excludeShootId ignores the current shoot during reschedule
    const excludedRes = await eligibleGET(
      new NextRequest(
        `http://localhost/api/shoots/eligible-members?startDate=2026-06-02&dopCategoryId=${cat.id}&excludeShootId=${shootId}`
      )
    );
    expect(excludedRes.status).toBe(200);
    const excludedItem = (await excludedRes.json()).items[0];
    expect(excludedItem.hasConflict).toBe(false);
    expect(excludedItem.isEligible).toBe(true);
  });

  it("enforces authorization on user DOP categories, category users list, and /api/shoots/[id] GET/PATCH", async () => {
    const cat = await dopCategoryService.create({ name: "Lighting", code: "LIGHTING_OP" });
    await dopCategoryService.setUserCategories(EMP_ACTIVE, [cat.id]);

    const adminShootId = "99999999-9999-4999-8999-999999999903";
    state.shoots.set(adminShootId, {
      id: adminShootId,
      shootTitle: "Admin Shoot",
      shootDate: new Date("2026-07-01T00:00:00.000Z"),
      startAt: new Date("2026-06-30T18:30:00.000Z"),
      endAt: new Date("2026-07-01T18:30:00.000Z"),
      shootDateKey: "2026-07-01",
      takenById: ADMIN_ID,
      takenByName: "Admin",
      takenByRole: "ADMIN",
      status: "OUT",
      checkedOutAt: new Date(),
      cancelledAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 1. Employee GET own DOP categories -> 200
    state.session = { user: { id: EMP_ACTIVE, name: "Emp", role: "EMPLOYEE" } };
    const ownCatsRes = await userCatGET(
      new NextRequest(`http://localhost/api/users/${EMP_ACTIVE}/dop-categories`),
      { params: Promise.resolve({ id: EMP_ACTIVE }) }
    );
    expect(ownCatsRes.status).toBe(200);
    expect((await ownCatsRes.json()).items).toHaveLength(1);

    // 2. Employee GET another employee's DOP categories -> 403
    const otherCatsRes = await userCatGET(
      new NextRequest(`http://localhost/api/users/${EMP_INACTIVE}/dop-categories`),
      { params: Promise.resolve({ id: EMP_INACTIVE }) }
    );
    expect(otherCatsRes.status).toBe(403);

    // 3. GET /api/dop-categories/[id]/users -> 403 for EMPLOYEE, 200 for ADMIN
    const catUsersForbidden = await catUsersGET(
      new NextRequest(`http://localhost/api/dop-categories/${cat.id}/users`),
      { params: Promise.resolve({ id: cat.id }) }
    );
    expect(catUsersForbidden.status).toBe(403);

    state.session = { user: { id: ADMIN_ID, name: "Admin", role: "ADMIN" } };
    const catUsersOk = await catUsersGET(
      new NextRequest(`http://localhost/api/dop-categories/${cat.id}/users`),
      { params: Promise.resolve({ id: cat.id }) }
    );
    expect(catUsersOk.status).toBe(200);
    expect((await catUsersOk.json()).users).toHaveLength(1);

    // 4. GET /api/shoots/[id] -> 404 unknown, 403 EMPLOYEE viewing ADMIN shoot, 200 ADMIN
    const notFoundRes = await shootGET(
      new NextRequest("http://localhost/api/shoots/00000000-0000-4000-8000-000000000000"),
      { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000000" }) }
    );
    expect(notFoundRes.status).toBe(404);

    state.session = { user: { id: EMP_ACTIVE, name: "Emp", role: "EMPLOYEE" } };
    const shootGetForbidden = await shootGET(
      new NextRequest(`http://localhost/api/shoots/${adminShootId}`),
      { params: Promise.resolve({ id: adminShootId }) }
    );
    expect(shootGetForbidden.status).toBe(403);

    // 5. PATCH /api/shoots/[id] -> 403 EMPLOYEE on ADMIN shoot, 400 malformed JSON for ADMIN
    const shootPatchForbidden = await shootPATCH(
      new NextRequest(`http://localhost/api/shoots/${adminShootId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shootTitle: "Hacked" }),
      }),
      { params: Promise.resolve({ id: adminShootId }) }
    );
    expect(shootPatchForbidden.status).toBe(403);

    state.session = { user: { id: ADMIN_ID, name: "Admin", role: "ADMIN" } };
    const malformedRes = await shootPATCH(
      new NextRequest(`http://localhost/api/shoots/${adminShootId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: "{bad-json",
      }),
      { params: Promise.resolve({ id: adminShootId }) }
    );
    expect(malformedRes.status).toBe(400);
  });
});
