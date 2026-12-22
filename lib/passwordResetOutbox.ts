import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import {
  assertDistributedLockOwnedInTransaction,
  DistributedLockLostError,
  renewDistributedLockInTransaction,
  throwIfDistributedLockAborted,
  withDistributedLock,
  type DistributedLockContext,
} from "@/lib/distributedLock";
import { sendOtpEmail } from "@/lib/mailer";
import {
  decryptOtp,
  encryptOtp,
  validateOtpOutboxEncryptionConfiguration,
  type EncryptedOtpPayload,
} from "@/lib/passwordResetCrypto";

const OTP_TTL_MS = 10 * 60_000;
const JOB_LEASE_MS = 60_000;
const MAX_ATTEMPTS = 7;
const BASE_RETRY_MS = 5_000;
const MAX_RETRY_MS = 2 * 60_000;
const WORKER_NAME = "password-reset-email-outbox";
const EMAIL_LOCK_TTL_MS = 30_000;
const EMAIL_LOCK_RENEW_INTERVAL_MS = 10_000;

type OutboxJob = {
  id: string;
  email: string;
  kind: "REQUEST" | "OTP_DELIVERY";
  status: "PENDING" | "PROCESSING";
  requestSequence: bigint;
  issuanceId: string | null;
  encryptedOtp: string | null;
  encryptionIv: string | null;
  encryptionAuthTag: string | null;
  encryptionKeyVersion: string | null;
  attempts: number;
  expiresAt: Date;
  leaseToken: string;
};

/**
 * Inserts a generic, account-independent request while serializing sequence
 * allocation for this normalized email. The cursor row lock makes commit order
 * and requestSequence order agree for concurrent API requests.
 */
export async function enqueuePasswordResetRequest(email: string): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();

  if (!normalizedEmail) {
    throw new Error("A valid email is required.");
  }

  const id = crypto.randomUUID();
  await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ lastSequence: bigint }>>`
      INSERT INTO "password_reset_request_cursors" ("email", "lastSequence")
      VALUES (${normalizedEmail}, 1)
      ON CONFLICT ("email") DO UPDATE
        SET "lastSequence" = "password_reset_request_cursors"."lastSequence" + 1
      RETURNING "lastSequence"
    `;
    const sequence = rows[0]?.lastSequence;
    if (sequence === undefined) throw new Error("Request sequence allocation failed.");
    await tx.$executeRaw`
      UPDATE "password_reset_email_outbox"
      SET "status" = 'CANCELLED', "encryptedOtp" = NULL, "encryptionIv" = NULL,
          "encryptionAuthTag" = NULL, "encryptionKeyVersion" = NULL,
          "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = clock_timestamp()
      WHERE "email" = ${normalizedEmail} AND "requestSequence" < ${sequence}
        AND "status" IN ('PENDING', 'PROCESSING')
    `;
    // A newly accepted request supersedes every prior code, including a
    // delivered one. The cursor row lock prevents a worker from creating an
    // older OTP concurrently with this deletion.
    await tx.$executeRaw`
      DELETE FROM "password_reset_otps" WHERE "email" = ${normalizedEmail}
    `;
    await tx.$executeRaw`
      INSERT INTO "password_reset_email_outbox"
        ("id", "email", "kind", "status", "requestSequence", "expiresAt", "createdAt", "updatedAt")
      VALUES
        (${id}::uuid, ${normalizedEmail}, 'REQUEST', 'PENDING', ${sequence},
         clock_timestamp() + (${OTP_TTL_MS} * INTERVAL '1 millisecond'),
         clock_timestamp(), clock_timestamp())
    `;
  });
}

