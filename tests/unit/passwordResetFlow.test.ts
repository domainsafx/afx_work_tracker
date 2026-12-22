import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server";
import { _resetRateLimitBuckets } from "@/lib/rateLimit";

interface UserRow {
  id: string;
  email: string;
  passwordHash: string;
  isActive: boolean;
}

interface OtpRow {
  id: string;
  email: string;
  otpHash: string;
  deliveryState: "PENDING" | "DELIVERED";
  issuanceId: string | null;
  attempts: number;
  verified: boolean;
  resetTokenHash: string | null;
  expiresAt: Date;
  createdAt: Date;
}

class MockDistributedLockLostError extends Error {
  readonly lockKey: string;
  constructor(lockKey: string) {
    super(`Lost distributed lock lease for "${lockKey}" during execution.`);
    this.name = "DistributedLockLostError";
    this.lockKey = lockKey;
  }
}

const state = vi.hoisted(() => ({
  users: new Map<string, UserRow>(),
  otpsByEmail: new Map<string, OtpRow>(),
  lockChains: new Map<string, Promise<unknown>>(),
  failNextUserUpdate: false,
  rejectDistributedLock: false,
  rejectLockLost: false,
  loseLockBeforeCallback: false,
  loseLockDuringOtpWrite: false,
  failLockRenewalBeforeSmtp: false,
  activeAbortController: null as AbortController | null,
  enqueuePasswordResetRequest: vi.fn(async (_email: string) => {}),
}));

function cloneOtp(row: OtpRow): OtpRow {
  return {
    ...row,
    expiresAt: new Date(row.expiresAt.getTime()),
    createdAt: new Date(row.createdAt.getTime()),
  };
}

function matchesDateFilter(val: Date, filter: unknown): boolean {
  if (!filter || typeof filter !== "object") return true;
  const f = filter as { gt?: Date; lt?: Date; gte?: Date; lte?: Date };
  if (f.gt && !(val.getTime() > f.gt.getTime())) return false;
  if (f.gte && !(val.getTime() >= f.gte.getTime())) return false;
  if (f.lt && !(val.getTime() < f.lt.getTime())) return false;
  if (f.lte && !(val.getTime() <= f.lte.getTime())) return false;
  return true;
}

function matchesOtpWhere(row: OtpRow, where: Record<string, unknown>): boolean {
  if (where.id !== undefined && row.id !== where.id) return false;
  if (where.email !== undefined && row.email !== where.email) return false;
  if (where.otpHash !== undefined && row.otpHash !== where.otpHash) return false;
  if (where.deliveryState !== undefined && row.deliveryState !== where.deliveryState) return false;
  if (where.verified !== undefined && row.verified !== where.verified) return false;
  if (where.resetTokenHash !== undefined && row.resetTokenHash !== where.resetTokenHash) return false;
  if (where.attempts !== undefined) {
    if (typeof where.attempts === "number" && row.attempts !== where.attempts) return false;
    if (typeof where.attempts === "object" && where.attempts !== null) {
      const lt = (where.attempts as { lt?: number }).lt;
      if (lt !== undefined && !(row.attempts < lt)) return false;
    }
  }
  if (where.expiresAt !== undefined && !matchesDateFilter(row.expiresAt, where.expiresAt)) {
    return false;
  }
  return true;
}

