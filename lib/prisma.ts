import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

declare global {
  // eslint-disable-next-line no-var
  var _prismaClient: PrismaClient | undefined;
  // eslint-disable-next-line no-var
  var _prismaPgPool: Pool | undefined;
}

function resolvePoolMax(): number {
  const raw = process.env.PG_POOL_MAX;
  if (!raw) return 10;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 10;
}

/**
 * Creates and configures the PostgreSQL connection pool and Prisma Client.
 * Uses the PrismaPg driver adapter mandated by Prisma ORM 7 for PostgreSQL 15+.
 */
function createPrismaClient(): PrismaClient {
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error(
      "Missing required environment variable: DATABASE_URL for Prisma PostgreSQL connection. " +
        "Please configure DATABASE_URL in your environment pointing to the avanflix_work_tracker PostgreSQL database."
    );
  }

  const useSsl = process.env.PG_SSL === "true";

  // Reuse single pg.Pool across hot reloads in dev and persistent Node worker processes (PM2)
  const pool =
    globalThis._prismaPgPool ??
    new Pool({
      connectionString: databaseUrl,
      max: resolvePoolMax(),
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      ...(useSsl
        ? {
            ssl: {
              rejectUnauthorized:
                process.env.PG_SSL_REJECT_UNAUTHORIZED !== "false",
            },
          }
        : {}),
    });

  globalThis._prismaPgPool = pool;

  const adapter = new PrismaPg(pool);
  return new PrismaClient({ adapter });
}

/**
 * Lazy proxy singleton:
 * Ensures importing `prisma` does not throw during build time or during the existing
 * MongoDB-only operating period before PostgreSQL cutover.
 * The client and connection pool are only initialized on first property access.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    if (!globalThis._prismaClient) {
      globalThis._prismaClient = createPrismaClient();
    }
    return Reflect.get(globalThis._prismaClient, prop, receiver);
  },
});

/**
 * Explicit getter for the Prisma Client singleton instance.
 */
export function getPrismaClient(): PrismaClient {
  if (!globalThis._prismaClient) {
    globalThis._prismaClient = createPrismaClient();
  }
  return globalThis._prismaClient;
}

export default prisma;