async function claimNextJob(emailFilter?: string): Promise<OutboxJob | null> {
  const leaseToken = crypto.randomUUID();
  const rows = await prisma.$queryRaw<OutboxJob[]>`
    WITH candidate AS (
      SELECT "id"
      FROM "password_reset_email_outbox"
      WHERE "expiresAt" > clock_timestamp()
        AND "availableAt" <= clock_timestamp()
        AND (${emailFilter ?? null}::text IS NULL OR "email" = ${emailFilter ?? null})
        AND (
          "status" = 'PENDING'
          OR ("status" = 'PROCESSING' AND "leaseUntil" <= clock_timestamp())
        )
      ORDER BY "availableAt", "createdAt", "id"
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE "password_reset_email_outbox" AS job
    SET "status" = 'PROCESSING',
        "attempts" = job."attempts" + 1,
        "leaseToken" = ${leaseToken}::uuid,
        "leaseUntil" = clock_timestamp() + (${JOB_LEASE_MS} * INTERVAL '1 millisecond'),
        "updatedAt" = clock_timestamp()
    FROM candidate
    WHERE job."id" = candidate."id"
    RETURNING job."id", job."email", job."kind", job."status",
      job."requestSequence", job."issuanceId", job."encryptedOtp",
      job."encryptionIv", job."encryptionAuthTag", job."encryptionKeyVersion",
      job."attempts", job."expiresAt", job."leaseToken"
  `;
  return rows[0] ?? null;
}

async function expireOldJobs(emailFilter?: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const expired = await tx.$queryRaw<Array<{
      id: string;
      email: string;
      issuanceId: string | null;
      attempts: number;
      requestExpired: boolean;
    }>>`
      SELECT "id", "email", "issuanceId", "attempts",
        ("expiresAt" <= clock_timestamp()) AS "requestExpired"
      FROM "password_reset_email_outbox"
      WHERE "status" IN ('PENDING', 'PROCESSING')
        AND (
          "expiresAt" <= clock_timestamp()
          OR ("status" = 'PROCESSING' AND "leaseUntil" <= clock_timestamp()
            AND "attempts" >= ${MAX_ATTEMPTS})
        )
        AND (${emailFilter ?? null}::text IS NULL OR "email" = ${emailFilter ?? null})
      ORDER BY "expiresAt"
      FOR UPDATE SKIP LOCKED
      LIMIT 100
    `;
    for (const job of expired) {
      const errorCode = job.requestExpired
        ? "REQUEST_EXPIRED"
        : "RETRY_EXHAUSTED";
      if (job.issuanceId) {
        await tx.passwordResetOTP.deleteMany({
          where: {
            email: job.email,
            issuanceId: job.issuanceId,
            deliveryState: "PENDING",
          },
        });
      }
      await tx.$executeRaw`
        UPDATE "password_reset_email_outbox"
        SET "status" = 'DEAD', "lastErrorCode" = ${errorCode},
            "encryptedOtp" = NULL, "encryptionIv" = NULL,
            "encryptionAuthTag" = NULL, "encryptionKeyVersion" = NULL,
            "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = clock_timestamp()
        WHERE "id" = ${job.id}::uuid AND "status" IN ('PENDING', 'PROCESSING')
          AND (
            "expiresAt" <= clock_timestamp()
            OR ("status" = 'PROCESSING' AND "leaseUntil" <= clock_timestamp()
              AND "attempts" >= ${MAX_ATTEMPTS})
          )
      `;
    }
  });
}

function emailLockKey(email: string): string {
  const digest = crypto.createHash("sha256").update(email).digest("hex");
  return `password-reset-outbox:${digest}`;
}

