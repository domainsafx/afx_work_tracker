import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

interface LockRow {
  key: string;
  lockedBy: string;
  lockedAt: Date;
  lockedUntil: Date;
  updatedAt: Date;
}

const mockState = vi.hoisted(() => ({
  rows: new Map<string, LockRow>(),
  failNextQuery: false,
  failNextRenew: false,
  failNextRelease: false,
  renewCalls: 0,
  releaseCalls: 0,
}));

function extractSqlText(strings: TemplateStringsArray): string {
  return strings.join(" ").replace(/\s+/g, " ").trim();
}

const mockPrisma = {
  $queryRaw: vi.fn(
    async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = extractSqlText(strings);

      if (sql.includes("INSERT INTO \"system_locks\"")) {
        if (mockState.failNextQuery) {
          throw new Error("Simulated PostgreSQL lock query failure");
        }
        const [key, token, ttlMs] = values as [string, string, number];
        const now = new Date();
        const existing = mockState.rows.get(key);
        if (!existing || existing.lockedUntil.getTime() <= now.getTime()) {
          mockState.rows.set(key, {
            key,
            lockedBy: token,
            lockedAt: now,
            lockedUntil: new Date(now.getTime() + ttlMs),
            updatedAt: now,
          });
          return [{ lockedBy: token }];
        }
        return [];
      }

      if (
        sql.includes("UPDATE \"system_locks\"") &&
        sql.includes("RETURNING \"lockedBy\"")
      ) {
        mockState.renewCalls += 1;
        if (mockState.failNextRenew) {
          throw new Error("Simulated PostgreSQL lock renewal failure");
        }
        const [ttlMs, key, token] = values as [number, string, string];
        const now = new Date();
        const existing = mockState.rows.get(key);
        if (
          existing &&
          existing.lockedBy === token &&
          existing.lockedUntil.getTime() > now.getTime()
        ) {
          existing.lockedUntil = new Date(now.getTime() + ttlMs);
          existing.updatedAt = now;
          return [{ lockedBy: token }];
        }
        return [];
      }

      return [];
    }
  ),
  $executeRaw: vi.fn(
    async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = extractSqlText(strings);
      if (sql.includes("UPDATE \"system_locks\"")) {
        mockState.releaseCalls += 1;
        if (mockState.failNextRelease) {
          throw new Error("Simulated PostgreSQL lock release failure");
        }
        const [key, token] = values as [string, string];
        const now = new Date();
        const existing = mockState.rows.get(key);
        if (
          existing &&
          existing.lockedBy === token &&
          existing.lockedUntil.getTime() > now.getTime()
        ) {
          existing.lockedUntil = now;
          existing.updatedAt = now;
          return 1;
        }
        return 0;
      }
      return 0;
    }
  ),
};

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
  getPrismaClient: () => mockPrisma,
}));

const {
  DistributedLockLostError,
  acquireDistributedLock,
  renewDistributedLock,
  releaseDistributedLock,
  withDistributedLock,
  _clearMemoryLocks,
} = await import("@/lib/distributedLock");

