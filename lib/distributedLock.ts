import crypto from "crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export interface DistributedLockOptions {
  ttlMs?: number;
  waitTimeoutMs?: number;
  retryIntervalMs?: number;
  renewIntervalMs?: number;
}

export interface DistributedLockContext {
  key: string;
  token: string;
  signal: AbortSignal;
}

export class DistributedLockLostError extends Error {
  readonly lockKey: string;

  constructor(key: string) {
    super(
      `Distributed lock lease lost or expired for "${key}". Aborting operation safely.`
    );
    this.name = "DistributedLockLostError";
    this.lockKey = key;
  }
}

export function throwIfDistributedLockAborted(
  context: DistributedLockContext
): void {
  if (!context.signal.aborted) return;
  const reason = context.signal.reason;
  throw reason instanceof Error ? reason : new DistributedLockLostError(context.key);
}

/**
 * Pins and validates a lease row for the duration of a Prisma transaction.
 * Acquiring this row before other application rows also keeps lock ordering
 * consistent for callers that perform guarded transactional writes.
 */
export async function assertDistributedLockOwnedInTransaction(
  tx: Prisma.TransactionClient,
  context: DistributedLockContext
): Promise<void> {
  throwIfDistributedLockAborted(context);
  const rows = await tx.$queryRaw<Array<{ key: string }>>`
    SELECT "key" FROM "system_locks"
    WHERE "key" = ${context.key}
      AND "lockedBy" = ${context.token}
      AND "lockedUntil" > clock_timestamp()
    FOR UPDATE
  `;
  throwIfDistributedLockAborted(context);
  if (!rows[0]) throw new DistributedLockLostError(context.key);
}

/**
 * Renews a transaction-pinned lease immediately before commit. If the lease
 * expired during database work, callers can throw here and roll the writes back.
 */
export async function renewDistributedLockInTransaction(
  tx: Prisma.TransactionClient,
  context: DistributedLockContext,
  ttlMs: number
): Promise<void> {
  throwIfDistributedLockAborted(context);
  const rows = await tx.$queryRaw<Array<{ key: string }>>`
    UPDATE "system_locks"
    SET "lockedUntil" = clock_timestamp() + (${ttlMs} * INTERVAL '1 millisecond'),
        "updatedAt" = clock_timestamp()
    WHERE "key" = ${context.key}
      AND "lockedBy" = ${context.token}
      AND "lockedUntil" > clock_timestamp()
    RETURNING "key"
  `;
  throwIfDistributedLockAborted(context);
  if (!rows[0]) throw new DistributedLockLostError(context.key);
}

const instanceId = `${process.pid}-${crypto.randomBytes(4).toString("hex")}`;

function databaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

// In-memory locking is ONLY for environments where DATABASE_URL is unset.
const memoryLocks = new Map<string, { token: string; expiresAt: number }>();

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Acquires an atomic PostgreSQL distributed lock.
 *
 * If DATABASE_URL is not configured, a process-local in-memory lock is used.
 * If DATABASE_URL is configured and PostgreSQL fails, retries and fails safely;
 * never falls back to process-local memory.
 */