async function cancelJob(
  job: OutboxJob,
  deletePendingOtp: boolean,
  lockContext: DistributedLockContext
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await assertDistributedLockOwnedInTransaction(tx, lockContext);
    const owned = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "password_reset_email_outbox"
      WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
        AND "leaseToken" = ${job.leaseToken}::uuid
        AND "leaseUntil" > clock_timestamp() FOR UPDATE
    `;
    throwIfDistributedLockAborted(lockContext);
    if (!owned[0]) return;
    if (deletePendingOtp && job.issuanceId) {
      await tx.passwordResetOTP.deleteMany({
        where: {
          email: job.email,
          issuanceId: job.issuanceId,
          deliveryState: "PENDING",
        },
      });
      throwIfDistributedLockAborted(lockContext);
    }
    const cancelled = await tx.$executeRaw`
      UPDATE "password_reset_email_outbox"
      SET "status" = 'CANCELLED', "encryptedOtp" = NULL, "encryptionIv" = NULL,
          "encryptionAuthTag" = NULL, "encryptionKeyVersion" = NULL,
          "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = clock_timestamp()
      WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
        AND "leaseToken" = ${job.leaseToken}::uuid
        AND "leaseUntil" > clock_timestamp()
    `;
    if (cancelled !== 1) throw new Error("Outbox cancellation lease was lost.");
    await renewDistributedLockInTransaction(tx, lockContext, EMAIL_LOCK_TTL_MS);
  });
}

async function deadLetter(
  job: OutboxJob,
  errorCode: string,
  lockContext?: DistributedLockContext
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (lockContext) {
      await assertDistributedLockOwnedInTransaction(tx, lockContext);
    }
    const owned = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "password_reset_email_outbox"
      WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
        AND "leaseToken" = ${job.leaseToken}::uuid
        AND "leaseUntil" > clock_timestamp() FOR UPDATE
    `;
    if (lockContext) throwIfDistributedLockAborted(lockContext);
    if (!owned[0]) return;
    if (job.issuanceId) {
      await tx.passwordResetOTP.deleteMany({
        where: {
          email: job.email,
          issuanceId: job.issuanceId,
          deliveryState: "PENDING",
        },
      });
      if (lockContext) throwIfDistributedLockAborted(lockContext);
    }
    const dead = await tx.$executeRaw`
      UPDATE "password_reset_email_outbox"
      SET "status" = 'DEAD', "lastErrorCode" = ${errorCode},
          "encryptedOtp" = NULL, "encryptionIv" = NULL,
          "encryptionAuthTag" = NULL, "encryptionKeyVersion" = NULL,
          "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = clock_timestamp()
      WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
        AND "leaseToken" = ${job.leaseToken}::uuid
        AND "leaseUntil" > clock_timestamp()
    `;
    if (dead !== 1) throw new Error("Outbox dead-letter lease was lost.");
    if (lockContext) {
      await renewDistributedLockInTransaction(
        tx,
        lockContext,
        EMAIL_LOCK_TTL_MS
      );
    }
  });
}

async function retryOrDeadLetter(job: OutboxJob, errorCode: string): Promise<void> {
  if (job.attempts >= MAX_ATTEMPTS) {
    await deadLetter(job, errorCode);
    return;
  }
  const exponential = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * 2 ** (job.attempts - 1));
  const delay = Math.max(1_000, Math.floor(exponential * (0.8 + Math.random() * 0.4)));
  const retried = await prisma.$executeRaw`
    UPDATE "password_reset_email_outbox"
    SET "status" = 'PENDING', "availableAt" = clock_timestamp() + (${delay} * INTERVAL '1 millisecond'),
        "lastErrorCode" = ${errorCode}, "leaseToken" = NULL, "leaseUntil" = NULL,
        "updatedAt" = clock_timestamp()
    WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
      AND "leaseToken" = ${job.leaseToken}::uuid
      AND "leaseUntil" > clock_timestamp()
      AND "expiresAt" > clock_timestamp()
  `;
  if (retried !== 1) await deadLetter(job, "REQUEST_EXPIRED");
}

