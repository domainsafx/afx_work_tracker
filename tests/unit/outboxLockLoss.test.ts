import crypto from "node:crypto";
import net from "node:net";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { encryptOtp } from "@/lib/passwordResetCrypto";

interface LockRow {
  key: string;
  lockedBy: string;
  lockedUntil: Date;
}

interface OutboxRow {
  id: string;
  email: string;
  kind: "REQUEST" | "OTP_DELIVERY";
  status: "PENDING" | "PROCESSING" | "DELIVERED" | "CANCELLED" | "DEAD";
  requestSequence: bigint;
  issuanceId: string | null;
  encryptedOtp: string | null;
  encryptionIv: string | null;
  encryptionAuthTag: string | null;
  encryptionKeyVersion: string | null;
  attempts: number;
  expiresAt: Date;
  leaseToken: string | null;
  leaseUntil: Date | null;
  lastErrorCode: string | null;
}

interface OtpRow {
  email: string;
  deliveryState: "PENDING" | "DELIVERED";
  issuanceId: string | null;
  otpHash: string;
  expiresAt: Date;
}

const mockState = vi.hoisted(() => ({
  clampRenewIntervalMs: null as number | null,
  locks: new Map<string, LockRow>(),
  outbox: new Map<string, OutboxRow>(),
  otps: new Map<string, OtpRow>(),
  cursorSeq: new Map<string, bigint>(),
  stealLockOnValidateCall: 0,
  validateCallCount: 0,
  onLockAcquired: null as ((key: string, token: string) => void) | null,
  stealLockAfterSmtp: false,
  deleteManyCalls: [] as Array<Record<string, unknown>>,
  deadLetterOrRetryCalls: 0,
  acknowledgedCount: 0,
}));

function sqlText(strings: TemplateStringsArray): string {
  return strings.join(" ").replace(/\s+/g, " ").trim();
}

function createTxDelegate() {
  return {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = sqlText(strings);

      // assertDistributedLockOwnedInTransaction
      if (sql.includes('SELECT "key" FROM "system_locks"')) {
        const [key, token] = values as [string, string];
        const row = mockState.locks.get(key);
        if (row && row.lockedBy === token && row.lockedUntil.getTime() > Date.now()) {
          return [{ key }];
        }
        return [];
      }

      // renewDistributedLockInTransaction
      if (
        sql.includes('UPDATE "system_locks"') &&
        sql.includes('RETURNING "key"')
      ) {
        const [ttlMs, key, token] = values as [number, string, string];
        const row = mockState.locks.get(key);
        if (row && row.lockedBy === token && row.lockedUntil.getTime() > Date.now()) {
          row.lockedUntil = new Date(Date.now() + ttlMs);
          return [{ key }];
        }
        return [];
      }

      // expireOldJobs
      if (sql.includes('AS "requestExpired"')) {
        return [];
      }

      // cursor lock inside acknowledgeDelivery
      if (sql.includes('FROM "password_reset_request_cursors"')) {
        const [email] = values as [string];
        const seq = mockState.cursorSeq.get(email);
        return seq !== undefined ? [{ lastSequence: seq }] : [];
      }

      // outbox lease lock inside transaction
      if (sql.includes('FROM "password_reset_email_outbox"')) {
        const [id, leaseToken] = values as [string, string];
        const job = mockState.outbox.get(id);
        if (
          job &&
          job.status === "PROCESSING" &&
          job.leaseToken === leaseToken &&
          job.leaseUntil &&
          job.leaseUntil.getTime() > Date.now()
        ) {
          return [{ id: job.id }];
        }
        return [];
      }

      return [];
    }),
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = sqlText(strings);

      if (sql.includes('UPDATE "password_reset_otps"') && sql.includes("'DELIVERED'")) {
        const [_ttlMs, email, issuanceId] = values as [number, string, string];
        const otp = mockState.otps.get(email);
        if (
          otp &&
          otp.issuanceId === issuanceId &&
          otp.deliveryState === "PENDING" &&
          otp.expiresAt.getTime() > Date.now()
        ) {
          otp.deliveryState = "DELIVERED";
          return 1;
        }
        return 0;
      }

      if (sql.includes('UPDATE "password_reset_email_outbox"') && sql.includes("'DELIVERED'")) {
        const [id, leaseToken] = values as [string, string];
        const job = mockState.outbox.get(id);
        if (
          job &&
          job.status === "PROCESSING" &&
          job.leaseToken === leaseToken &&
          job.leaseUntil &&
          job.leaseUntil.getTime() > Date.now()
        ) {
          job.status = "DELIVERED";
          job.encryptedOtp = null;
          job.leaseToken = null;
          job.leaseUntil = null;
          mockState.acknowledgedCount += 1;
          return 1;
        }
        return 0;
      }

      if (sql.includes('UPDATE "password_reset_email_outbox"')) {
        mockState.deadLetterOrRetryCalls += 1;
        return 1;
      }

      return 0;
    }),
    passwordResetOTP: {
      deleteMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        mockState.deleteManyCalls.push(where);
        const existing = mockState.otps.get(String(where.email ?? ""));
        if (
          existing &&
          (where.issuanceId === undefined || existing.issuanceId === where.issuanceId) &&
          (where.deliveryState === undefined || existing.deliveryState === where.deliveryState)
        ) {
          mockState.otps.delete(existing.email);
          return { count: 1 };
        }
        return { count: 0 };
      }),
    },
  };
}

