import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  vi,
} from "vitest";
import crypto from "crypto";
import { isIP } from "node:net";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { _resetRateLimitBuckets } from "@/lib/rateLimit";

vi.mock("@/lib/mailer", () => ({
  sendOtpEmail: vi.fn(async () => { }),
}));

const rawTestUrl = process.env.TEST_DATABASE_URL?.trim() ?? "";

function isSafeDedicatedTestDatabase(
  url: string,
  remoteHostAllowlist = process.env.TEST_DATABASE_HOST_ALLOWLIST ?? ""
): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    return false;
  }

  let username: string;
  let database: string;
  try {
    username = decodeURIComponent(parsed.username).toLowerCase();
    database = decodeURIComponent(parsed.pathname.replace(/^\/+/, "")).toLowerCase();
  } catch {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  const identity = `${hostname}/${username}/${database}`;

  // Require a database name with a clear test marker. Also reject the project's
  // known production database/roles, Supabase, and Community OTT identifiers.
  if (!/(^|[_-])test([_-]|$)/.test(database)) return false;
  if (
    /supabase|avanflix_work_tracker|community[_-]?ott|production|(^|[._-])prod([._-]|$)/.test(
      identity
    ) ||
    username === "avanflix_app" ||
    username === "avanflix_migrator"
  ) {
    return false;
  }

  const loopback =
    hostname === "localhost" ||
    hostname === "::1" ||
    (isIP(hostname) === 4 && hostname.split(".")[0] === "127");
  if (!loopback) {
    const allowedHosts = remoteHostAllowlist
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean);
    if (!allowedHosts.includes(hostname)) return false;
  }

  return true;
}

function identityMatchesTestTarget(
  database: string,
  role: string,
  url: string
): boolean {
  let expectedDatabase = "";
  let expectedRole = "";
  try {
    const parsed = new URL(url);
    expectedDatabase = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    expectedRole = decodeURIComponent(parsed.username);
  } catch {
    return false;
  }
  const identity = `${database}/${role}`.toLowerCase();
  return (
    database === expectedDatabase &&
    role === expectedRole &&
    /(^|[_-])test([_-]|$)/i.test(database) &&
    !/supabase|avanflix_work_tracker|community[_-]?ott|production|(^|[._-])prod([._-]|$)/.test(identity) &&
    role.toLowerCase() !== "avanflix_app" &&
    role.toLowerCase() !== "avanflix_migrator"
  );
}

const hasSafeTestDb = isSafeDedicatedTestDatabase(rawTestUrl);

describe("PostgreSQL integration database safety guard", () => {
  it("accepts a dedicated test database URL", () => {
    expect(
      isSafeDedicatedTestDatabase(
        "postgresql://test_user:test_pass@127.0.0.1:5432/password_reset_test"
      )
    ).toBe(true);
  });

  it("accepts a remote disposable database only when its exact host is allowlisted", () => {
    const url = "postgresql://test_user:test_pass@db-test.example.net/password_reset_test";
    expect(isSafeDedicatedTestDatabase(url, "")).toBe(false);
    expect(isSafeDedicatedTestDatabase(url, "db-test.example.net")).toBe(true);
  });

  it("requires the connected database and role to match the guarded TEST_DATABASE_URL", () => {
    const url = "postgresql://test_user:test_pass@127.0.0.1/password_reset_test";
    expect(identityMatchesTestTarget("password_reset_test", "test_user", url)).toBe(true);
    expect(identityMatchesTestTarget("avanflix_work_tracker", "test_user", url)).toBe(false);
    expect(identityMatchesTestTarget("password_reset_test", "avanflix_app", url)).toBe(false);
  });

  it.each([
    "postgresql://avanflix_app:secret@db.example.com/avanflix_work_tracker",
    "postgresql://user:secret@db.example.com/community_ott_test",
    "postgresql://user:secret@prod-db.example.com/work_tracker_test",
    "postgresql://avanflix_migrator:secret@127.0.0.1/work_tracker_test",
    "not-a-postgresql-url",
  ])("rejects unsafe or ambiguous database URL %s", (url) => {
    expect(isSafeDedicatedTestDatabase(url)).toBe(false);
  });
});

