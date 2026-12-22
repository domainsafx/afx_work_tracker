import { getPrismaClient } from "@/lib/prisma";
import { prunePasswordResetOutbox } from "@/lib/passwordResetOutboxRetention";

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--dry-run" && arg !== "--apply") || args.length > 1) {
    throw new Error("Use --dry-run or --apply.");
  }
  if (!process.env.DATABASE_URL?.trim()) {
    throw new Error("DATABASE_URL is required for the retention command.");
  }

  const dryRun = args[0] !== "--apply";
  getPrismaClient();
  const result = await prunePasswordResetOutbox({ dryRun, batchSize: 100 });
  // Result is count-only; do not log addresses, OTPs, keys, or row payloads.
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

main()
  .catch(() => {
    process.stderr.write("Password reset outbox retention command failed.\n");
    process.exitCode = 1;
  })
  .finally(async () => {
    await globalThis._prismaClient?.$disconnect().catch(() => {});
    await globalThis._prismaPgPool?.end().catch(() => {});
  });