function createPrismaDelegateSet(
  usersMap: Map<string, UserRow>,
  otpsMap: Map<string, OtpRow>
) {
  return {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
        if (where.email) {
          const found = usersMap.get(where.email);
          return found ? { ...found } : null;
        }
        if (where.id) {
          for (const u of usersMap.values()) {
            if (u.id === where.id) return { ...u };
          }
        }
        return null;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { passwordHash?: string } }) => {
        if (state.failNextUserUpdate) {
          state.failNextUserUpdate = false;
          throw new Error("Simulated user update failure");
        }
        for (const [email, u] of usersMap.entries()) {
          if (u.id === where.id) {
            const updated = { ...u, ...data };
            usersMap.set(email, updated);
            return { ...updated };
          }
        }
        throw new Error("Record to update not found");
      }),
    },
    passwordResetOTP: {
      findUnique: vi.fn(async ({ where }: { where: { email: string } }) => {
        const row = otpsMap.get(where.email);
        return row ? cloneOtp(row) : null;
      }),
      upsert: vi.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { email: string };
          create: Omit<OtpRow, "id" | "createdAt"> & { createdAt?: Date };
          update: Partial<OtpRow>;
        }) => {
          const existing = otpsMap.get(where.email);
          if (existing) {
            const updated: OtpRow = {
              ...existing,
              ...update,
              createdAt: update.createdAt ?? existing.createdAt,
            };
            otpsMap.set(where.email, updated);
          if (state.loseLockDuringOtpWrite && state.activeAbortController) {
            state.loseLockDuringOtpWrite = false;
            const emailHash = crypto.createHash("sha256").update(where.email).digest("hex");
            state.activeAbortController.abort(
              new MockDistributedLockLostError(`forgot-password:${emailHash}`)
            );
          }
            return cloneOtp(updated);
          }
          const created: OtpRow = {
            id: crypto.randomUUID(),
            createdAt: create.createdAt ?? new Date(),
            ...create,
          };
          otpsMap.set(where.email, created);
          if (state.loseLockDuringOtpWrite && state.activeAbortController) {
            state.loseLockDuringOtpWrite = false;
            const emailHash = crypto.createHash("sha256").update(where.email).digest("hex");
            state.activeAbortController.abort(
              new MockDistributedLockLostError(`forgot-password:${emailHash}`)
            );
          }
          return cloneOtp(created);
        }
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: {
            deliveryState?: "PENDING" | "DELIVERED";
            attempts?: number | { increment: number };
            verified?: boolean;
            resetTokenHash?: string | null;
            expiresAt?: Date;
          };
        }) => {
          let count = 0;
          for (const [email, row] of otpsMap.entries()) {
            if (!matchesOtpWhere(row, where)) continue;
            const nextAttempts =
              typeof data.attempts === "object" && data.attempts !== null
                ? row.attempts + data.attempts.increment
                : data.attempts ?? row.attempts;
            otpsMap.set(email, {
              ...row,
              deliveryState: data.deliveryState ?? row.deliveryState,
              attempts: nextAttempts,
              verified: data.verified ?? row.verified,
              resetTokenHash:
                data.resetTokenHash !== undefined
                  ? data.resetTokenHash
                  : row.resetTokenHash,
              expiresAt: data.expiresAt ?? row.expiresAt,
            });
            count++;
          }
          return { count };
        }
      ),
      deleteMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const [email, row] of otpsMap.entries()) {
          if (matchesOtpWhere(row, where)) {
            otpsMap.delete(email);
            count++;
          }
        }
        return { count };
      }),
    },
  };
}

let txMutex: Promise<void> = Promise.resolve();

const mockPrisma = {
  ...createPrismaDelegateSet(state.users, state.otpsByEmail),
  $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    const prev = txMutex;
    let release!: () => void;
    txMutex = new Promise<void>((r) => {
      release = r;
    });
    await prev;

    // Copy-on-write snapshot so rolled-back failed transactions leave state untouched
    const stagedUsers = new Map(
      Array.from(state.users.entries()).map(([k, v]) => [k, { ...v }])
    );
    const stagedOtps = new Map(
      Array.from(state.otpsByEmail.entries()).map(([k, v]) => [k, cloneOtp(v)])
    );
    const txClient = {
      ...createPrismaDelegateSet(stagedUsers, stagedOtps),
      $executeRaw: vi.fn(async () => (state.rejectLockLost ? 0 : 1)),
    };

    try {
      const result = await fn(txClient);
      state.users.clear();
      for (const [key, value] of stagedUsers) state.users.set(key, value);
      state.otpsByEmail.clear();
      for (const [key, value] of stagedOtps) state.otpsByEmail.set(key, value);
      return result;
    } finally {
      release();
    }
  }),
};

const mockSendOtpEmail = vi.fn(
  async (_to: string, _otp: string, _options?: { signal?: AbortSignal }) => {}
);

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
  getPrismaClient: () => mockPrisma,
}));

vi.mock("@/lib/mailer", () => ({
  sendOtpEmail: mockSendOtpEmail,
}));

vi.mock("@/lib/passwordResetOutbox", () => ({
  enqueuePasswordResetRequest: state.enqueuePasswordResetRequest,
}));