export async function acquireDistributedLock(
  key: string,
  ttlMs = 15_000,
  waitTimeoutMs = 5_000,
  retryIntervalMs = 100
): Promise<string | null> {
  const token = `${instanceId}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const startTime = Date.now();
  const hasDb = databaseConfigured();

  let databaseErrorOccurred = false;

  while (Date.now() - startTime <= waitTimeoutMs) {
    if (hasDb) {
      try {
        const rows = await prisma.$queryRaw<Array<{ lockedBy: string }>>`
          INSERT INTO "system_locks"
            ("id", "key", "lockedBy", "lockedAt", "lockedUntil", "createdAt", "updatedAt")
          VALUES
            (gen_random_uuid(), ${key}, ${token}, clock_timestamp(),
             clock_timestamp() + (${ttlMs} * INTERVAL '1 millisecond'),
             clock_timestamp(), clock_timestamp())
          ON CONFLICT ("key") DO UPDATE
            SET "lockedBy" = EXCLUDED."lockedBy",
                "lockedAt" = EXCLUDED."lockedAt",
                "lockedUntil" = EXCLUDED."lockedUntil",
                "updatedAt" = EXCLUDED."updatedAt"
            WHERE "system_locks"."lockedUntil" IS NULL
               OR "system_locks"."lockedUntil" <= clock_timestamp()
          RETURNING "lockedBy"
        `;

        if (rows[0]?.lockedBy === token) {
          return token;
        }
      } catch {
        // Never grant a process-local lock when PostgreSQL is configured.
        databaseErrorOccurred = true;
      }
    } else {
      const memToken = acquireMemoryLock(key, token, ttlMs);
      if (memToken) {
        return memToken;
      }
    }

    const jitter = Math.floor(Math.random() * 50);
    await sleep(retryIntervalMs + jitter);
  }

  if (databaseErrorOccurred) {
    console.error(
      `[DistributedLock] PostgreSQL lock acquisition failed for "${key}". Refusing in-memory fallback.`
    );
  }

  return null;
}

/**
 * Renews an active distributed lock lease ONLY if the caller token still owns
 * the lock and the current lease has not already expired.
 */
export async function renewDistributedLock(
  key: string,
  token: string,
  ttlMs = 15_000
): Promise<boolean> {
  if (databaseConfigured()) {
    try {
      const rows = await prisma.$queryRaw<Array<{ lockedBy: string }>>`
        UPDATE "system_locks"
        SET "lockedUntil" = clock_timestamp() + (${ttlMs} * INTERVAL '1 millisecond'),
            "updatedAt" = clock_timestamp()
        WHERE "key" = ${key}
          AND "lockedBy" = ${token}
          AND "lockedUntil" > clock_timestamp()
        RETURNING "lockedBy"
      `;

      return rows[0]?.lockedBy === token;
    } catch {
      console.error(
        `[DistributedLock] PostgreSQL lock renewal failed for "${key}".`
      );
      return false;
    }
  }

  return renewMemoryLock(key, token, ttlMs);
}

/**
 * Releases the distributed lock ONLY if owned by the caller token and still active
 * (never allows an expired owner to alter or release a newer owner's lock).
 */
export async function releaseDistributedLock(
  key: string,
  token: string
): Promise<boolean> {
  if (databaseConfigured()) {
    try {
      const affected = await prisma.$executeRaw`
        UPDATE "system_locks"
        SET "lockedUntil" = clock_timestamp(),
            "updatedAt" = clock_timestamp()
        WHERE "key" = ${key}
          AND "lockedBy" = ${token}
          AND "lockedUntil" > clock_timestamp()
      `;

      return affected > 0;
    } catch {
      console.error(
        `[DistributedLock] PostgreSQL lock release failed for "${key}".`
      );
      return false;
    }
  }

  return releaseMemoryLock(key, token);
}

/**
 * Executes an async operation inside a distributed lock with automatic periodic
 * lease renewal. If lease renewal fails (expired, stolen, or DB failure), the
 * operation's AbortSignal is aborted and `DistributedLockLostError` is thrown
 * immediately instead of continuing under a lost lock.
 */
export async function withDistributedLock<T>(
  key: string,
  fn: (context: DistributedLockContext) => Promise<T>,
  options: DistributedLockOptions = {}
): Promise<T> {
  const ttlMs = options.ttlMs ?? 15_000;
  const waitTimeoutMs = options.waitTimeoutMs ?? 5_000;
  const retryIntervalMs = options.retryIntervalMs ?? 100;
  const defaultRenewMs = Math.max(50, Math.floor(ttlMs / 3));
  const renewIntervalMs = options.renewIntervalMs ?? defaultRenewMs;

  const token = await acquireDistributedLock(
    key,
    ttlMs,
    waitTimeoutMs,
    retryIntervalMs
  );

  if (!token) {
    throw new Error(
      `Could not acquire distributed lock for "${key}". Another instance may be executing this operation, or the database lock service may be unavailable.`
    );
  }

  const abortController = new AbortController();
  let stopped = false;
  let leaseLost = false;
  let renewTimer: ReturnType<typeof setTimeout> | null = null;
  let rejectLeaseLost!: (err: Error) => void;

  const leaseLostPromise = new Promise<never>((_resolve, reject) => {
    rejectLeaseLost = reject;
  });
  // Prevent unhandled rejection warnings if fn throws before leaseLost fires.
  leaseLostPromise.catch(() => {});

  const markLeaseLost = () => {
    if (leaseLost) return;
    leaseLost = true;
    stopped = true;
    const lostErr = new DistributedLockLostError(key);
    abortController.abort(lostErr);
    rejectLeaseLost(lostErr);
  };

  const scheduleRenewal = () => {
    if (stopped || renewIntervalMs <= 0) return;

    renewTimer = setTimeout(async () => {
      if (stopped) return;

      let renewed = false;
      try {
        renewed = await renewDistributedLock(key, token, ttlMs);
      } catch {
        renewed = false;
      }

      if (stopped) return;

      if (!renewed) {
        markLeaseLost();
        return;
      }

      scheduleRenewal();
    }, renewIntervalMs);

    if (typeof renewTimer.unref === "function") {
      renewTimer.unref();
    }
  };

  scheduleRenewal();

  try {
    const operation = Promise.resolve().then(() =>
      fn({ key, token, signal: abortController.signal })
    );
    // The callback receives an AbortSignal and must pass it to cancellable work.
    // Promise.race alone cannot stop the losing callback after a lease is lost.
    const result = await Promise.race([
      operation,
      leaseLostPromise,
    ]);

    if (leaseLost) {
      throw new DistributedLockLostError(key);
    }

    // Catch a lease expiry or ownership change that happened while the callback
    // was completing, even if the renewal timer was delayed by event-loop work.
    if (!(await renewDistributedLock(key, token, ttlMs))) {
      markLeaseLost();
      throw new DistributedLockLostError(key);
    }

    return result;
  } finally {
    stopped = true;
    if (renewTimer !== null) {
      clearTimeout(renewTimer);
      renewTimer = null;
    }

    if (!leaseLost) {
      await releaseDistributedLock(key, token).catch(() => {
        console.error(
          `[DistributedLock] Failed to release lock "${key}". Its lease will expire automatically.`
        );
      });
    }
  }
}

function acquireMemoryLock(
  key: string,
  token: string,
  ttlMs: number
): string | null {
  const now = Date.now();
  const current = memoryLocks.get(key);

  if (!current || now >= current.expiresAt) {
    memoryLocks.set(key, {
      token,
      expiresAt: now + ttlMs,
    });

    return token;
  }

  return null;
}

function renewMemoryLock(key: string, token: string, ttlMs: number): boolean {
  const now = Date.now();
  const current = memoryLocks.get(key);

  if (current && current.token === token && now < current.expiresAt) {
    current.expiresAt = now + ttlMs;
    return true;
  }

  return false;
}

function releaseMemoryLock(key: string, token: string): boolean {
  const now = Date.now();
  const current = memoryLocks.get(key);

  if (current && current.token === token && now < current.expiresAt) {
    memoryLocks.delete(key);
    return true;
  }

  return false;
}

export function _clearMemoryLocks() {
  memoryLocks.clear();
}