const mockPrisma = {
  $transaction: vi.fn(async (fn: (tx: ReturnType<typeof createTxDelegate>) => Promise<unknown>) =>
    fn(createTxDelegate())
  ),
  $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = sqlText(strings);

    // DistributedLock: acquire
    if (sql.includes('INSERT INTO "system_locks"')) {
      const [key, token, ttlMs] = values as [string, string, number];
      const existing = mockState.locks.get(key);
      if (!existing || existing.lockedUntil.getTime() <= Date.now()) {
        mockState.locks.set(key, {
          key,
          lockedBy: token,
          lockedUntil: new Date(Date.now() + ttlMs),
        });
        mockState.onLockAcquired?.(key, token);
        return [{ lockedBy: token }];
      }
      return [];
    }

    // DistributedLock: renew
    if (sql.includes('UPDATE "system_locks"') && sql.includes('RETURNING "lockedBy"')) {
      const [ttlMs, key, token] = values as [number, string, string];
      const existing = mockState.locks.get(key);
      if (
        existing &&
        existing.lockedBy === token &&
        existing.lockedUntil.getTime() > Date.now()
      ) {
        existing.lockedUntil = new Date(Date.now() + ttlMs);
        return [{ lockedBy: token }];
      }
      return [];
    }

    // Outbox: claimNextJob
    if (sql.includes("WITH candidate AS")) {
      const leaseToken = values[2] as string;
      const jobLeaseMs = values[3] as number;
      for (const job of mockState.outbox.values()) {
        if (job.status === "PENDING" && job.expiresAt.getTime() > Date.now()) {
          job.status = "PROCESSING";
          job.attempts += 1;
          job.leaseToken = leaseToken;
          job.leaseUntil = new Date(Date.now() + jobLeaseMs);
          return [{ ...job, leaseToken }];
        }
      }
      return [];
    }

    // Outbox: validateForDelivery
    if (sql.includes('AS "jobLeaseValid"') && sql.includes('AS "lockValid"')) {
      mockState.validateCallCount += 1;
      const [reqSeq, issuanceId, lockToken, _lockKey, jobId, leaseToken] = values as [
        bigint,
        string,
        string,
        string,
        string,
        string,
      ];
      if (
        mockState.stealLockOnValidateCall > 0 &&
        mockState.validateCallCount === mockState.stealLockOnValidateCall
      ) {
        for (const lock of mockState.locks.values()) {
          lock.lockedBy = "competing-worker-token";
          lock.lockedUntil = new Date(Date.now() + 30_000);
        }
      }

      const job = mockState.outbox.get(jobId);
      if (!job || job.status !== "PROCESSING" || job.leaseToken !== leaseToken) {
        return [];
      }
      const otp = mockState.otps.get(job.email);
      const cursorSeq = mockState.cursorSeq.get(job.email);
      const lock = Array.from(mockState.locks.values())[0];

      return [
        {
          latest: cursorSeq === reqSeq,
          otpValid:
            Boolean(otp) &&
            otp!.issuanceId === issuanceId &&
            otp!.deliveryState === "PENDING" &&
            otp!.expiresAt.getTime() > Date.now(),
          jobLeaseValid: Boolean(job.leaseUntil && job.leaseUntil.getTime() > Date.now()),
          expired:
            job.expiresAt.getTime() <= Date.now() ||
            Boolean(otp && otp.expiresAt.getTime() <= Date.now()),
          lockValid:
            Boolean(lock) &&
            lock!.lockedBy === lockToken &&
            lock!.lockedUntil.getTime() > Date.now(),
        },
      ];
    }

    // Outbox: loadEncryptedPayload
    if (sql.includes('SELECT "encryptedOtp"')) {
      const [id, leaseToken] = values as [string, string];
      const job = mockState.outbox.get(id);
      if (!job || job.status !== "PROCESSING" || job.leaseToken !== leaseToken) {
        return [];
      }
      return [
        {
          encryptedOtp: job.encryptedOtp,
          encryptionIv: job.encryptionIv,
          encryptionAuthTag: job.encryptionAuthTag,
          encryptionKeyVersion: job.encryptionKeyVersion,
        },
      ];
    }

    return [];
  }),
  $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = sqlText(strings);

    if (sql.includes('UPDATE "system_locks"')) {
      const [key, token] = values as [string, string];
      const existing = mockState.locks.get(key);
      if (
        existing &&
        existing.lockedBy === token &&
        existing.lockedUntil.getTime() > Date.now()
      ) {
        existing.lockedUntil = new Date(Date.now() - 1);
        return 1;
      }
      return 0;
    }

    if (sql.includes('UPDATE "password_reset_email_outbox"')) {
      mockState.deadLetterOrRetryCalls += 1;
      return 1;
    }

    return 0;
  }),
};

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
  getPrismaClient: () => mockPrisma,
}));

