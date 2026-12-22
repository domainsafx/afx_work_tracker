import { getPrismaClient } from "@/lib/prisma";

async function main() {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("DATABASE_URL is required for the worker health check.");
  }
  const prisma = getPrismaClient();
  const rows = await prisma.$queryRaw<Array<{
    lastSeenAt: Date | null;
    pending: bigint;
    processing: bigint;
    dead: bigint;
    expiredLeases: bigint;
    oldestPendingAt: Date | null;
  }>>`
    SELECT heartbeat."lastSeenAt",
      COUNT(*) FILTER (WHERE jobs."status" = 'PENDING') AS pending,
      COUNT(*) FILTER (WHERE jobs."status" = 'PROCESSING') AS processing,
      COUNT(*) FILTER (WHERE jobs."status" = 'DEAD') AS dead,
      COUNT(*) FILTER (WHERE jobs."status" = 'PROCESSING'
        AND jobs."leaseUntil" <= clock_timestamp()) AS "expiredLeases",
      MIN(jobs."createdAt") FILTER (WHERE jobs."status" = 'PENDING') AS "oldestPendingAt"
    FROM (SELECT "lastSeenAt" FROM "worker_heartbeats"
      WHERE "workerName" = 'password-reset-email-outbox') AS heartbeat
    FULL JOIN "password_reset_email_outbox" AS jobs ON TRUE
    GROUP BY heartbeat."lastSeenAt"
  `;
  const row = rows[0];
  const heartbeatAge = row?.lastSeenAt
    ? Date.now() - row.lastSeenAt.getTime()
    : Number.POSITIVE_INFINITY;
  const oldestPendingAge = row?.oldestPendingAt
    ? Date.now() - row.oldestPendingAt.getTime()
    : 0;
  const deliveryTargetExceeded = oldestPendingAge > 120_000;
  const expiredLeases = Number(row?.expiredLeases ?? 0);
  const healthy = heartbeatAge < 60_000 && !deliveryTargetExceeded && expiredLeases === 0;
  process.stdout.write(
    JSON.stringify({
      healthy,
      heartbeatAgeMs: Number.isFinite(heartbeatAge) ? heartbeatAge : null,
      pending: Number(row?.pending ?? 0),
      processing: Number(row?.processing ?? 0),
      dead: Number(row?.dead ?? 0),
      expiredLeases,
      oldestPendingAgeMs: oldestPendingAge,
      deliveryTargetExceeded,
    }) + "\n"
  );
  if (!healthy) process.exitCode = 1;
}

main()
  .catch(() => {
    process.stderr.write("Password reset worker health check failed.\n");
    process.exitCode = 1;
  })
  .finally(async () => {
    await globalThis._prismaClient?.$disconnect().catch(() => {});
    await globalThis._prismaPgPool?.end().catch(() => {});
  });
