import { getPrismaClient } from "@/lib/prisma";
import { runPasswordResetOutboxWorker } from "@/lib/passwordResetOutbox";

const controller = new AbortController();
let stopping = false;

function requestShutdown() {
  if (stopping) return;
  stopping = true;
  controller.abort();
}

process.once("SIGINT", requestShutdown);
process.once("SIGTERM", requestShutdown);

async function main() {
  const requiredSmtp = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD"];
  if (requiredSmtp.some((name) => !process.env[name]?.trim())) {
    throw new Error("Password reset worker SMTP configuration is incomplete.");
  }
  getPrismaClient();
  await runPasswordResetOutboxWorker(controller.signal);
}

main()
  .catch(() => {
    // Avoid printing library errors that could contain SMTP or connection details.
    process.stderr.write("Password reset outbox worker stopped after an internal error.\n");
    process.exitCode = 1;
  })
  .finally(async () => {
    const client = globalThis._prismaClient;
    if (client) await client.$disconnect().catch(() => {});
    await globalThis._prismaPgPool?.end().catch(() => {});
  });
