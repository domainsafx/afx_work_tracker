import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, transactionState } = vi.hoisted(() => {
  const state: {
    commits: number;
    rollbacks: number;
    updateManyGate: Promise<{ count: number }> | null;
    notifyUpdateStarted: (() => void) | null;
    notifyRollback: (() => void) | null;
  } = {
    commits: 0,
    rollbacks: 0,
    updateManyGate: null,
    notifyUpdateStarted: null,
    notifyRollback: null,
  };

  const client: any = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join(" ");
      if (sql.includes('FROM "system_locks"')) return [{ key: "system_reconciliation" }];
      if (sql.includes('UPDATE "system_locks"')) return [{ key: "system_reconciliation" }];
      return [];
    }),
    user: {
      updateMany: vi.fn(async () => {
        state.notifyUpdateStarted?.();
        return state.updateManyGate ?? { count: 0 };
      }),
    },
    task: { updateManyAndReturn: vi.fn(async () => []) },
    taskTimelineEntry: { createMany: vi.fn(async () => ({ count: 0 })) },
    passwordResetOTP: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    callSignal: { deleteMany: vi.fn(async () => ({ count: 0 })) },
  };

  client.$transaction = vi.fn(async (operation: (tx: any) => Promise<unknown>) => {
    try {
      const result = await operation(client);
      state.commits += 1;
      return result;
    } catch (error) {
      state.rollbacks += 1;
      state.notifyRollback?.();
      throw error;
    }
  });

  return { mockPrisma: client, transactionState: state };
});

vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma, default: mockPrisma }));

import {
  _clearMemoryLocks,
  DistributedLockLostError,
} from "@/lib/distributedLock";
import { reconciliationService } from "@/services/reconciliationService";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("Reconciliation cancellation on distributed lock loss", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    delete process.env.DATABASE_URL;
    _clearMemoryLocks();
    transactionState.commits = 0;
    transactionState.rollbacks = 0;
    transactionState.updateManyGate = null;
    transactionState.notifyUpdateStarted = null;
    transactionState.notifyRollback = null;
  });

  it("rolls back an in-flight reconciliation when lock renewal fails", async () => {
    vi.useFakeTimers();
    const started = deferred<void>();
    const finishUpdate = deferred<{ count: number }>();
    const rolledBack = deferred<void>();
    transactionState.updateManyGate = finishUpdate.promise;
    transactionState.notifyUpdateStarted = () => started.resolve();
    transactionState.notifyRollback = () => rolledBack.resolve();

    const operation = reconciliationService.reconcileAll();
    const operationOutcome = operation.then(
      () => ({ error: null }),
      (error: unknown) => ({ error })
    );
    await started.promise;

    // Model the distributed owner disappearing while updateMany is in flight.
    _clearMemoryLocks();
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await operationOutcome).error).toBeInstanceOf(DistributedLockLostError);

    // The callback is still running after Promise.race rejects. Let the DB call
    // finish and prove the transaction observes cancellation and rolls back.
    finishUpdate.resolve({ count: 1 });
    await rolledBack.promise;

    expect(transactionState.commits).toBe(0);
    expect(transactionState.rollbacks).toBe(1);
    expect(mockPrisma.user.updateMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.task.updateManyAndReturn).not.toHaveBeenCalled();
    expect(mockPrisma.passwordResetOTP.deleteMany).not.toHaveBeenCalled();
  });

  afterEach(() => {
    vi.useRealTimers();
    _clearMemoryLocks();
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });
});