async function releaseJobForShutdown(job: OutboxJob): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "password_reset_email_outbox"
    SET "status" = 'PENDING', "availableAt" = clock_timestamp(),
        "lastErrorCode" = 'WORKER_SHUTDOWN', "leaseToken" = NULL,
        "leaseUntil" = NULL, "updatedAt" = clock_timestamp()
    WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
      AND "leaseToken" = ${job.leaseToken}::uuid
      AND "leaseUntil" > clock_timestamp()
  `;
}

async function createOtpDelivery(
  job: OutboxJob,
  lockContext: DistributedLockContext
): Promise<void> {
  throwIfDistributedLockAborted(lockContext);
  const activeUser = await prisma.user.findUnique({
    where: { email: job.email },
    select: { id: true, isActive: true },
  });
  throwIfDistributedLockAborted(lockContext);
  if (!activeUser?.isActive) {
    await cancelJob(job, false, lockContext);
    return;
  }

  const otp = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
  const otpHash = await bcrypt.hash(otp, 10);
  throwIfDistributedLockAborted(lockContext);
  const issuanceId = crypto.randomUUID();
  const encrypted = encryptOtp(otp, { outboxId: job.id, email: job.email, issuanceId });
  throwIfDistributedLockAborted(lockContext);

  await prisma.$transaction(async (tx) => {
    await assertDistributedLockOwnedInTransaction(tx, lockContext);
    const cursor = await tx.$queryRaw<Array<{ lastSequence: bigint }>>`
      SELECT "lastSequence" FROM "password_reset_request_cursors"
      WHERE "email" = ${job.email} FOR UPDATE
    `;
    throwIfDistributedLockAborted(lockContext);

    const lease = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "password_reset_email_outbox"
      WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
        AND "leaseToken" = ${job.leaseToken}::uuid
        AND "leaseUntil" > clock_timestamp() AND "expiresAt" > clock_timestamp()
      FOR UPDATE
    `;
    throwIfDistributedLockAborted(lockContext);
    if (!lease[0]) throw new Error("Outbox lease was lost.");

    if (cursor[0]?.lastSequence !== job.requestSequence) {
      const cancelled = await tx.$executeRaw`
        UPDATE "password_reset_email_outbox"
        SET "status" = 'CANCELLED', "encryptedOtp" = NULL, "encryptionIv" = NULL,
            "encryptionAuthTag" = NULL, "encryptionKeyVersion" = NULL,
            "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = clock_timestamp()
        WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
          AND "leaseToken" = ${job.leaseToken}::uuid
          AND "leaseUntil" > clock_timestamp()
      `;
      if (cancelled !== 1) throw new Error("Outbox cancellation lease was lost.");
      await renewDistributedLockInTransaction(
        tx,
        lockContext,
        EMAIL_LOCK_TTL_MS
      );
      return;
    }

    // Older requests cannot replace the OTP because the cursor is locked and
    // checked in this same transaction as the upsert and job transition.
    await tx.passwordResetOTP.upsert({
      where: { email: job.email },
      create: {
        email: job.email,
        otpHash,
        deliveryState: "PENDING",
        issuanceId,
        attempts: 0,
        verified: false,
        resetTokenHash: null,
        expiresAt: job.expiresAt,
      },
      update: {
        otpHash,
        deliveryState: "PENDING",
        issuanceId,
        attempts: 0,
        verified: false,
        resetTokenHash: null,
        expiresAt: job.expiresAt,
        createdAt: new Date(),
      },
    });
    throwIfDistributedLockAborted(lockContext);
    const changed = await tx.$executeRaw`
      UPDATE "password_reset_email_outbox"
      SET "kind" = 'OTP_DELIVERY', "issuanceId" = ${issuanceId}::uuid,
          "encryptedOtp" = ${encrypted.ciphertext}, "encryptionIv" = ${encrypted.iv},
          "encryptionAuthTag" = ${encrypted.authTag}, "encryptionKeyVersion" = ${encrypted.keyVersion},
          "status" = 'PENDING', "availableAt" = clock_timestamp(),
          "attempts" = 0, "leaseToken" = NULL, "leaseUntil" = NULL,
          "updatedAt" = clock_timestamp()
      WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
        AND "leaseToken" = ${job.leaseToken}::uuid
        AND "leaseUntil" > clock_timestamp()
    `;
    if (changed !== 1) throw new Error("Outbox lease was lost.");
    await renewDistributedLockInTransaction(
      tx,
      lockContext,
      EMAIL_LOCK_TTL_MS
    );
  });
}