describe.skipIf(!hasSafeTestDb)(
  "PostgreSQL Integration: Password Reset & Distributed Lock Concurrency",
  () => {
    let testPool: Pool;
    let testPrisma: PrismaClient;
    let forgotPost: typeof import("@/app/api/auth/forgot-password/route").POST;
    let verifyPost: typeof import("@/app/api/auth/verify-otp/route").POST;
    let resetPost: typeof import("@/app/api/auth/reset-password/route").POST;
    let lockMod: typeof import("@/lib/distributedLock");
    let outboxWorker: typeof import("@/lib/passwordResetOutbox");
    let retention: typeof import("@/lib/passwordResetOutboxRetention");

    const originalDatabaseUrl = process.env.DATABASE_URL;
    const originalTrustCloudflare = process.env.TRUST_CLOUDFLARE;
    const originalUpstashUrl = process.env.UPSTASH_REDIS_REST_URL;
    const originalUpstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    const originalRequireSharedRateLimit = process.env.REQUIRE_SHARED_RATE_LIMIT;
    const originalOtpKeyVersion = process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION;
    const originalOtpKeyV1 = process.env.OTP_OUTBOX_ENCRYPTION_KEY_v1;

    const testRunId = crypto.randomUUID().slice(0, 8);
    const testEmail = `pg-reset-test-${testRunId}@avanflix.local`;
    const lockPrefix = `pg-test-lock:${testRunId}`;

    function makeReq(url: string, body: unknown, ip: string): NextRequest {
      return new NextRequest(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": ip,
        },
        body: JSON.stringify(body),
      });
    }

    beforeAll(async () => {
      process.env.DATABASE_URL = rawTestUrl;
      process.env.TRUST_CLOUDFLARE = "true";
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
      delete process.env.REQUIRE_SHARED_RATE_LIMIT;
      process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION = "v1";
      process.env.OTP_OUTBOX_ENCRYPTION_KEY_v1 = Buffer.alloc(32, 0x2a).toString("base64");

      testPool = new Pool({ connectionString: rawTestUrl, max: 10 });
      const identity = await testPool.query<{
        database: string;
        role: string;
      }>("SELECT current_database() AS database, current_user AS role");
      const actual = identity.rows[0];
      if (
        !actual ||
        !identityMatchesTestTarget(actual.database, actual.role, rawTestUrl)
      ) {
        throw new Error("TEST_DATABASE_URL identity does not match a disposable test database.");
      }
      const requiredTables = await testPool.query<{
        otpTable: string | null;
        userTable: string | null;
        cursorTable: string | null;
        outboxTable: string | null;
      }>(`SELECT
        to_regclass('public.password_reset_otps') AS "otpTable",
        to_regclass('public.users') AS "userTable",
        to_regclass('public.password_reset_request_cursors') AS "cursorTable",
        to_regclass('public.password_reset_email_outbox') AS "outboxTable"`);
      if (Object.values(requiredTables.rows[0] ?? {}).some((table) => table === null)) {
        throw new Error("Apply the repository migrations to this disposable test database before running integration tests.");
      }
      testPrisma = new PrismaClient({ adapter: new PrismaPg(testPool) });

      globalThis._prismaPgPool = testPool;
      globalThis._prismaClient = testPrisma;

      ({ POST: forgotPost } = await import("@/app/api/auth/forgot-password/route"));
      ({ POST: verifyPost } = await import("@/app/api/auth/verify-otp/route"));
      ({ POST: resetPost } = await import("@/app/api/auth/reset-password/route"));
      lockMod = await import("@/lib/distributedLock");
      outboxWorker = await import("@/lib/passwordResetOutbox");
      retention = await import("@/lib/passwordResetOutboxRetention");

      const passwordHash = await bcrypt.hash("InitialPass#123", 4);
      await testPrisma.user.upsert({
        where: { email: testEmail },
        create: {
          name: "PG Integration Test User",
          email: testEmail,
          passwordHash,
          isActive: true,
        },
        update: {
          passwordHash,
          isActive: true,
        },
      });
    });

    beforeEach(async () => {
      _resetRateLimitBuckets();
      vi.mocked((await import("@/lib/mailer")).sendOtpEmail).mockClear();
      await testPrisma.passwordResetEmailOutbox.deleteMany({
        where: { email: testEmail },
      });
      await testPrisma.passwordResetRequestCursor.deleteMany({
        where: { email: testEmail },
      });
      await testPrisma.passwordResetOTP.deleteMany({
        where: { email: testEmail },
      });
      await testPrisma.systemLock.deleteMany({
        where: {
          OR: [
            { key: { startsWith: lockPrefix } },
            {
              key: `forgot-password:${crypto.createHash("sha256").update(testEmail).digest("hex")}`,
            },
            {
              key: `password-reset-outbox:${crypto.createHash("sha256").update(testEmail).digest("hex")}`,
            },
          ],
        },
      });
    });

    afterAll(async () => {
      if (testPrisma) {
        await testPrisma.passwordResetEmailOutbox
          .deleteMany({ where: { email: testEmail } })
          .catch(() => { });
        await testPrisma.passwordResetRequestCursor
          .deleteMany({ where: { email: testEmail } })
          .catch(() => { });
        await testPrisma.passwordResetOTP
          .deleteMany({ where: { email: testEmail } })
          .catch(() => { });
        await testPrisma.systemLock
          .deleteMany({
            where: {
              OR: [
                { key: { startsWith: lockPrefix } },
                {
                  key: `forgot-password:${crypto.createHash("sha256").update(testEmail).digest("hex")}`,
                },
              ],
            },
          })
          .catch(() => { });
        await testPrisma.user
          .deleteMany({ where: { email: testEmail } })
          .catch(() => { });
        await testPrisma.$disconnect().catch(() => { });
      }
      if (testPool) {
        await testPool.end().catch(() => { });
      }
      globalThis._prismaClient = undefined;
      globalThis._prismaPgPool = undefined;

      if (originalDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = originalDatabaseUrl;
      }
      if (originalTrustCloudflare === undefined) {
        delete process.env.TRUST_CLOUDFLARE;
      } else {
        process.env.TRUST_CLOUDFLARE = originalTrustCloudflare;
      }
      if (originalUpstashUrl === undefined) {
        delete process.env.UPSTASH_REDIS_REST_URL;
      } else {
        process.env.UPSTASH_REDIS_REST_URL = originalUpstashUrl;
      }
      if (originalUpstashToken === undefined) {
        delete process.env.UPSTASH_REDIS_REST_TOKEN;
      } else {
        process.env.UPSTASH_REDIS_REST_TOKEN = originalUpstashToken;
      }
      if (originalRequireSharedRateLimit === undefined) {
        delete process.env.REQUIRE_SHARED_RATE_LIMIT;
      } else {
        process.env.REQUIRE_SHARED_RATE_LIMIT = originalRequireSharedRateLimit;
      }
      if (originalOtpKeyVersion === undefined) {
        delete process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION;
      } else {
        process.env.OTP_OUTBOX_ACTIVE_KEY_VERSION = originalOtpKeyVersion;
      }
      if (originalOtpKeyV1 === undefined) {
        delete process.env.OTP_OUTBOX_ENCRYPTION_KEY_v1;
      } else {
        process.env.OTP_OUTBOX_ENCRYPTION_KEY_v1 = originalOtpKeyV1;
      }
    });

    it("orders concurrent requests and creates an OTP only when the worker handles the latest request", async () => {
      const { sendOtpEmail } = await import("@/lib/mailer");
      const responses = await Promise.all(
        ["10.89.0.1", "10.89.0.2"].map((ip) =>
          forgotPost(
            makeReq(
              "http://localhost/api/auth/forgot-password",
              { email: testEmail },
              ip
            )
          )
        )
      );

      expect(responses.map((response) => response.status)).toEqual([202, 202]);
      expect(vi.mocked(sendOtpEmail)).not.toHaveBeenCalled();

      const jobsBeforeWorker = await testPrisma.passwordResetEmailOutbox.findMany({
        where: { email: testEmail },
        orderBy: { requestSequence: "asc" },
      });
      expect(jobsBeforeWorker).toHaveLength(2);
      expect(jobsBeforeWorker[0].status).toBe("CANCELLED");
      expect(jobsBeforeWorker[1].kind).toBe("REQUEST");
      expect(jobsBeforeWorker[1].status).toBe("PENDING");

      expect(await outboxWorker.processOnePasswordResetOutboxJob(testEmail)).toBe(true);
      const pendingOtp = await testPrisma.passwordResetOTP.findUnique({
        where: { email: testEmail },
      });
      expect(pendingOtp?.deliveryState).toBe("PENDING");
      expect(pendingOtp?.attempts).toBe(0);

      expect(await outboxWorker.processOnePasswordResetOutboxJob(testEmail)).toBe(true);
      expect(vi.mocked(sendOtpEmail)).toHaveBeenCalledTimes(1);

      const deliveredOtps = vi.mocked(sendOtpEmail).mock.calls.map((call) => call[1]);
      const row = await testPrisma.passwordResetOTP.findUnique({
        where: { email: testEmail },
      });
      expect(row).not.toBeNull();
      expect(row!.deliveryState).toBe("DELIVERED");
      expect(await bcrypt.compare(deliveredOtps.at(-1)!, row!.otpHash)).toBe(true);
      const verified = await verifyPost(
        makeReq(
          "http://localhost/api/auth/verify-otp",
          { email: testEmail, otp: deliveredOtps.at(-1) },
          "10.86.0.1"
        )
      );
      expect(verified.status).toBe(200);
    });

    it("serializes concurrent cursor increments without reusing request sequences", async () => {
      await Promise.all(
        Array.from({ length: 8 }, () =>
          outboxWorker.enqueuePasswordResetRequest(testEmail)
        )
      );

      const cursor = await testPrisma.passwordResetRequestCursor.findUniqueOrThrow({
        where: { email: testEmail },
      });
      const jobs = await testPrisma.passwordResetEmailOutbox.findMany({
        where: { email: testEmail },
        orderBy: { requestSequence: "asc" },
      });
      expect(cursor.lastSequence).toBe(BigInt(8));
      expect(jobs.map((job) => job.requestSequence)).toEqual([
        ...Array.from({ length: 8 }, (_, index) => BigInt(index + 1)),
      ]);
      expect(jobs.filter((job) => job.status === "PENDING")).toHaveLength(1);
      expect(jobs.at(-1)?.status).toBe("PENDING");
    });

    it("retention dry-run reports an aged terminal job without deleting it", async () => {
      await outboxWorker.enqueuePasswordResetRequest(testEmail);
      const job = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
        where: { email: testEmail },
      });
      await testPool.query(
        `UPDATE "password_reset_email_outbox"
         SET "status" = 'CANCELLED', "updatedAt" = clock_timestamp() - INTERVAL '31 days'
         WHERE "id" = $1`,
        [job.id]
      );

      const preview = await retention.prunePasswordResetOutbox({
        dryRun: true,
        batchSize: 10,
      });
      expect(preview.eligibleJobs).toBe(1);
      expect(preview.eligibleCursors).toBe(1);
      expect(preview.deletedJobs).toBe(0);
      expect(preview.deletedCursors).toBe(0);
      expect(await testPrisma.passwordResetEmailOutbox.findUnique({ where: { id: job.id } })).not.toBeNull();
      expect(await testPrisma.passwordResetRequestCursor.findUnique({ where: { email: testEmail } })).not.toBeNull();

      const applied = await retention.prunePasswordResetOutbox({
        dryRun: false,
        batchSize: 10,
      });
      expect(applied.deletedJobs).toBe(1);
      expect(applied.deletedCursors).toBe(1);
      expect(await testPrisma.passwordResetEmailOutbox.findUnique({ where: { id: job.id } })).toBeNull();
      expect(await testPrisma.passwordResetRequestCursor.findUnique({ where: { email: testEmail } })).toBeNull();
    });

    it("retention preserves active jobs, unexpired leases, and OTPs required for verification", async () => {
      await Promise.all([
        outboxWorker.enqueuePasswordResetRequest(testEmail),
        outboxWorker.enqueuePasswordResetRequest(testEmail),
        outboxWorker.enqueuePasswordResetRequest(testEmail),
      ]);
      const jobs = await testPrisma.passwordResetEmailOutbox.findMany({
        where: { email: testEmail },
        orderBy: { requestSequence: "asc" },
      });
      const protectedIssuanceId = crypto.randomUUID();
      await testPool.query(
        `UPDATE "password_reset_email_outbox"
         SET "status" = 'CANCELLED', "leaseToken" = $2, "leaseUntil" = clock_timestamp() + INTERVAL '1 hour',
             "updatedAt" = clock_timestamp() - INTERVAL '120 days'
         WHERE "id" = $1`,
        [jobs[0].id, crypto.randomUUID()]
      );
      await testPool.query(
        `UPDATE "password_reset_email_outbox"
         SET "status" = 'DELIVERED', "issuanceId" = $2, "sentAt" = clock_timestamp(),
             "updatedAt" = clock_timestamp() - INTERVAL '40 days'
         WHERE "id" = $1`,
        [jobs[1].id, protectedIssuanceId]
      );
      await testPrisma.passwordResetOTP.create({
        data: {
          email: testEmail,
          otpHash: await bcrypt.hash("456789", 4),
          deliveryState: "DELIVERED",
          issuanceId: protectedIssuanceId,
          expiresAt: new Date(Date.now() + 5 * 60_000),
        },
      });
      await testPool.query(
        `UPDATE "password_reset_email_outbox"
         SET "status" = 'PROCESSING', "leaseToken" = $2,
             "leaseUntil" = clock_timestamp() + INTERVAL '1 hour',
             "updatedAt" = clock_timestamp() - INTERVAL '120 days'
         WHERE "id" = $1`,
        [jobs[2].id, crypto.randomUUID()]
      );

      const result = await retention.prunePasswordResetOutbox({
        dryRun: false,
        batchSize: 10,
      });

      expect(result.deletedJobs).toBe(0);
      expect(result.deletedCursors).toBe(0);
      expect(await testPrisma.passwordResetEmailOutbox.count({ where: { email: testEmail } })).toBe(3);
      expect(await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } })).not.toBeNull();
      expect(await testPrisma.passwordResetRequestCursor.findUnique({ where: { email: testEmail } })).not.toBeNull();
    });

    it("rolls back OTP persistence when the matching outbox transition violates a unique constraint", async () => {
      const collisionIssuanceId = crypto.randomUUID();
      await testPrisma.passwordResetEmailOutbox.create({
        data: {
          email: testEmail,
          kind: "OTP_DELIVERY",
          status: "DEAD",
          requestSequence: BigInt(999),
          issuanceId: collisionIssuanceId,
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      });
      await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.89.0.4")
      );

      const workerLeaseId = crypto.randomUUID();
      const randomUuid = vi.spyOn(crypto, "randomUUID");
      randomUuid
        .mockReturnValueOnce(workerLeaseId)
        .mockReturnValueOnce(collisionIssuanceId);
      try {
        await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      } finally {
        randomUuid.mockRestore();
      }

      const requestJob = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
        where: { email: testEmail, requestSequence: BigInt(1) },
      });
      expect(requestJob.kind).toBe("REQUEST");
      expect(requestJob.status).toBe("PENDING");
      expect(requestJob.issuanceId).toBeNull();
      expect(requestJob.encryptedOtp).toBeNull();
      expect(await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } })).toBeNull();
    });

    it("invalidates a previously delivered OTP when a newer request is accepted", async () => {
      await testPrisma.passwordResetOTP.create({
        data: {
          email: testEmail,
          otpHash: await bcrypt.hash("123456", 4),
          deliveryState: "DELIVERED",
          attempts: 0,
          verified: false,
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      });

      const accepted = await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.89.0.3")
      );

      expect(accepted.status).toBe(202);
      expect(await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } })).toBeNull();
      const verification = await verifyPost(
        makeReq("http://localhost/api/auth/verify-otp", { email: testEmail, otp: "123456" }, "10.86.0.2")
      );
      expect(verification.status).toBe(400);
      expect((await verification.json()).code).toBe("OTP_NOT_VERIFIED");
    });

    it("returns the common failure response for pending delivery without consuming an OTP attempt", async () => {
      await testPrisma.passwordResetOTP.create({
        data: {
          email: testEmail,
          otpHash: await bcrypt.hash("123456", 4),
          attempts: 0,
          verified: false,
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      });

      const response = await verifyPost(
        makeReq("http://localhost/api/auth/verify-otp", { email: testEmail, otp: "123456" }, "10.88.0.1")
      );
      const payload = await response.json();
      const row = await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } });
      expect(response.status).toBe(400);
      expect(payload.code).toBe("OTP_NOT_VERIFIED");
      expect(response.headers.get("Retry-After")).toBeNull();
      expect(row?.attempts).toBe(0);
      expect(row?.verified).toBe(false);
    });

    it("recovers an expired request lease and creates one pending OTP issuance", async () => {
      const accepted = await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.87.0.1")
      );
      expect(accepted.status).toBe(202);
      const job = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
        where: { email: testEmail },
      });
      await testPrisma.passwordResetEmailOutbox.update({
        where: { id: job.id },
        data: {
          status: "PROCESSING",
          attempts: 1,
          leaseToken: crypto.randomUUID(),
          leaseUntil: new Date(Date.now() - 1_000),
        },
      });

      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      const recovered = await testPrisma.passwordResetEmailOutbox.findUnique({
        where: { id: job.id },
      });
      const otp = await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } });
      expect(recovered?.kind).toBe("OTP_DELIVERY");
      expect(recovered?.status).toBe("PENDING");
      expect(recovered?.attempts).toBe(0);
      expect(otp?.deliveryState).toBe("PENDING");
    });

    it("does not create an OTP when the email lock expires during REQUEST processing", async () => {
      await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.87.0.2")
      );
      const emailLockKey = `password-reset-outbox:${crypto
        .createHash("sha256")
        .update(testEmail)
        .digest("hex")}`;
      const originalHash = bcrypt.hash.bind(bcrypt);
      const expireLockAfterHash = vi
        .spyOn(bcrypt, "hash")
        .mockImplementationOnce(async (value, saltOrRounds) => {
          const hash = await originalHash(value, saltOrRounds);
          await testPool.query(
            `UPDATE "system_locks"
             SET "lockedUntil" = clock_timestamp() - INTERVAL '1 second'
             WHERE "key" = $1`,
            [emailLockKey]
          );
          return hash;
        });

      try {
        expect(await outboxWorker.processOnePasswordResetOutboxJob(testEmail)).toBe(true);
      } finally {
        expireLockAfterHash.mockRestore();
      }

      const job = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
        where: { email: testEmail },
      });
      expect(job.kind).toBe("REQUEST");
      expect(job.status).toBe("PROCESSING");
      expect(await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } })).toBeNull();
    });

    it("does not acknowledge SMTP delivery after the email lock expires", async () => {
      await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.87.0.3")
      );
      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      const emailLockKey = `password-reset-outbox:${crypto
        .createHash("sha256")
        .update(testEmail)
        .digest("hex")}`;
      const send = vi.mocked((await import("@/lib/mailer")).sendOtpEmail);
      send.mockImplementationOnce(async () => {
        await testPool.query(
          `UPDATE "system_locks"
           SET "lockedUntil" = clock_timestamp() - INTERVAL '1 second'
           WHERE "key" = $1`,
          [emailLockKey]
        );
      });

      expect(await outboxWorker.processOnePasswordResetOutboxJob(testEmail)).toBe(true);

      const job = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
        where: { email: testEmail },
      });
      const otp = await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } });
      expect(send).toHaveBeenCalledTimes(1);
      expect(job.kind).toBe("OTP_DELIVERY");
      expect(job.status).toBe("PROCESSING");
      expect(otp?.deliveryState).toBe("PENDING");
    });

    it("serializes concurrent workers processing the same email", async () => {
      await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.87.0.4")
      );
      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);

      const send = vi.mocked((await import("@/lib/mailer")).sendOtpEmail);
      let notifySendStarted!: () => void;
      let finishSend!: () => void;
      const sendStarted = new Promise<void>((resolve) => {
        notifySendStarted = resolve;
      });
      const sendGate = new Promise<void>((resolve) => {
        finishSend = resolve;
      });
      send.mockImplementationOnce(async () => {
        notifySendStarted();
        await sendGate;
      });

      const firstWorker = outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      await sendStarted;
      const secondWorker = outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      await expect(secondWorker).resolves.toBe(false);
      finishSend();
      await expect(firstWorker).resolves.toBe(true);

      expect(send).toHaveBeenCalledTimes(1);
      const job = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
        where: { email: testEmail },
      });
      const otp = await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } });
      expect(job.status).toBe("DELIVERED");
      expect(otp?.deliveryState).toBe("DELIVERED");
    });

    it("expires abandoned deliveries, dead-letters them, and clears pending OTP data", async () => {
      await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.82.0.1")
      );
      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      const job = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
        where: { email: testEmail },
      });
      await testPrisma.$transaction([
        testPrisma.passwordResetEmailOutbox.update({
          where: { id: job.id },
          data: { expiresAt: new Date(Date.now() - 1_000) },
        }),
        testPrisma.passwordResetOTP.update({
          where: { email: testEmail },
          data: { expiresAt: new Date(Date.now() - 1_000) },
        }),
      ]);

      expect(await outboxWorker.processOnePasswordResetOutboxJob(testEmail)).toBe(false);
      const expired = await testPrisma.passwordResetEmailOutbox.findUnique({
        where: { id: job.id },
      });
      expect(expired?.status).toBe("DEAD");
      expect(expired?.encryptedOtp).toBeNull();
      expect(await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } })).toBeNull();
    });

    it("reclaims an expired delivery lease and retries the same encrypted OTP after an ambiguous SMTP acknowledgement", async () => {
      await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.85.0.1")
      );
      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      const send = vi.mocked((await import("@/lib/mailer")).sendOtpEmail);
      let firstOtp = "";
      send.mockImplementationOnce(async (_to, otp) => {
        firstOtp = otp;
        // Model the relay accepting the message while the client loses its final acknowledgement.
        throw new Error("simulated acknowledgement loss");
      });
      send.mockImplementationOnce(async () => { });

      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      let job = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
        where: { email: testEmail },
      });
      expect(job.status).toBe("PENDING");
      expect(job.encryptedOtp).toBeTruthy();
      await testPrisma.passwordResetEmailOutbox.update({
        where: { id: job.id },
        data: {
          status: "PROCESSING",
          availableAt: new Date(Date.now() - 1_000),
          leaseToken: crypto.randomUUID(),
          leaseUntil: new Date(Date.now() - 1_000),
        },
      });
      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      job = await testPrisma.passwordResetEmailOutbox.findUniqueOrThrow({
        where: { id: job.id },
      });
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[0][1]).toBe(firstOtp);
      expect(send.mock.calls[1][1]).toBe(firstOtp);
      expect(job.status).toBe("DELIVERED");
      expect(job.encryptedOtp).toBeNull();
    });

    it("dead-letters exhausted delivery retries and invalidates only its pending OTP", async () => {
      await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.84.0.1")
      );
      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      let job = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
        where: { email: testEmail },
      });
      await testPrisma.passwordResetEmailOutbox.update({
        where: { id: job.id },
        data: { attempts: 6, availableAt: new Date(Date.now() - 1_000) },
      });
      vi.mocked((await import("@/lib/mailer")).sendOtpEmail).mockRejectedValueOnce(
        new Error("simulated SMTP failure")
      );

      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      job = await testPrisma.passwordResetEmailOutbox.findUniqueOrThrow({
        where: { id: job.id },
      });
      expect(job.status).toBe("DEAD");
      expect(job.encryptedOtp).toBeNull();
      expect(await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } })).toBeNull();
    });

    it("dead-letters a repeatedly crashed job after its final lease expires", async () => {
      await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.84.0.2")
      );
      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      const job = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
        where: { email: testEmail },
      });
      await testPrisma.passwordResetEmailOutbox.update({
        where: { id: job.id },
        data: {
          status: "PROCESSING",
          attempts: 7,
          leaseToken: crypto.randomUUID(),
          leaseUntil: new Date(Date.now() - 1_000),
        },
      });

      expect(await outboxWorker.processOnePasswordResetOutboxJob(testEmail)).toBe(false);
      const recovered = await testPrisma.passwordResetEmailOutbox.findUniqueOrThrow({
        where: { id: job.id },
      });
      expect(recovered.status).toBe("DEAD");
      expect(recovered.lastErrorCode).toBe("RETRY_EXHAUSTED");
      expect(recovered.encryptedOtp).toBeNull();
      expect(await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } })).toBeNull();
    });

    it("cancels an in-flight stale job when a newer request arrives before SMTP acknowledgement", async () => {
      await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.83.0.1")
      );
      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      const send = vi.mocked((await import("@/lib/mailer")).sendOtpEmail);
      send.mockImplementationOnce(async () => {
        const newer = await forgotPost(
          makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.83.0.2")
        );
        expect(newer.status).toBe(202);
      });

      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);
      const jobs = await testPrisma.passwordResetEmailOutbox.findMany({
        where: { email: testEmail },
        orderBy: { requestSequence: "asc" },
      });
      expect(jobs[0].status).toBe("CANCELLED");
      expect(jobs[0].encryptedOtp).toBeNull();
      expect(jobs[1].kind).toBe("REQUEST");
      expect(jobs[1].status).toBe("PENDING");
      expect(await testPrisma.passwordResetOTP.findUnique({ where: { email: testEmail } })).toBeNull();
    });

    it("does not let a stale SMTP worker update or delete a newer OTP issuance", async () => {
      await forgotPost(
        makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.83.0.3")
      );
      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);

      const send = vi.mocked((await import("@/lib/mailer")).sendOtpEmail);
      const newerOtp = "987654";
      const newerIssuanceId = crypto.randomUUID();
      // send.mockImplementationOnce(async () => {
      //   const newerRequest = await forgotPost(
      //     makeReq("http://localhost/api/auth/forgot-password", { email: testEmail }, "10.83.0.4")
      //   );
      //   expect(newerRequest.status).toBe(202);
      //   const newerJob = await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
      //     where: { email: testEmail, requestSequence: BigInt(2) },
      //   });
      //   const { encryptOtp } = await import("@/lib/passwordResetCrypto");
      //   const encrypted = encryptOtp(newerOtp, {
      //     outboxId: newerJob.id,
      //     email: testEmail,
      //     issuanceId: newerIssuanceId,
      //   });
      //   const otpHash = await bcrypt.hash(newerOtp, 4);

      //   await testPrisma.$transaction(async (tx) => {
      //     await tx.passwordResetOTP.upsert({
      //       where: { email: testEmail },
      //       create: {
      //         email: testEmail,
      //         otpHash,
      //         deliveryState: "PENDING",
      //         issuanceId: newerIssuanceId,
      //         attempts: 0,
      //         verified: false,
      //         expiresAt: new Date(Date.now() + 10 * 60_000),
      //       },
      //       update: {
      //         otpHash,
      //         deliveryState: "PENDING",
      //         issuanceId: newerIssuanceId,
      //         attempts: 0,
      //         verified: false,
      //         resetTokenHash: null,
      //         expiresAt: new Date(Date.now() + 10 * 60_000),
      //       },
      //     });
      //     await tx.passwordResetEmailOutbox.update({
      //       where: { id: newerJob.id },
      //       data: {
      //         kind: "OTP_DELIVERY",
      //         issuanceId: newerIssuanceId,
      //         encryptedOtp: encrypted.ciphertext,
      //         encryptionIv: encrypted.iv,
      //         encryptionAuthTag: encrypted.authTag,
      //         encryptionKeyVersion: encrypted.keyVersion,
      //       },
      //     });
      //   });
      // });

      send.mockImplementationOnce(async () => {
        const newerRequest = await forgotPost(
          makeReq(
            "http://localhost/api/auth/forgot-password",
            { email: testEmail },
            "10.83.0.4"
          )
        );

        expect(newerRequest.status).toBe(202);

        const newerJob =
          await testPrisma.passwordResetEmailOutbox.findFirstOrThrow({
            where: {
              email: testEmail,
              requestSequence: BigInt(2),
            },
          });

        const { encryptOtp } = await import("@/lib/passwordResetCrypto");

        const encrypted = encryptOtp(newerOtp, {
          outboxId: newerJob.id,
          email: testEmail,
          issuanceId: newerIssuanceId,
        });

        const otpHash = await bcrypt.hash(newerOtp, 4);

        await testPrisma.$transaction(async (tx) => {
          await tx.passwordResetOTP.upsert({
            where: { email: testEmail },
            create: {
              email: testEmail,
              otpHash,
              deliveryState: "PENDING",
              issuanceId: newerIssuanceId,
              attempts: 0,
              verified: false,
              expiresAt: new Date(Date.now() + 10 * 60_000),
            },
            update: {
              otpHash,
              deliveryState: "PENDING",
              issuanceId: newerIssuanceId,
              attempts: 0,
              verified: false,
              resetTokenHash: null,
              expiresAt: new Date(Date.now() + 10 * 60_000),
            },
          });

          await tx.passwordResetEmailOutbox.update({
            where: { id: newerJob.id },
            data: {
              kind: "OTP_DELIVERY",
              issuanceId: newerIssuanceId,
              encryptedOtp: encrypted.ciphertext,
              encryptionIv: encrypted.iv,
              encryptionAuthTag: encrypted.authTag,
              encryptionKeyVersion: encrypted.keyVersion,
            },
          });
        });
      });

      await outboxWorker.processOnePasswordResetOutboxJob(testEmail);

      const otp = await testPrisma.passwordResetOTP.findUniqueOrThrow({
        where: { email: testEmail },
      });
      const jobs = await testPrisma.passwordResetEmailOutbox.findMany({
        where: { email: testEmail },
        orderBy: { requestSequence: "asc" },
      });
      expect(otp.issuanceId).toBe(newerIssuanceId);
      expect(otp.deliveryState).toBe("PENDING");
      expect(otp.attempts).toBe(0);
      expect(await bcrypt.compare(newerOtp, otp.otpHash)).toBe(true);
      expect(jobs[0].status).toBe("CANCELLED");
      expect(jobs[1].status).toBe("PENDING");
      expect(jobs[1].issuanceId).toBe(newerIssuanceId);
      expect(jobs[1].encryptedOtp).toBeTruthy();
    });

    it("enforces MAX_ATTEMPTS=5 atomically under concurrent wrong-OTP submissions", async () => {
      const otpHash = await bcrypt.hash("654321", 4);
      await testPrisma.passwordResetOTP.create({
        data: {
          email: testEmail,
          otpHash,
          deliveryState: "DELIVERED",
          attempts: 0,
          verified: false,
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      });

      const responses = await Promise.all(
        Array.from({ length: 8 }, (_, idx) =>
          verifyPost(
            makeReq(
              "http://localhost/api/auth/verify-otp",
              { email: testEmail, otp: "111111" },
              `10.90.0.${idx + 1}`
            )
          )
        )
      );

      expect(responses.every((r) => r.status === 400)).toBe(true);

      const row = await testPrisma.passwordResetOTP.findUnique({
        where: { email: testEmail },
      });
      expect(row).not.toBeNull();
      expect(row!.attempts).toBe(5);
      expect(row!.verified).toBe(false);
    });

    it("allows strictly one concurrent verify-otp call to succeed and claim the reset token", async () => {
      const validOtp = "246810";
      const otpHash = await bcrypt.hash(validOtp, 4);
      await testPrisma.passwordResetOTP.create({
        data: {
          email: testEmail,
          otpHash,
          deliveryState: "DELIVERED",
          attempts: 0,
          verified: false,
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      });

      const responses = await Promise.all(
        Array.from({ length: 5 }, (_, idx) =>
          verifyPost(
            makeReq(
              "http://localhost/api/auth/verify-otp",
              { email: testEmail, otp: validOtp },
              `10.91.0.${idx + 1}`
            )
          )
        )
      );

      const payloads = await Promise.all(responses.map((r) => r.json()));
      const okCount = responses.filter((r) => r.status === 200).length;
      const failCount = responses.filter((r) => r.status === 400).length;

      expect(okCount).toBe(1);
      expect(failCount).toBe(4);

      const winningIdx = responses.findIndex((r) => r.status === 200);
      const token = payloads[winningIdx].resetToken as string;
      const expectedHash = crypto.createHash("sha256").update(token).digest("hex");

      const row = await testPrisma.passwordResetOTP.findUnique({
        where: { email: testEmail },
      });
      expect(row!.verified).toBe(true);
      expect(row!.resetTokenHash).toBe(expectedHash);
    });

    it("consumes reset token strictly once under concurrent reset-password requests", async () => {
      const rawToken = crypto.randomBytes(32).toString("hex");
      const tokenHash = crypto
        .createHash("sha256")
        .update(rawToken)
        .digest("hex");

      await testPrisma.passwordResetOTP.create({
        data: {
          email: testEmail,
          otpHash: await bcrypt.hash("999999", 4),
          deliveryState: "DELIVERED",
          attempts: 0,
          verified: true,
          resetTokenHash: tokenHash,
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      });

      const responses = await Promise.all(
        Array.from({ length: 5 }, (_, idx) =>
          resetPost(
            makeReq(
              "http://localhost/api/auth/reset-password",
              {
                email: testEmail,
                resetToken: rawToken,
                password: `WinnerPass#${idx + 100}`,
              },
              `10.92.0.${idx + 1}`
            )
          )
        )
      );

      expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
      expect(responses.filter((r) => r.status === 400)).toHaveLength(4);

      const remaining = await testPrisma.passwordResetOTP.findUnique({
        where: { email: testEmail },
      });
      expect(remaining).toBeNull();
    });

    it("grants distributed lock to strictly one concurrent acquirer in PostgreSQL", async () => {
      const key = `${lockPrefix}:concurrent-acquire`;
      const tokens = await Promise.all(
        Array.from({ length: 5 }, () =>
          lockMod.acquireDistributedLock(key, 5_000, 40, 20)
        )
      );

      const winners = tokens.filter((t): t is string => t !== null);
      expect(winners).toHaveLength(1);

      expect(await lockMod.releaseDistributedLock(key, winners[0])).toBe(true);
    });

    it("renews active PostgreSQL lease and rejects expired renewal", async () => {
      const key = `${lockPrefix}:lease-expiry`;
      const token = await lockMod.acquireDistributedLock(key, 2_000, 100);
      expect(token).toBeTruthy();

      const beforeRow = await testPrisma.systemLock.findUnique({ where: { key } });
      expect(await lockMod.renewDistributedLock(key, token!, 10_000)).toBe(true);
      const afterRow = await testPrisma.systemLock.findUnique({ where: { key } });
      expect(afterRow!.lockedUntil.getTime()).toBeGreaterThan(
        beforeRow!.lockedUntil.getTime()
      );

      // Force expiration in PostgreSQL and verify renewal fails safely
      await testPrisma.systemLock.update({
        where: { key },
        data: { lockedUntil: new Date(Date.now() - 1_000) },
      });
      expect(await lockMod.renewDistributedLock(key, token!, 10_000)).toBe(false);

      // New caller can now acquire cleanly after expiry
      const token2 = await lockMod.acquireDistributedLock(key, 5_000, 100);
      expect(token2).toBeTruthy();
      expect(token2).not.toBe(token);
      expect(await lockMod.releaseDistributedLock(key, token2!)).toBe(true);
    });

    it("prevents expired owner from releasing or renewing a newer owner's lock", async () => {
      const key = `${lockPrefix}:ownership`;
      const ownerA = await lockMod.acquireDistributedLock(key, 2_000, 100);
      expect(ownerA).toBeTruthy();

      // Simulate Owner A timing out and Owner B taking over
      await testPrisma.systemLock.update({
        where: { key },
        data: { lockedUntil: new Date(Date.now() - 1_000) },
      });
      const ownerB = await lockMod.acquireDistributedLock(key, 10_000, 100);
      expect(ownerB).toBeTruthy();
      expect(ownerB).not.toBe(ownerA);

      const ownerBRowBefore = await testPrisma.systemLock.findUnique({
        where: { key },
      });

      expect(await lockMod.renewDistributedLock(key, ownerA!, 10_000)).toBe(false);
      expect(await lockMod.releaseDistributedLock(key, ownerA!)).toBe(false);

      const ownerBRowAfter = await testPrisma.systemLock.findUnique({
        where: { key },
      });
      expect(ownerBRowAfter!.lockedBy).toBe(ownerB);
      expect(ownerBRowAfter!.lockedUntil.getTime()).toBe(
        ownerBRowBefore!.lockedUntil.getTime()
      );

      expect(await lockMod.releaseDistributedLock(key, ownerB!)).toBe(true);
    });
  }
);
