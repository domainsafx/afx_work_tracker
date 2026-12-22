import { prisma } from "@/lib/prisma";

const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCH_SIZE = 500;

export interface PasswordResetOutboxRetentionOptions {
  dryRun?: boolean;
  batchSize?: number;
}

export interface PasswordResetOutboxRetentionResult {
  dryRun: boolean;
  eligibleJobs: number;
  eligibleCursors: number;
  deletedJobs: number;
  deletedCursors: number;
}

function validateBatchSize(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > MAX_BATCH_SIZE) {
    throw new Error(`batchSize must be an integer between 1 and ${MAX_BATCH_SIZE}.`);
  }
  return value;
}

/**
 * Removes only old terminal jobs. Cursor rows are locked before outbox rows,
 * matching request/worker transaction ordering. A cursor is removed only when
 * its entire outbox history and every OTP row for that email are gone.
 */
export async function prunePasswordResetOutbox(
  options: PasswordResetOutboxRetentionOptions = {}
): Promise<PasswordResetOutboxRetentionResult> {
  const dryRun = options.dryRun ?? true;
  const batchSize = validateBatchSize(options.batchSize ?? DEFAULT_BATCH_SIZE);
  const result: PasswordResetOutboxRetentionResult = {
    dryRun,
    eligibleJobs: 0,
    eligibleCursors: 0,
    deletedJobs: 0,
    deletedCursors: 0,
  };

  const candidateEmails = await prisma.$queryRaw<Array<{ email: string }>>`
    SELECT job."email", MIN(job."updatedAt") AS "oldestTerminalAt"
    FROM "password_reset_email_outbox" AS job
    WHERE (
      (job."status" IN ('DELIVERED', 'CANCELLED')
        AND job."updatedAt" <= clock_timestamp() - INTERVAL '30 days')
      OR (job."status" = 'DEAD'
        AND job."updatedAt" <= clock_timestamp() - INTERVAL '90 days')
    )
      AND (job."leaseUntil" IS NULL OR job."leaseUntil" <= clock_timestamp())
      AND NOT EXISTS (
        SELECT 1 FROM "password_reset_otps" AS otp
        WHERE otp."email" = job."email"
          AND otp."issuanceId" = job."issuanceId"
          AND otp."expiresAt" > clock_timestamp()
      )
    GROUP BY job."email"
    ORDER BY MIN(job."updatedAt"), job."email"
    LIMIT ${batchSize}
  `;

  let remaining = batchSize;
  for (const { email } of candidateEmails) {
    if (remaining <= 0) break;
    const emailResult = await prisma.$transaction(async (tx) => {
      // This lock serializes cursor deletion with new request sequencing.
      const cursor = await tx.$queryRaw<Array<{ email: string }>>`
        SELECT "email" FROM "password_reset_request_cursors"
        WHERE "email" = ${email}
        FOR UPDATE SKIP LOCKED
      `;
      if (!cursor[0]) return { jobs: 0, cursor: 0 };

      let selected: Array<{ id: string }>;
      if (dryRun) {
        selected = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT job."id"
          FROM "password_reset_email_outbox" AS job
          WHERE job."email" = ${email}
            AND (
              (job."status" IN ('DELIVERED', 'CANCELLED')
                AND job."updatedAt" <= clock_timestamp() - INTERVAL '30 days')
              OR (job."status" = 'DEAD'
                AND job."updatedAt" <= clock_timestamp() - INTERVAL '90 days')
            )
            AND (job."leaseUntil" IS NULL OR job."leaseUntil" <= clock_timestamp())
            AND NOT EXISTS (
              SELECT 1 FROM "password_reset_otps" AS otp
              WHERE otp."email" = job."email"
                AND otp."issuanceId" = job."issuanceId"
                AND otp."expiresAt" > clock_timestamp()
            )
          ORDER BY job."updatedAt", job."id"
          FOR UPDATE OF job SKIP LOCKED
          LIMIT ${remaining}
        `;
      } else {
        selected = await tx.$queryRaw<Array<{ id: string }>>`
          WITH candidates AS (
            SELECT job."id"
            FROM "password_reset_email_outbox" AS job
            WHERE job."email" = ${email}
              AND (
                (job."status" IN ('DELIVERED', 'CANCELLED')
                  AND job."updatedAt" <= clock_timestamp() - INTERVAL '30 days')
                OR (job."status" = 'DEAD'
                  AND job."updatedAt" <= clock_timestamp() - INTERVAL '90 days')
              )
              AND (job."leaseUntil" IS NULL OR job."leaseUntil" <= clock_timestamp())
              AND NOT EXISTS (
                SELECT 1 FROM "password_reset_otps" AS otp
                WHERE otp."email" = job."email"
                  AND otp."issuanceId" = job."issuanceId"
                  AND otp."expiresAt" > clock_timestamp()
              )
            ORDER BY job."updatedAt", job."id"
            FOR UPDATE OF job SKIP LOCKED
            LIMIT ${remaining}
          )
          DELETE FROM "password_reset_email_outbox" AS job
          USING candidates
          WHERE job."id" = candidates."id"
          RETURNING job."id"
        `;
      }

      if (selected.length === 0) return { jobs: 0, cursor: 0 };

      const counts = await tx.$queryRaw<Array<{
        remainingJobs: bigint;
        hasOtp: boolean;
      }>>`
        SELECT
          (SELECT COUNT(*) FROM "password_reset_email_outbox" WHERE "email" = ${email}) AS "remainingJobs",
          EXISTS (SELECT 1 FROM "password_reset_otps" WHERE "email" = ${email}) AS "hasOtp"
      `;
      const noOtherRecords =
        (dryRun
          ? counts[0]?.remainingJobs === BigInt(selected.length)
          : counts[0]?.remainingJobs === BigInt(0)) &&
        !counts[0]?.hasOtp;
      const cursorEligible = noOtherRecords ? 1 : 0;

      if (dryRun) {
        return { jobs: selected.length, cursor: cursorEligible };
      }

      const deletedCursor = noOtherRecords
        ? await tx.$executeRaw`
            DELETE FROM "password_reset_request_cursors"
            WHERE "email" = ${email}
              AND NOT EXISTS (
                SELECT 1 FROM "password_reset_email_outbox" WHERE "email" = ${email}
              )
              AND NOT EXISTS (
                SELECT 1 FROM "password_reset_otps" WHERE "email" = ${email}
              )
          `
        : 0;
      return { jobs: selected.length, cursor: deletedCursor };
    });

    remaining -= emailResult.jobs;
    result.eligibleJobs += emailResult.jobs;
    result.eligibleCursors += dryRun ? emailResult.cursor : 0;
    result.deletedJobs += dryRun ? 0 : emailResult.jobs;
    result.deletedCursors += dryRun ? 0 : emailResult.cursor;
  }

  return result;
}