vi.mock("@/lib/distributedLock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/distributedLock")>();
  return {
    ...actual,
    withDistributedLock: <T>(
      key: string,
      fn: (ctx: import("@/lib/distributedLock").DistributedLockContext) => Promise<T>,
      options: import("@/lib/distributedLock").DistributedLockOptions = {}
    ) => {
      const clampedOptions =
        mockState.clampRenewIntervalMs !== null
          ? { ...options, renewIntervalMs: mockState.clampRenewIntervalMs }
          : options;
      return actual.withDistributedLock(key, fn, clampedOptions);
    },
  };
});

import * as mailer from "@/lib/mailer";
const { processOnePasswordResetOutboxJob } = await import(
  "@/lib/passwordResetOutbox"
);

describe("Outbox Worker Lock Loss Before and During SMTP Delivery", () => {
  const email = "lock-test@avanflix.local";
  const originalEnv: Record<string, string | undefined> = {};
  const managedEnvKeys = [
    "DATABASE_URL",
    "OTP_OUTBOX_ACTIVE_KEY_VERSION",
    "OTP_OUTBOX_ENCRYPTION_KEY_v1",
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_SECURE",
    "SMTP_USER",
    "SMTP_PASSWORD",
    "SMTP_FROM",
  ];

  function seedOtpDeliveryJob(options?: { delivered?: boolean }) {
    const jobId = crypto.randomUUID();
    const issuanceId = crypto.randomUUID();
    const encrypted = encryptOtp("482913", { outboxId: jobId, email, issuanceId });

    mockState.cursorSeq.set(email, BigInt(1));
    mockState.otps.set(email, {
      email,
      issuanceId,
      deliveryState: options?.delivered ? "DELIVERED" : "PENDING",
      otpHash: "bcrypt-hash-placeholder",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    });
    mockState.outbox.set(jobId, {
      id: jobId,
      email,
      kind: "OTP_DELIVERY",
      status: "PENDING",
      requestSequence: BigInt(1),
      issuanceId,
      encryptedOtp: encrypted.ciphertext,
      encryptionIv: encrypted.iv,
      encryptionAuthTag: encrypted.authTag,
      encryptionKeyVersion: encrypted.keyVersion,
      attempts: 0,
      expiresAt: new Date(Date.now() + 10 * 60_000),
      leaseToken: null,
      leaseUntil: null,
      lastErrorCode: null,
    });
    return { jobId, issuanceId };
  }

  beforeEach(() => {
    for (const k of managedEnvKeys) {
      originalEnv[k] = process.env[k];
    }
    process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:5432/test_db";
    process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION = "v1";
    process.env.OTP_OUTBOX_ENCRYPTION_KEY_v1 = Buffer.alloc(32, 0x3b).toString(
      "base64"
    );
    mockState.clampRenewIntervalMs = null;
    mockState.locks.clear();
    mockState.outbox.clear();
    mockState.otps.clear();
    mockState.cursorSeq.clear();
    mockState.stealLockOnValidateCall = 0;
    mockState.validateCallCount = 0;
    mockState.onLockAcquired = null;
    mockState.stealLockAfterSmtp = false;
    mockState.deleteManyCalls = [];
    mockState.deadLetterOrRetryCalls = 0;
    mockState.acknowledgedCount = 0;
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const k of managedEnvKeys) {
      if (originalEnv[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = originalEnv[k];
      }
    }
  });

  it("aborts before calling sendOtpEmail when the email lock is lost prior to SMTP delivery", async () => {
    const sendSpy = vi.spyOn(mailer, "sendOtpEmail");
    const { jobId } = seedOtpDeliveryJob();
    // Steal lock right before the final pre-SMTP validateForDelivery check (2nd call)
    mockState.stealLockOnValidateCall = 2;

    const processed = await processOnePasswordResetOutboxJob(email);

    expect(processed).toBe(true);
    expect(sendSpy).not.toHaveBeenCalled();
    expect(mockState.acknowledgedCount).toBe(0);
    expect(mockState.deadLetterOrRetryCalls).toBe(0);
    expect(mockState.deleteManyCalls).toHaveLength(0);
    expect(mockState.otps.get(email)?.deliveryState).toBe("PENDING");
    expect(mockState.outbox.get(jobId)?.status).toBe("PROCESSING");
  });

  it("cancels in-flight SMTP TCP connection immediately when the lock lease is lost during SMTP delivery", async () => {
    mockState.clampRenewIntervalMs = 40;
    seedOtpDeliveryJob();

    const sockets: net.Socket[] = [];
    let markConnected!: () => void;
    const connected = new Promise<void>((resolve) => {
      markConnected = resolve;
    });

    const server = net.createServer((socket) => {
      sockets.push(socket);
      socket.on("error", () => {});
      // Once connected to SMTP server (waiting for greeting), revoke the lock
      // so the next 40ms renewal cycle detects lock loss mid-SMTP.
      for (const lock of mockState.locks.values()) {
        lock.lockedBy = "newer-owner-token";
        lock.lockedUntil = new Date(Date.now() + 30_000);
      }
      markConnected();
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const addr = server.address() as net.AddressInfo;
    process.env.SMTP_HOST = "127.0.0.1";
    process.env.SMTP_PORT = String(addr.port);
    process.env.SMTP_SECURE = "false";
    process.env.SMTP_USER = "test-user";
    process.env.SMTP_PASSWORD = "test-password";
    process.env.SMTP_FROM = "noreply@avanflix.local";

    const sendSpy = vi.spyOn(mailer, "sendOtpEmail");
    const startedAt = Date.now();

    try {
      const processed = await processOnePasswordResetOutboxJob(email);
      await connected;
      const elapsedMs = Date.now() - startedAt;

      expect(processed).toBe(true);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      // Returned quickly from lock-loss abort rather than hanging until the 10s SMTP timeout
      expect(elapsedMs).toBeLessThan(3_000);
      expect(mockState.acknowledgedCount).toBe(0);
      expect(mockState.deadLetterOrRetryCalls).toBe(0);
      expect(mockState.deleteManyCalls).toHaveLength(0);
      expect(mockState.otps.get(email)?.deliveryState).toBe("PENDING");
      await new Promise((r) => setTimeout(r, 25));
      expect(sockets[0]?.destroyed).toBe(true);
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("blocks expired lock owner from acknowledging OTP or deleting an already DELIVERED OTP", async () => {
    const { jobId } = seedOtpDeliveryJob();

    const sendSpy = vi
      .spyOn(mailer, "sendOtpEmail")
      .mockImplementationOnce(async () => {
        // Simulate lock expiring and another worker having delivered an OTP right
        // as this worker's SMTP call completes.
        for (const lock of mockState.locks.values()) {
          lock.lockedBy = "other-worker-after-expiry";
          lock.lockedUntil = new Date(Date.now() + 30_000);
        }
        const existingOtp = mockState.otps.get(email)!;
        existingOtp.deliveryState = "DELIVERED";
      });

    const processed = await processOnePasswordResetOutboxJob(email);

    expect(processed).toBe(true);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(mockState.acknowledgedCount).toBe(0);
    expect(mockState.deadLetterOrRetryCalls).toBe(0);
    // Delivered OTP must never be deleted by expired worker's error handling
    expect(mockState.otps.get(email)?.deliveryState).toBe("DELIVERED");
    expect(mockState.outbox.get(jobId)?.status).toBe("PROCESSING");
  });
});
