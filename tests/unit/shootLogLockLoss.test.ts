import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, state } = vi.hoisted(() => {
  const testState = {
    lockValidAtStart: true,
    lockValidAtCommit: true,
    expireDuringCreate: false,
    commits: 0,
    rollbacks: 0,
  };
  const client: any = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join(" ");
      if (sql.includes('SELECT "key" FROM "system_locks"')) {
        return testState.lockValidAtStart ? [{ key: "equipment_checkout" }] : [];
      }
      if (sql.includes('UPDATE "system_locks"')) {
        return testState.lockValidAtCommit ? [{ key: "equipment_checkout" }] : [];
      }
      if (sql.includes('FROM "equipment"')) {
        return [
          {
            id: "55555555-5555-4555-8555-555555555501",
            name: "Camera",
            category: "CAMERA",
            totalQuantity: 2,
          },
        ];
      }
      return [];
    }),
    shootLogItem: {
      groupBy: vi.fn(async () => []),
      findMany: vi.fn(async () => []),
    },
    shootLog: {
      create: vi.fn(async () => {
        if (testState.expireDuringCreate) testState.lockValidAtCommit = false;
        return { id: "66666666-6666-4666-8666-666666666601", items: [] };
      }),
    },
  };
  client.$transaction = vi.fn(async (operation: (tx: any) => Promise<unknown>) => {
    try {
      const result = await operation(client);
      testState.commits += 1;
      return result;
    } catch (error) {
      testState.rollbacks += 1;
      throw error;
    }
  });
  return { mockPrisma: client, state: testState };
});

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma, default: mockPrisma }));
vi.mock("@/lib/distributedLock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/distributedLock")>();
  return {
    ...actual,
    withDistributedLock: vi.fn(async (key: string, callback: (context: any) => Promise<unknown>) =>
      callback({ key, token: "test-checkout-owner", signal: new AbortController().signal })
    ),
  };
});

import { DistributedLockLostError } from "@/lib/distributedLock";
import { shootLogService } from "@/services/shootLogService";

const EQUIPMENT_ID = "55555555-5555-4555-8555-555555555501";
const USER_ID = "11111111-1111-4111-8111-111111111101";

function request() {
  return {
    shootTitle: "Unit shoot",
    shootDate: "2026-12-18",
    items: [{ equipmentId: EQUIPMENT_ID, quantity: 1 }],
    takenBy: { id: USER_ID, name: "Test User", role: "ADMIN" as const },
  };
}

describe("Shoot log lock-loss transactions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.lockValidAtStart = true;
    state.lockValidAtCommit = true;
    state.expireDuringCreate = false;
    state.commits = 0;
    state.rollbacks = 0;
  });

  it("rolls back when the lock owner token is invalid at transaction start", async () => {
    state.lockValidAtStart = false;

    await expect(shootLogService.create(request())).rejects.toBeInstanceOf(
      DistributedLockLostError
    );

    expect(mockPrisma.shootLog.create).not.toHaveBeenCalled();
    expect(state.commits).toBe(0);
    expect(state.rollbacks).toBe(1);
  });

  it("cannot commit a shoot log if the lock expires during the transaction", async () => {
    state.expireDuringCreate = true;

    await expect(shootLogService.create(request())).rejects.toBeInstanceOf(
      DistributedLockLostError
    );

    expect(mockPrisma.shootLog.create).toHaveBeenCalledTimes(1);
    expect(state.commits).toBe(0);
    expect(state.rollbacks).toBe(1);
  });
});