async function loadEncryptedPayload(
  job: OutboxJob,
  lockContext: DistributedLockContext
): Promise<EncryptedOtpPayload | null> {
  throwIfDistributedLockAborted(lockContext);
  const rows = await prisma.$queryRaw<Array<{
    encryptedOtp: string | null;
    encryptionIv: string | null;
    encryptionAuthTag: string | null;
    encryptionKeyVersion: string | null;
  }>>`
    SELECT "encryptedOtp", "encryptionIv", "encryptionAuthTag", "encryptionKeyVersion"
    FROM "password_reset_email_outbox"
    WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
      AND "leaseToken" = ${job.leaseToken}::uuid
      AND "leaseUntil" > clock_timestamp() AND "kind" = 'OTP_DELIVERY'
  `;
  throwIfDistributedLockAborted(lockContext);
  const row = rows[0];
  if (!row?.encryptedOtp || !row.encryptionIv || !row.encryptionAuthTag || !row.encryptionKeyVersion) {
    return null;
  }
  return {
    ciphertext: row.encryptedOtp,
    iv: row.encryptionIv,
    authTag: row.encryptionAuthTag,
    keyVersion: row.encryptionKeyVersion,
  };
}

type DeliveryValidation = {
  latest: boolean;
  otpValid: boolean;
  jobLeaseValid: boolean;
  expired: boolean;
  lockValid: boolean;
};

async function validateForDelivery(
  job: OutboxJob,
  lockContext: DistributedLockContext
): Promise<DeliveryValidation | null> {
  throwIfDistributedLockAborted(lockContext);
  const rows = await prisma.$queryRaw<DeliveryValidation[]>`
    SELECT
      cursor."lastSequence" = ${job.requestSequence} AS latest,
      COALESCE(
        otp."issuanceId" = ${job.issuanceId}::uuid
        AND otp."deliveryState" = 'PENDING'
        AND otp."expiresAt" > clock_timestamp(),
        FALSE
      ) AS "otpValid",
      outbox."leaseUntil" > clock_timestamp() AS "jobLeaseValid",
      (outbox."expiresAt" <= clock_timestamp()
        OR otp."expiresAt" <= clock_timestamp()) AS expired,
      COALESCE(
        email_lock."lockedBy" = ${lockContext.token}
        AND email_lock."lockedUntil" > clock_timestamp(),
        FALSE
      ) AS "lockValid"
    FROM "password_reset_email_outbox" AS outbox
    JOIN "password_reset_request_cursors" AS cursor ON cursor."email" = outbox."email"
    LEFT JOIN "password_reset_otps" AS otp ON otp."email" = outbox."email"
    LEFT JOIN "system_locks" AS email_lock ON email_lock."key" = ${lockContext.key}
    WHERE outbox."id" = ${job.id}::uuid AND outbox."status" = 'PROCESSING'
      AND outbox."leaseToken" = ${job.leaseToken}::uuid
  `;
  throwIfDistributedLockAborted(lockContext);
  return rows[0] ?? null;
}