describe("Distributed Lock Lease Renewal & Ownership Safety", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    mockState.rows.clear();
    mockState.failNextQuery = false;
    mockState.failNextRenew = false;
    mockState.failNextRelease = false;
    mockState.renewCalls = 0;
    mockState.releaseCalls = 0;
    _clearMemoryLocks();
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/test_db";
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it("renews an active PostgreSQL lock lease periodically and releases on completion", async () => {
    vi.useFakeTimers();

    let capturedSignal: AbortSignal | undefined;
    let initialExpiresAt = 0;
    let renewedExpiresAt = 0;

    const opPromise = withDistributedLock(
      "lock:periodic-renew",
      async ({ token, signal }) => {
        capturedSignal = signal;
        initialExpiresAt = mockState.rows.get("lock:periodic-renew")!.lockedUntil.getTime();

        // Advance through two renewal intervals (default renewIntervalMs = 200ms)
        await vi.advanceTimersByTimeAsync(450);

        const currentRow = mockState.rows.get("lock:periodic-renew")!;
        expect(currentRow.lockedBy).toBe(token);
        renewedExpiresAt = currentRow.lockedUntil.getTime();
        return "done";
      },
      { ttlMs: 600, renewIntervalMs: 200 }
    );

    const result = await opPromise;
    expect(result).toBe("done");
    expect(capturedSignal?.aborted).toBe(false);
    expect(mockState.renewCalls).toBeGreaterThanOrEqual(2);
    expect(renewedExpiresAt).toBeGreaterThan(initialExpiresAt);
    expect(mockState.releaseCalls).toBe(1);
    expect(mockState.rows.get("lock:periodic-renew")!.lockedUntil.getTime()).toBeLessThanOrEqual(Date.now());
    // All timers cleaned up
    expect(vi.getTimerCount()).toBe(0);
  });

  it("refuses renewal and release if another owner now holds the lock", async () => {
    const tokenA = await acquireDistributedLock("lock:ownership", 10_000, 100);
    expect(tokenA).toBeTruthy();

    // Simulate Owner A expiring and Owner B acquiring the lock
    const row = mockState.rows.get("lock:ownership")!;
    row.lockedBy = "owner-b-token";
    row.lockedUntil = new Date(Date.now() + 20_000);
    const ownerBExpiry = row.lockedUntil.getTime();

    const renewedByA = await renewDistributedLock("lock:ownership", tokenA!, 10_000);
    expect(renewedByA).toBe(false);

    const releasedByA = await releaseDistributedLock("lock:ownership", tokenA!);
    expect(releasedByA).toBe(false);

    // Owner B's lock must remain intact
    expect(mockState.rows.get("lock:ownership")!.lockedBy).toBe("owner-b-token");
    expect(mockState.rows.get("lock:ownership")!.lockedUntil.getTime()).toBe(ownerBExpiry);
  });

  it("refuses renewal and release if caller token lease has already expired", async () => {
    const token = await acquireDistributedLock("lock:expired", 10_000, 100);
    expect(token).toBeTruthy();

    // Simulate time passing past expiry
    mockState.rows.get("lock:expired")!.lockedUntil = new Date(Date.now() - 1000);

    expect(await renewDistributedLock("lock:expired", token!, 10_000)).toBe(false);
    expect(await releaseDistributedLock("lock:expired", token!)).toBe(false);
  });

  it("aborts operation immediately with DistributedLockLostError on renewal failure and cleans timers", async () => {
    vi.useFakeTimers();

    let signalRef: AbortSignal | undefined;
    mockState.failNextRenew = true;

    const promise = withDistributedLock(
      "lock:renew-fail",
      async ({ signal }) => {
        signalRef = signal;
        // Wait indefinitely unless aborted / raced
        await new Promise((_resolve) => {});
      },
      { ttlMs: 600, renewIntervalMs: 100 }
    );

    const assertion = expect(promise).rejects.toBeInstanceOf(
      DistributedLockLostError
    );
    await vi.advanceTimersByTimeAsync(150);
    await assertion;

    expect(signalRef?.aborted).toBe(true);
    // Must not attempt to release a lock whose lease was already lost
    expect(mockState.releaseCalls).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects a callback that finishes after another owner has taken the lease", async () => {
    vi.useFakeTimers();
    let signalRef: AbortSignal | undefined;

    const promise = withDistributedLock(
      "lock:lost-at-completion",
      async ({ signal }) => {
        signalRef = signal;
        const row = mockState.rows.get("lock:lost-at-completion")!;
        row.lockedBy = "new-owner";
        row.lockedUntil = new Date(Date.now() + 10_000);
        return "stale result";
      },
      { ttlMs: 600, renewIntervalMs: 200 }
    );

    await expect(promise).rejects.toBeInstanceOf(DistributedLockLostError);
    expect(signalRef?.aborted).toBe(true);
    expect(mockState.releaseCalls).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cleans up renewal timers even when the guarded callback throws", async () => {
    vi.useFakeTimers();

    await expect(
      withDistributedLock(
        "lock:fn-throws",
        async () => {
          throw new Error("business logic failure");
        },
        { ttlMs: 600, renewIntervalMs: 100 }
      )
    ).rejects.toThrow("business logic failure");

    expect(mockState.releaseCalls).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not fall back to process-local memory when DATABASE_URL is configured and PG fails", async () => {
    mockState.failNextQuery = true;

    const token = await acquireDistributedLock("lock:pg-down", 1000, 30, 10);
    expect(token).toBeNull();
  });

  it("supports renewal and ownership checks in memory mode only when DATABASE_URL is unset", async () => {
    delete process.env.DATABASE_URL;

    const token1 = await acquireDistributedLock("lock:mem-only", 200, 100);
    expect(token1).toBeTruthy();

    expect(await renewDistributedLock("lock:mem-only", "wrong-token", 200)).toBe(
      false
    );
    expect(await renewDistributedLock("lock:mem-only", token1!, 500)).toBe(
      true
    );
    expect(await releaseDistributedLock("lock:mem-only", "wrong-token")).toBe(
      false
    );
    expect(await releaseDistributedLock("lock:mem-only", token1!)).toBe(true);
  });
});
