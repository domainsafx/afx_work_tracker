import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  recordLoginActivity: vi.fn(async () => {}),
  capturedSignIn: null as
    | ((params: { user?: { id?: string } }) => Promise<void>)
    | null,
}));

vi.mock("next-auth", () => ({
  default: (config: {
    events?: { signIn?: (params: { user?: { id?: string } }) => Promise<void> };
  }) => {
    mocks.capturedSignIn = config.events?.signIn ?? null;
    return {
      handlers: {},
      auth: vi.fn(),
      signIn: vi.fn(),
      signOut: vi.fn(),
    };
  },
}));

vi.mock("next-auth/providers/credentials", () => ({
  default: (cfg: unknown) => cfg,
}));

vi.mock("next/headers", () => ({
  headers: mocks.headers,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {},
}));

vi.mock("@/auth.config", () => ({
  authConfig: {},
}));

vi.mock("@/services/loginActivityService", () => ({
  recordLoginActivity: mocks.recordLoginActivity,
}));

await import("@/lib/auth");

describe("ARCH-P1-01: NextAuth signIn trusted IP resolution", () => {
  const managedEnvKeys = [
    "TRUST_CLOUDFLARE",
    "CF_PAGES",
    "TRUST_PROXY",
    "VERCEL",
  ];
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of managedEnvKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of managedEnvKeys) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  it("ignores spoofed proxy/Cloudflare headers when trust flags are disabled", async () => {
    mocks.headers.mockResolvedValue(
      new Headers({
        "cf-connecting-ip": "203.0.113.10",
        "x-real-ip": "203.0.113.20",
        "x-forwarded-for": "203.0.113.30",
        "user-agent": "Mozilla/5.0",
      })
    );

    await mocks.capturedSignIn?.({ user: { id: "user-1" } });

    expect(mocks.recordLoginActivity).toHaveBeenCalledWith({
      userId: "user-1",
      ipAddress: "Unknown",
      userAgent: "Mozilla/5.0",
    });
  });

  it("accepts valid IPv4/IPv6 cf-connecting-ip only when TRUST_CLOUDFLARE=true", async () => {
    process.env.TRUST_CLOUDFLARE = "true";
    mocks.headers.mockResolvedValue(
      new Headers({
        "cf-connecting-ip": "198.51.100.42",
        "x-forwarded-for": "203.0.113.99",
        "user-agent": "TestAgent",
      })
    );

    await mocks.capturedSignIn?.({ user: { id: "user-2" } });

    expect(mocks.recordLoginActivity).toHaveBeenCalledWith({
      userId: "user-2",
      ipAddress: "198.51.100.42",
      userAgent: "TestAgent",
    });

    mocks.recordLoginActivity.mockClear();
    mocks.headers.mockResolvedValue(
      new Headers({
        "cf-connecting-ip": "2001:db8::1",
      })
    );

    await mocks.capturedSignIn?.({ user: { id: "user-2" } });

    expect(mocks.recordLoginActivity).toHaveBeenCalledWith({
      userId: "user-2",
      ipAddress: "2001:db8::1",
      userAgent: "Unknown",
    });
  });

  it("rejects malformed IP values and falls back to Unknown", async () => {
    process.env.TRUST_CLOUDFLARE = "true";
    process.env.TRUST_PROXY = "true";
    mocks.headers.mockResolvedValue(
      new Headers({
        "cf-connecting-ip": "not-an-ip; DROP TABLE",
        "x-real-ip": "999.999.999.999",
        "x-forwarded-for": "bad-header-value",
      })
    );

    await mocks.capturedSignIn?.({ user: { id: "user-3" } });

    expect(mocks.recordLoginActivity).toHaveBeenCalledWith({
      userId: "user-3",
      ipAddress: "Unknown",
      userAgent: "Unknown",
    });
  });

  it("prefers x-real-ip over x-forwarded-for when TRUST_PROXY=true", async () => {
    process.env.TRUST_PROXY = "true";
    mocks.headers.mockResolvedValue(
      new Headers({
        "cf-connecting-ip": "1.1.1.1",
        "x-real-ip": "203.0.113.77",
        "x-forwarded-for": "198.51.100.5, 203.0.113.77",
      })
    );

    await mocks.capturedSignIn?.({ user: { id: "user-4" } });

    expect(mocks.recordLoginActivity).toHaveBeenCalledWith({
      userId: "user-4",
      ipAddress: "203.0.113.77",
      userAgent: "Unknown",
    });
  });

  it("falls back to Unknown when headers() is unavailable", async () => {
    mocks.headers.mockRejectedValue(new Error("Headers unavailable"));

    await mocks.capturedSignIn?.({ user: { id: "user-5" } });

    expect(mocks.recordLoginActivity).toHaveBeenCalledWith({
      userId: "user-5",
      ipAddress: "Unknown",
      userAgent: "Unknown",
    });
  });

  it("trusts valid cf-connecting-ip when CF_PAGES is set", async () => {
    process.env.CF_PAGES = "1";
    mocks.headers.mockResolvedValue(
      new Headers({
        "cf-connecting-ip": "198.51.100.88",
        "x-forwarded-for": "203.0.113.10",
      })
    );

    await mocks.capturedSignIn?.({ user: { id: "user-6" } });

    expect(mocks.recordLoginActivity).toHaveBeenCalledWith({
      userId: "user-6",
      ipAddress: "198.51.100.88",
      userAgent: "Unknown",
    });
  });

  it("trusts valid x-vercel-forwarded-for and rejects invalid Vercel IP when VERCEL is set", async () => {
    process.env.VERCEL = "1";
    mocks.headers.mockResolvedValue(
      new Headers({
        "x-vercel-forwarded-for": "203.0.113.15, 198.51.100.2",
        "x-forwarded-for": "198.51.100.99",
      })
    );

    await mocks.capturedSignIn?.({ user: { id: "user-7" } });

    expect(mocks.recordLoginActivity).toHaveBeenCalledWith({
      userId: "user-7",
      ipAddress: "203.0.113.15",
      userAgent: "Unknown",
    });

    mocks.recordLoginActivity.mockClear();
    mocks.headers.mockResolvedValue(
      new Headers({
        "x-vercel-forwarded-for": "not-a-valid-ip, 198.51.100.2",
      })
    );

    await mocks.capturedSignIn?.({ user: { id: "user-7" } });

    expect(mocks.recordLoginActivity).toHaveBeenCalledWith({
      userId: "user-7",
      ipAddress: "Unknown",
      userAgent: "Unknown",
    });
  });
});