vi.mock("@/lib/distributedLock", () => ({
  DistributedLockLostError: MockDistributedLockLostError,
  renewDistributedLock: vi.fn(async () => {
    if (state.failLockRenewalBeforeSmtp) {
      state.failLockRenewalBeforeSmtp = false;
      return false;
    }
    return true;
  }),
  withDistributedLock: vi.fn(
    async (
      key: string,
      fn: (ctx: { key: string; token: string; signal: AbortSignal }) => Promise<unknown>
    ) => {
      if (state.rejectDistributedLock) {
        throw new Error(`Could not acquire distributed lock for "${key}"`);
      }
      const prev = state.lockChains.get(key) ?? Promise.resolve();
      const run = prev.then(async () => {
        const controller = new AbortController();
        state.activeAbortController = controller;
        try {
          if (state.loseLockBeforeCallback) {
            state.loseLockBeforeCallback = false;
            controller.abort(new MockDistributedLockLostError(key));
          }
          return await fn({
            key,
            token: "mock-lock-token",
            signal: controller.signal,
          });
        } finally {
          state.activeAbortController = null;
        }
      });
      state.lockChains.set(
        key,
        run.catch(() => undefined)
      );
      return run;
    }
  ),
}));

const { POST: forgotPost } = await import("@/app/api/auth/forgot-password/route");
const { POST: verifyPost } = await import("@/app/api/auth/verify-otp/route");
const { POST: resetPost } = await import("@/app/api/auth/reset-password/route");

function makeRequest(url: string, body: unknown, ip = "10.10.1.1"): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": ip,
    },
    body: JSON.stringify(body),
  });
}