async function acknowledgeDelivery(
  job: OutboxJob,
  lockContext: DistributedLockContext
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await assertDistributedLockOwnedInTransaction(tx, lockContext);
    const cursor = await tx.$queryRaw<Array<{ lastSequence: bigint }>>`
      SELECT "lastSequence" FROM "password_reset_request_cursors"
      WHERE "email" = ${job.email} FOR UPDATE
    `;
    throwIfDistributedLockAborted(lockContext);
    if (!cursor[0]) return;
    const owned = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "password_reset_email_outbox"
      WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
        AND "leaseToken" = ${job.leaseToken}::uuid
        AND "leaseUntil" > clock_timestamp() FOR UPDATE
    `;
    throwIfDistributedLockAborted(lockContext);
    if (!owned[0]) return;
    if (cursor[0]?.lastSequence !== job.requestSequence) {
      await tx.passwordResetOTP.deleteMany({
        where: { email: job.email, issuanceId: job.issuanceId!, deliveryState: "PENDING" },
      });
      throwIfDistributedLockAborted(lockContext);
      const cancelled = await tx.$executeRaw`
        UPDATE "password_reset_email_outbox"
        SET "status" = 'CANCELLED', "encryptedOtp" = NULL, "encryptionIv" = NULL,
            "encryptionAuthTag" = NULL, "encryptionKeyVersion" = NULL,
            "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = clock_timestamp()
        WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
          AND "leaseToken" = ${job.leaseToken}::uuid
          AND "leaseUntil" > clock_timestamp()
      `;
      if (cancelled !== 1) throw new Error("Outbox cancellation lease was lost.");
      await renewDistributedLockInTransaction(
        tx,
        lockContext,
        EMAIL_LOCK_TTL_MS
      );
      return;
    }

    const delivered = await tx.$executeRaw`
      UPDATE "password_reset_otps"
      SET "deliveryState" = 'DELIVERED',
          "expiresAt" = clock_timestamp() + (${OTP_TTL_MS} * INTERVAL '1 millisecond')
      WHERE "email" = ${job.email} AND "issuanceId" = ${job.issuanceId}::uuid
        AND "deliveryState" = 'PENDING' AND "expiresAt" > clock_timestamp()
    `;
    throwIfDistributedLockAborted(lockContext);
    if (delivered !== 1) {
      await tx.passwordResetOTP.deleteMany({
        where: { email: job.email, issuanceId: job.issuanceId!, deliveryState: "PENDING" },
      });
      throwIfDistributedLockAborted(lockContext);
      const cancelled = await tx.$executeRaw`
        UPDATE "password_reset_email_outbox"
        SET "status" = 'CANCELLED', "encryptedOtp" = NULL, "encryptionIv" = NULL,
            "encryptionAuthTag" = NULL, "encryptionKeyVersion" = NULL,
            "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = clock_timestamp()
        WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
          AND "leaseToken" = ${job.leaseToken}::uuid
          AND "leaseUntil" > clock_timestamp()
      `;
      if (cancelled !== 1) throw new Error("Outbox cancellation lease was lost.");
      await renewDistributedLockInTransaction(
        tx,
        lockContext,
        EMAIL_LOCK_TTL_MS
      );
      return;
    }

    const completed = await tx.$executeRaw`
      UPDATE "password_reset_email_outbox"
      SET "status" = 'DELIVERED', "sentAt" = clock_timestamp(),
          "encryptedOtp" = NULL, "encryptionIv" = NULL, "encryptionAuthTag" = NULL,
          "encryptionKeyVersion" = NULL, "leaseToken" = NULL, "leaseUntil" = NULL,
          "lastErrorCode" = NULL, "updatedAt" = clock_timestamp()
      WHERE "id" = ${job.id}::uuid AND "status" = 'PROCESSING'
        AND "leaseToken" = ${job.leaseToken}::uuid
        AND "leaseUntil" > clock_timestamp()
    `;
    throwIfDistributedLockAborted(lockContext);
    if (completed !== 1) throw new Error("Outbox acknowledgement lease was lost.");
    await renewDistributedLockInTransaction(
      tx,
      lockContext,
      EMAIL_LOCK_TTL_MS
    );
  });
}

async function deliverOtp(
  job: OutboxJob,
  lockContext: DistributedLockContext,
  shutdownSignal?: AbortSignal
): Promise<void> {
  throwIfDistributedLockAborted(lockContext);
  if (!job.issuanceId) {
    await deadLetter(job, "MISSING_ISSUANCE_ID", lockContext);
    return;
  }
  let validation = await validateForDelivery(job, lockContext);
  if (!validation || !validation.jobLeaseValid) {
    throw new Error("Outbox delivery lease was lost.");
  }
  if (!validation.lockValid) {
    throw new DistributedLockLostError(lockContext.key);
  }
  if (!validation.latest || !validation.otpValid) {
    if (validation.expired) {
      await deadLetter(job, "REQUEST_EXPIRED", lockContext);
    } else {
      await cancelJob(job, true, lockContext);
    }
    return;
  }

  const encrypted = await loadEncryptedPayload(job, lockContext);
  if (!encrypted) {
    await deadLetter(job, "MISSING_ENCRYPTED_PAYLOAD", lockContext);
    return;
  }

  let otp: string;
  try {
    otp = decryptOtp(encrypted, {
      outboxId: job.id,
      email: job.email,
      issuanceId: job.issuanceId,
    });
  } catch {
    await deadLetter(job, "DECRYPTION_FAILED", lockContext);
    return;
  }

  // Recheck the latest request and pending issuance immediately before SMTP.
  validation = await validateForDelivery(job, lockContext);
  if (!validation || !validation.jobLeaseValid) {
    throw new Error("Outbox delivery lease was lost.");
  }
  if (!validation.lockValid) {
    throw new DistributedLockLostError(lockContext.key);
  }
  if (!validation.latest || !validation.otpValid) {
    if (validation.expired) {
      await deadLetter(job, "REQUEST_EXPIRED", lockContext);
    } else {
      await cancelJob(job, true, lockContext);
    }
    return;
  }
  const deliverySignal = shutdownSignal
    ? AbortSignal.any([lockContext.signal, shutdownSignal])
    : lockContext.signal;
  if (deliverySignal.aborted) {
    throw deliverySignal.reason instanceof Error
      ? deliverySignal.reason
      : new Error("Password reset worker is shutting down.");
  }
  await sendOtpEmail(job.email, otp, {
    signal: deliverySignal,
    messageId: `<${job.id}@password-reset.avanflix>`,
  });
  if (deliverySignal.aborted) {
    throw deliverySignal.reason instanceof Error
      ? deliverySignal.reason
      : new Error("Password reset delivery lock was lost.");
  }
  throwIfDistributedLockAborted(lockContext);
  await acknowledgeDelivery(job, lockContext);
}

async function processJob(job: OutboxJob, shutdownSignal?: AbortSignal): Promise<void> {
  await withDistributedLock(
    emailLockKey(job.email),
    async (lockContext) => {
      throwIfDistributedLockAborted(lockContext);
      if (shutdownSignal?.aborted) {
        throw shutdownSignal.reason instanceof Error
          ? shutdownSignal.reason
          : new Error("Password reset worker is shutting down.");
      }
      throwIfDistributedLockAborted(lockContext);
      if (job.kind === "REQUEST") {
        await createOtpDelivery(job, lockContext);
      } else {
        await deliverOtp(job, lockContext, shutdownSignal);
      }
    },
    {
      ttlMs: EMAIL_LOCK_TTL_MS,
      waitTimeoutMs: 0,
      renewIntervalMs: EMAIL_LOCK_RENEW_INTERVAL_MS,
    }
  );
}

export async function processOnePasswordResetOutboxJob(
  emailFilter?: string,
  shutdownSignal?: AbortSignal
): Promise<boolean> {
  await expireOldJobs(emailFilter);
  if (shutdownSignal?.aborted) return false;
  const job = await claimNextJob(emailFilter);
  if (!job) return false;
  try {
    await processJob(job, shutdownSignal);
  } catch (error) {
    if (shutdownSignal?.aborted) {
      await releaseJobForShutdown(job);
    } else if (error instanceof DistributedLockLostError) {
      // Keep the processing lease intact; recovery can reclaim it after expiry.
    } else if (error instanceof Error && error.name === "OtpDecryptionError") {
      await deadLetter(job, "DECRYPTION_FAILED");
    } else {
      // Store only a fixed code: SMTP errors can include addresses or server text.
      await retryOrDeadLetter(job, "DELIVERY_OR_WORKER_ERROR");
    }
  }
  return true;
}

export async function writePasswordResetWorkerHeartbeat(): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "worker_heartbeats" ("workerName", "lastSeenAt")
    VALUES (${WORKER_NAME}, clock_timestamp())
    ON CONFLICT ("workerName") DO UPDATE SET "lastSeenAt" = clock_timestamp()
  `;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function runPasswordResetOutboxWorker(signal: AbortSignal): Promise<void> {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("DATABASE_URL is required by the password reset worker.");
  }
  validateOtpOutboxEncryptionConfiguration();
  await writePasswordResetWorkerHeartbeat();
  while (!signal.aborted) {
    const processed = await processOnePasswordResetOutboxJob(undefined, signal);
    await writePasswordResetWorkerHeartbeat();
    if (!processed) await delay(1_000, signal);
  }
}