describe("Password Reset Security Flow", () => {
  const activeEmail = "employee@avanflix.com";
  const inactiveEmail = "disabled@avanflix.com";
  let originalActiveHash = "";

  beforeEach(async () => {
    _resetRateLimitBuckets();
    process.env.TRUST_CLOUDFLARE = "true";
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.REQUIRE_SHARED_RATE_LIMIT;
    state.users.clear();
    state.otpsByEmail.clear();
    state.lockChains.clear();
    state.failNextUserUpdate = false;
    state.rejectDistributedLock = false;
    state.rejectLockLost = false;
    state.loseLockBeforeCallback = false;
    state.loseLockDuringOtpWrite = false;
    state.failLockRenewalBeforeSmtp = false;
    vi.clearAllMocks();

    originalActiveHash = await bcrypt.hash("OldPassword#123", 4);
    state.users.set(activeEmail, {
      id: "11111111-1111-4111-8111-111111111111",
      email: activeEmail,
      passwordHash: originalActiveHash,
      isActive: true,
    });
    state.users.set(inactiveEmail, {
      id: "22222222-2222-4222-8222-222222222222",
      email: inactiveEmail,
      passwordHash: await bcrypt.hash("Disabled#123", 4),
      isActive: false,
    });
  });

  afterEach(() => {
    delete process.env.TRUST_CLOUDFLARE;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.REQUIRE_SHARED_RATE_LIMIT;
    vi.unstubAllGlobals();
  });

  describe("POST /api/auth/forgot-password", () => {
    it("queues a generic reset request without waiting for account lookup or SMTP", async () => {
      const res = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", {
          email: "  Employee@AVANFlix.com ",
        })
      );
      const data = await res.json();

      expect(res.status).toBe(202);
      expect(data.message).toContain("If an account exists");
      expect(state.enqueuePasswordResetRequest).toHaveBeenCalledWith(activeEmail);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
      expect(state.otpsByEmail.size).toBe(0);
    });

    it("returns generic 200 without creating OTP or sending email for unknown email", async () => {
      const res = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", {
          email: "nobody@avanflix.com",
        })
      );
      const data = await res.json();

      expect(res.status).toBe(202);
      expect(data.message).toContain("If an account exists");
      expect(state.otpsByEmail.size).toBe(0);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
      expect(state.enqueuePasswordResetRequest).toHaveBeenCalledWith("nobody@avanflix.com");
    });

    it("returns generic 200 without creating OTP or sending email for inactive account", async () => {
      const res = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", {
          email: inactiveEmail,
        })
      );
      const data = await res.json();

      expect(res.status).toBe(202);
      expect(data.message).toContain("If an account exists");
      expect(state.otpsByEmail.size).toBe(0);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
      expect(state.enqueuePasswordResetRequest).toHaveBeenCalledWith(inactiveEmail);
    });

    it("rejects invalid email formats with 400", async () => {
      const res = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", {
          email: "not-an-email",
        })
      );
      expect(res.status).toBe(400);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
    });

    it("accepts repeated requests without mutating OTP credentials in the request path", async () => {
      await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", { email: activeEmail }, "10.0.0.1")
      );
      await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", { email: activeEmail }, "10.0.0.2")
      );
      expect(state.enqueuePasswordResetRequest).toHaveBeenCalledTimes(2);
      expect(state.otpsByEmail.size).toBe(0);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
    });

    it("accepts concurrent requests without creating OTPs or sending SMTP synchronously", async () => {
      const [r1, r2] = await Promise.all([
        forgotPost(
          makeRequest("http://localhost/api/auth/forgot-password", { email: activeEmail }, "10.0.1.1")
        ),
        forgotPost(
          makeRequest("http://localhost/api/auth/forgot-password", { email: activeEmail }, "10.0.1.2")
        ),
      ]);

      expect(r1.status).toBe(202);
      expect(r2.status).toBe(202);
      expect(state.enqueuePasswordResetRequest).toHaveBeenCalledTimes(2);
      expect(state.otpsByEmail.size).toBe(0);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
    });

    it("returns a uniform service response if durable request persistence fails", async () => {
      state.enqueuePasswordResetRequest.mockRejectedValueOnce(new Error("database unavailable"));

      const res = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", { email: activeEmail })
      );
      const data = await res.json();

      expect(res.status).toBe(503);
      expect(data.error).toContain("temporarily unavailable");
      expect(state.otpsByEmail.size).toBe(0);
    });

    it("enforces IP-based and email-based rate limiting", async () => {
      // Email rate limit: 3 allowed in 5m window (using distinct IPs)
      for (let i = 1; i <= 3; i++) {
        const okRes = await forgotPost(
          makeRequest("http://localhost/api/auth/forgot-password", { email: activeEmail }, `10.1.0.${i}`)
        );
        expect(okRes.status).toBe(202);
      }
      const emailLimited = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", { email: activeEmail }, "10.1.0.99")
      );
      expect(emailLimited.status).toBe(429);

      // IP rate limit: 5 allowed in 60s window
      _resetRateLimitBuckets();
      for (let i = 1; i <= 5; i++) {
        const res = await forgotPost(
          makeRequest("http://localhost/api/auth/forgot-password", { email: `u${i}@avanflix.com` }, "192.168.1.50")
        );
        expect(res.status).toBe(202);
      }
      const ipLimited = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", { email: "u6@avanflix.com" }, "192.168.1.50")
      );
      expect(ipLimited.status).toBe(429);
    });
  });

  describe("POST /api/auth/verify-otp", () => {
    const validOtp = "654321";

    async function seedActiveOtp(overrides: Partial<OtpRow> = {}) {
      const otpHash = await bcrypt.hash(validOtp, 4);
      state.otpsByEmail.set(activeEmail, {
        id: "otp-row-1",
        email: activeEmail,
        otpHash,
        deliveryState: "DELIVERED",
        issuanceId: null,
        attempts: 0,
        verified: false,
        resetTokenHash: null,
        expiresAt: new Date(Date.now() + 10 * 60_000),
        createdAt: new Date(),
        ...overrides,
      });
    }

    it("verifies correct OTP, stores SHA-256 resetTokenHash only, and returns resetToken without hashes", async () => {
      await seedActiveOtp();
      const res = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: "EMPLOYEE@avanflix.com",
          otp: validOtp,
        })
      );
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(typeof data.resetToken).toBe("string");
      expect(data.resetToken.length).toBe(64);
      expect(data.otpHash).toBeUndefined();
      expect(data.resetTokenHash).toBeUndefined();

      const updated = state.otpsByEmail.get(activeEmail)!;
      expect(updated.verified).toBe(true);
      const expectedSha = crypto.createHash("sha256").update(data.resetToken).digest("hex");
      expect(updated.resetTokenHash).toBe(expectedSha);
      expect(updated.resetTokenHash).not.toBe(data.resetToken);
    });

    it("uses the common failure response for a pending delivery without consuming an attempt", async () => {
      await seedActiveOtp({ deliveryState: "PENDING" });
      const res = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: activeEmail,
          otp: validOtp,
        })
      );
      const data = await res.json();

      expect(res.status).toBe(400);
      expect(data.code).toBe("OTP_NOT_VERIFIED");
      expect(data.error).toBe("If you recently requested a code, it may still be arriving; otherwise check the code or request another.");
      expect(data.retryAfterSeconds).toBeUndefined();
      expect(res.headers.get("Retry-After")).toBeNull();
      expect(state.otpsByEmail.get(activeEmail)!.attempts).toBe(0);
      expect(state.otpsByEmail.get(activeEmail)!.verified).toBe(false);
    });

    it("uses the common failure response when no OTP record exists", async () => {
      const res = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: "unregistered@avanflix.com",
          otp: validOtp,
        })
      );
      const data = await res.json();

      expect(res.status).toBe(400);
      expect(data.code).toBe("OTP_NOT_VERIFIED");
      expect(res.headers.get("Retry-After")).toBeNull();
    });

    it("rejects incorrect OTP and increments attempts atomically", async () => {
      await seedActiveOtp();
      const res = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: activeEmail,
          otp: "000000",
        })
      );
      const data = await res.json();

      expect(res.status).toBe(400);
      expect(data.resetToken).toBeUndefined();
      expect(state.otpsByEmail.get(activeEmail)!.attempts).toBe(1);
      expect(state.otpsByEmail.get(activeEmail)!.verified).toBe(false);
    });

    it("uses the same failure response for an unknown address and an incorrect OTP", async () => {
      await seedActiveOtp();
      const incorrect = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: activeEmail,
          otp: "000000",
        })
      );
      const unknown = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: "unregistered@avanflix.com",
          otp: "000000",
        })
      );

      expect(incorrect.status).toBe(400);
      expect(unknown.status).toBe(400);
      expect((await unknown.json()).error).toBe((await incorrect.json()).error);
    });

    it("keeps status, body, and headers identical for pending, missing, expired, incorrect, and exhausted OTPs", async () => {
      const responses: Response[] = [];

      await seedActiveOtp({ deliveryState: "PENDING" });
      responses.push(await verifyPost(makeRequest(
        "http://localhost/api/auth/verify-otp",
        { email: activeEmail, otp: validOtp },
        "10.10.1.11"
      )));

      state.otpsByEmail.clear();
      responses.push(await verifyPost(makeRequest(
        "http://localhost/api/auth/verify-otp",
        { email: "unregistered@avanflix.com", otp: validOtp },
        "10.10.1.12"
      )));

      await seedActiveOtp({ expiresAt: new Date(Date.now() - 1_000) });
      responses.push(await verifyPost(makeRequest(
        "http://localhost/api/auth/verify-otp",
        { email: activeEmail, otp: validOtp },
        "10.10.1.13"
      )));

      await seedActiveOtp();
      responses.push(await verifyPost(makeRequest(
        "http://localhost/api/auth/verify-otp",
        { email: activeEmail, otp: "000000" },
        "10.10.1.14"
      )));

      await seedActiveOtp({ attempts: 5 });
      responses.push(await verifyPost(makeRequest(
        "http://localhost/api/auth/verify-otp",
        { email: activeEmail, otp: validOtp },
        "10.10.1.15"
      )));

      const externalResults = await Promise.all(responses.map(async (response) => ({
        status: response.status,
        body: await response.json(),
        headers: Array.from(response.headers.entries()).sort(([a], [b]) => a.localeCompare(b)),
      })));
      expect(externalResults.every((result) => result.status === 400)).toBe(true);
      expect(externalResults.every((result) => result.body.code === "OTP_NOT_VERIFIED")).toBe(true);
      for (const result of externalResults.slice(1)) {
        expect(result).toEqual(externalResults[0]);
      }
      expect(externalResults.every((result) =>
        !result.headers.some(([name]) => name.toLowerCase() === "retry-after")
      )).toBe(true);
    });

    it("enforces five incorrect attempts and blocks further attempts even with valid OTP", async () => {
      await seedActiveOtp();

      for (let i = 1; i <= 5; i++) {
        const res = await verifyPost(
          makeRequest("http://localhost/api/auth/verify-otp", {
            email: activeEmail,
            otp: "111111",
          })
        );
        expect(res.status).toBe(400);
      }

      expect(state.otpsByEmail.get(activeEmail)!.attempts).toBe(5);

      // 6th attempt using the ACTUALLY VALID OTP must still be rejected
      const afterLimit = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: activeEmail,
          otp: validOtp,
        })
      );
      const data = await afterLimit.json();
      expect(afterLimit.status).toBe(400);
      expect(data.error).toBe("If you recently requested a code, it may still be arriving; otherwise check the code or request another.");
      expect(data.resetToken).toBeUndefined();
      expect(state.otpsByEmail.get(activeEmail)!.verified).toBe(false);
    });

    it("rejects expired OTPs without issuing a reset token", async () => {
      await seedActiveOtp({ expiresAt: new Date(Date.now() - 1000) });

      const res = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: activeEmail,
          otp: validOtp,
        })
      );
      const data = await res.json();

      expect(res.status).toBe(400);
      expect(data.resetToken).toBeUndefined();
      expect(data.code).toBe("OTP_NOT_VERIFIED");
    });

    it("rejects already-verified OTP and prevents repeated verification", async () => {
      await seedActiveOtp();

      const first = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: activeEmail,
          otp: validOtp,
        })
      );
      const firstData = await first.json();
      expect(first.status).toBe(200);
      expect(firstData.resetToken).toBeTruthy();

      const second = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: activeEmail,
          otp: validOtp,
        })
      );
      const secondData = await second.json();
      expect(second.status).toBe(400);
      expect(secondData.resetToken).toBeUndefined();
    });

    it("allows only ONE concurrent valid OTP verification to succeed and receive a reset token", async () => {
      await seedActiveOtp();

      const [r1, r2, r3] = await Promise.all([
        verifyPost(
          makeRequest("http://localhost/api/auth/verify-otp", { email: activeEmail, otp: validOtp }, "10.2.0.1")
        ),
        verifyPost(
          makeRequest("http://localhost/api/auth/verify-otp", { email: activeEmail, otp: validOtp }, "10.2.0.2")
        ),
        verifyPost(
          makeRequest("http://localhost/api/auth/verify-otp", { email: activeEmail, otp: validOtp }, "10.2.0.3")
        ),
      ]);

      const bodies = await Promise.all([r1.json(), r2.json(), r3.json()]);
      const statuses = [r1.status, r2.status, r3.status];
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.filter((s) => s === 400)).toHaveLength(2);
      expect(bodies.filter((b) => typeof b.resetToken === "string")).toHaveLength(1);
    });

    it("prevents concurrent incorrect attempts from exceeding MAX_ATTEMPTS (5)", async () => {
      await seedActiveOtp({ attempts: 4 });

      const responses = await Promise.all([
        verifyPost(makeRequest("http://localhost/api/auth/verify-otp", { email: activeEmail, otp: "000001" }, "10.3.0.1")),
        verifyPost(makeRequest("http://localhost/api/auth/verify-otp", { email: activeEmail, otp: "000002" }, "10.3.0.2")),
        verifyPost(makeRequest("http://localhost/api/auth/verify-otp", { email: activeEmail, otp: "000003" }, "10.3.0.3")),
        verifyPost(makeRequest("http://localhost/api/auth/verify-otp", { email: activeEmail, otp: "000004" }, "10.3.0.4")),
        verifyPost(makeRequest("http://localhost/api/auth/verify-otp", { email: activeEmail, otp: "000005" }, "10.3.0.5")),
      ]);

      for (const r of responses) {
        expect(r.status).toBe(400);
      }
      expect(state.otpsByEmail.get(activeEmail)!.attempts).toBe(5);
    });
  });

  describe("POST /api/auth/reset-password", () => {
    const rawResetToken = "a".repeat(64);
    const tokenSha = crypto.createHash("sha256").update(rawResetToken).digest("hex");

    function seedVerifiedResetToken(overrides: Partial<OtpRow> = {}) {
      state.otpsByEmail.set(activeEmail, {
        id: "otp-row-verified",
        email: activeEmail,
        otpHash: "hashed-otp",
        deliveryState: "DELIVERED",
        issuanceId: null,
        attempts: 1,
        verified: true,
        resetTokenHash: tokenSha,
        expiresAt: new Date(Date.now() + 10 * 60_000),
        createdAt: new Date(),
        ...overrides,
      });
    }

    it("resets password with valid token, deletes OTP record, and never exposes password hashes", async () => {
      seedVerifiedResetToken();

      const res = await resetPost(
        makeRequest("http://localhost/api/auth/reset-password", {
          email: "  Employee@AVANFlix.com ",
          resetToken: rawResetToken,
          password: "NewStrongPassword#999",
        })
      );
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(data.message).toContain("Password updated");
      expect(JSON.stringify(data)).not.toContain("passwordHash");
      expect(JSON.stringify(data)).not.toContain("NewStrongPassword#999");
      expect(JSON.stringify(data)).not.toContain(rawResetToken);

      expect(state.otpsByEmail.has(activeEmail)).toBe(false);
      const updatedUser = state.users.get(activeEmail)!;
      expect(await bcrypt.compare("NewStrongPassword#999", updatedUser.passwordHash)).toBe(true);
      expect(updatedUser.passwordHash).not.toBe(originalActiveHash);
    });

    it("rejects invalid reset tokens without modifying password or consuming valid record", async () => {
      seedVerifiedResetToken();

      const res = await resetPost(
        makeRequest("http://localhost/api/auth/reset-password", {
          email: activeEmail,
          resetToken: "b".repeat(64),
          password: "NewStrongPassword#999",
        })
      );
      expect(res.status).toBe(400);
      expect(state.users.get(activeEmail)!.passwordHash).toBe(originalActiveHash);
      expect(state.otpsByEmail.has(activeEmail)).toBe(true);
    });

    it("rejects expired reset tokens", async () => {
      seedVerifiedResetToken({ expiresAt: new Date(Date.now() - 1000) });

      const res = await resetPost(
        makeRequest("http://localhost/api/auth/reset-password", {
          email: activeEmail,
          resetToken: rawResetToken,
          password: "NewStrongPassword#999",
        })
      );
      expect(res.status).toBe(400);
      expect(state.users.get(activeEmail)!.passwordHash).toBe(originalActiveHash);
    });

    it("rejects unverified OTP records even if resetTokenHash exists", async () => {
      seedVerifiedResetToken({ verified: false });

      const res = await resetPost(
        makeRequest("http://localhost/api/auth/reset-password", {
          email: activeEmail,
          resetToken: rawResetToken,
          password: "NewStrongPassword#999",
        })
      );
      expect(res.status).toBe(400);
      expect(state.users.get(activeEmail)!.passwordHash).toBe(originalActiveHash);
    });

    it("rejects reused reset token after initial successful password update", async () => {
      seedVerifiedResetToken();

      const first = await resetPost(
        makeRequest("http://localhost/api/auth/reset-password", {
          email: activeEmail,
          resetToken: rawResetToken,
          password: "FirstPassword#111",
        })
      );
      expect(first.status).toBe(200);

      const second = await resetPost(
        makeRequest("http://localhost/api/auth/reset-password", {
          email: activeEmail,
          resetToken: rawResetToken,
          password: "SecondPassword#222",
        })
      );
      expect(second.status).toBe(400);
      expect(
        await bcrypt.compare("FirstPassword#111", state.users.get(activeEmail)!.passwordHash)
      ).toBe(true);
    });

    it("rejects reset attempts for inactive accounts", async () => {
      state.otpsByEmail.set(inactiveEmail, {
        id: "otp-inactive",
        email: inactiveEmail,
        otpHash: "hashed",
        deliveryState: "DELIVERED",
        issuanceId: null,
        attempts: 1,
        verified: true,
        resetTokenHash: tokenSha,
        expiresAt: new Date(Date.now() + 10 * 60_000),
        createdAt: new Date(),
      });

      const res = await resetPost(
        makeRequest("http://localhost/api/auth/reset-password", {
          email: inactiveEmail,
          resetToken: rawResetToken,
          password: "HijackPassword#123",
        })
      );
      expect(res.status).toBe(400);
      expect(state.otpsByEmail.has(inactiveEmail)).toBe(true);
    });

    it("rolls back token consumption when password update fails inside the transaction", async () => {
      seedVerifiedResetToken();
      state.failNextUserUpdate = true;

      const res = await resetPost(
        makeRequest("http://localhost/api/auth/reset-password", {
          email: activeEmail,
          resetToken: rawResetToken,
          password: "NewStrongPassword#999",
        })
      );

      expect(res.status).toBe(500);
      // Transaction rolled back: token record remains unconsumed and password unchanged
      expect(state.otpsByEmail.has(activeEmail)).toBe(true);
      expect(state.users.get(activeEmail)!.passwordHash).toBe(originalActiveHash);
    });

    it("allows only ONE of two concurrent reset requests with the same token to succeed", async () => {
      seedVerifiedResetToken();

      const [r1, r2] = await Promise.all([
        resetPost(
          makeRequest(
            "http://localhost/api/auth/reset-password",
            { email: activeEmail, resetToken: rawResetToken, password: "WinnerPassword#1" },
            "10.4.0.1"
          )
        ),
        resetPost(
          makeRequest(
            "http://localhost/api/auth/reset-password",
            { email: activeEmail, resetToken: rawResetToken, password: "LoserPassword#2" },
            "10.4.0.2"
          )
        ),
      ]);

      const statuses = [r1.status, r2.status];
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.filter((s) => s === 400)).toHaveLength(1);
      expect(state.otpsByEmail.has(activeEmail)).toBe(false);
    });
  });

  describe("Shared Rate Limit & Async Outbox Boundary", () => {
    it("fails closed with HTTP 503 across all three password-reset routes when Upstash fails", async () => {
      process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.upstash.io";
      process.env.UPSTASH_REDIS_REST_TOKEN = "upstash-secret-token";
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("upstream error", { status: 500 }))
      );

      const forgotRes = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", {
          email: activeEmail,
        })
      );
      expect(forgotRes.status).toBe(503);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();

      const verifyRes = await verifyPost(
        makeRequest("http://localhost/api/auth/verify-otp", {
          email: activeEmail,
          otp: "123456",
        })
      );
      expect(verifyRes.status).toBe(503);

      const resetRes = await resetPost(
        makeRequest("http://localhost/api/auth/reset-password", {
          email: activeEmail,
          resetToken: "a".repeat(64),
          password: "NewPassword#123",
        })
      );
      expect(resetRes.status).toBe(503);
    });

    it("accepts the request without acquiring the worker's per-email lock", async () => {
      state.rejectDistributedLock = true;
      const res = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", {
          email: activeEmail,
        })
      );

      expect(res.status).toBe(202);
      expect(state.enqueuePasswordResetRequest).toHaveBeenCalledWith(activeEmail);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
      expect(state.otpsByEmail.has(activeEmail)).toBe(false);
    });

    it("does not perform database OTP writes in the request path", async () => {

      const res = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", {
          email: activeEmail,
        })
      );

      expect(res.status).toBe(202);
      expect(state.enqueuePasswordResetRequest).toHaveBeenCalledWith(activeEmail);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
      expect(state.otpsByEmail.has(activeEmail)).toBe(false);
    });

    it("does not perform SMTP or lease renewal in the request path", async () => {
      state.failLockRenewalBeforeSmtp = true;

      const res = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", {
          email: activeEmail,
        })
      );

      expect(res.status).toBe(202);
      expect(state.enqueuePasswordResetRequest).toHaveBeenCalledWith(activeEmail);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
      expect(state.otpsByEmail.has(activeEmail)).toBe(false);
    });

    it("does not wait for an SMTP connection before acknowledging the request", async () => {
      mockSendOtpEmail.mockImplementationOnce(
        async (_to, _otp, options) =>
          new Promise<void>((_resolve, reject) => {
            const signal = options?.signal;
            signal?.addEventListener(
              "abort",
              () => reject(signal.reason),
              { once: true }
            );
            state.activeAbortController?.abort(
              new MockDistributedLockLostError(
                `forgot-password:${crypto.createHash("sha256").update(activeEmail).digest("hex")}`
              )
            );
          })
      );

      const res = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", {
          email: activeEmail,
        })
      );

      expect(res.status).toBe(202);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
      expect(state.enqueuePasswordResetRequest).toHaveBeenCalledWith(activeEmail);
      expect(state.otpsByEmail.has(activeEmail)).toBe(false);
    });

    it("keeps ambiguous SMTP acknowledgement handling in the worker", async () => {
      mockSendOtpEmail.mockImplementationOnce(async (_to, _otp, options) => {
        state.activeAbortController?.abort(
          new MockDistributedLockLostError(
            `forgot-password:${crypto.createHash("sha256").update(activeEmail).digest("hex")}`
          )
        );
        expect(options?.signal?.aborted).toBe(true);
      });

      const res = await forgotPost(
        makeRequest("http://localhost/api/auth/forgot-password", {
          email: activeEmail,
        })
      );

      expect(res.status).toBe(202);
      expect(mockSendOtpEmail).not.toHaveBeenCalled();
      expect(state.enqueuePasswordResetRequest).toHaveBeenCalledWith(activeEmail);
      expect(state.otpsByEmail.has(activeEmail)).toBe(false);
    });
  });
});
