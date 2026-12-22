import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  checkRateLimit,
  rateLimitAsync,
  getClientKey,
  _resetRateLimitBuckets,
} from "@/lib/rateLimit";

describe("Shared Rate Limiter & Trusted Client IP Hardening", () => {
  const envSnapshot: Record<string, string | undefined> = {};
  const managedKeys = [
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN",
    "REQUIRE_SHARED_RATE_LIMIT",
    "TRUST_CLOUDFLARE",
    "CF_PAGES",
    "TRUST_PROXY",
    "VERCEL",
  ];

  beforeEach(() => {
    _resetRateLimitBuckets();
    for (const k of managedKeys) {
      envSnapshot[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const k of managedKeys) {
      if (envSnapshot[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = envSnapshot[k];
      }
    }
  });

  describe("Upstash Redis Atomic Fixed-Window Store", () => {
    it("uses single atomic EVAL command and enforces concurrent limits across callers", async () => {
      process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io/";
      process.env.UPSTASH_REDIS_REST_TOKEN = "secret-token";

      let sharedCounter = 0;
      const seenCmds: string[][] = [];

      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          expect(String(input)).toBe("https://example.upstash.io/");
          expect(init?.method).toBe("POST");
          const parsedBody = JSON.parse(String(init?.body)) as string[];
          seenCmds.push(parsedBody);
          sharedCounter += 1;
          return new Response(JSON.stringify({ result: sharedCounter }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        })
      );

      // Simulate 5 concurrent requests with limit 3
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          checkRateLimit("otp:ip:1.2.3.4", 3, 60_000)
        )
      );

      expect(results.filter((r) => r.allowed)).toHaveLength(3);
      expect(
        results.filter((r) => !r.allowed && r.reason === "LIMIT_EXCEEDED")
      ).toHaveLength(2);
      expect(seenCmds).toHaveLength(5);
      expect(seenCmds[0][0]).toBe("EVAL");
      expect(seenCmds[0][1]).toContain('redis.call("INCR", KEYS[1])');
      expect(seenCmds[0][1]).toContain('redis.call("PEXPIRE", KEYS[1]');
      expect(seenCmds[0][2]).toBe("1");
      expect(seenCmds[0][3]).toBe("ratelimit:otp:ip:1.2.3.4");
      expect(seenCmds[0][4]).toBe("60000");
    });

    it("fails closed with STORE_UNAVAILABLE without falling back to memory on HTTP 500 or network error", async () => {
      process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
      process.env.UPSTASH_REDIS_REST_TOKEN = "secret-token";

      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("Internal Error", { status: 500 }))
      );

      const res1 = await checkRateLimit("test-http-fail", 5, 60_000);
      expect(res1).toEqual({ allowed: false, reason: "STORE_UNAVAILABLE" });
      expect(await rateLimitAsync("test-http-fail", 5, 60_000)).toBe(false);

      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("ECONNREFUSED");
        })
      );

      const res2 = await checkRateLimit("test-net-fail", 5, 60_000);
      expect(res2).toEqual({ allowed: false, reason: "STORE_UNAVAILABLE" });

      // Invalid Upstash credentials (HTTP 401)
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("Unauthorized", { status: 401 }))
      );
      expect(await checkRateLimit("test-401", 5, 60_000)).toEqual({
        allowed: false,
        reason: "STORE_UNAVAILABLE",
      });

      // Request timeout (AbortError / TimeoutError)
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new DOMException("The operation timed out.", "TimeoutError");
        })
      );
      expect(await checkRateLimit("test-timeout", 5, 60_000)).toEqual({
        allowed: false,
        reason: "STORE_UNAVAILABLE",
      });

      // Non-JSON 200 response
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("<html>bad gateway</html>", { status: 200 }))
      );
      expect(await checkRateLimit("test-invalid-json", 5, 60_000)).toEqual({
        allowed: false,
        reason: "STORE_UNAVAILABLE",
      });
    });

    it("fails closed on malformed Upstash response or Redis error payload", async () => {
      process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
      process.env.UPSTASH_REDIS_REST_TOKEN = "secret-token";

      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(JSON.stringify({ error: "ERR eval failed" }), {
              status: 200,
            })
        )
      );
      expect(await checkRateLimit("test-redis-err", 5, 60_000)).toEqual({
        allowed: false,
        reason: "STORE_UNAVAILABLE",
      });

      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(JSON.stringify({ result: "not-a-number" }), {
              status: 200,
            })
        )
      );
      expect(await checkRateLimit("test-bad-type", 5, 60_000)).toEqual({
        allowed: false,
        reason: "STORE_UNAVAILABLE",
      });
    });

    it("fails closed on partial Upstash configuration or when REQUIRE_SHARED_RATE_LIMIT=true", async () => {
      process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
      expect(await checkRateLimit("partial-config", 5, 60_000)).toEqual({
        allowed: false,
        reason: "STORE_UNAVAILABLE",
      });

      delete process.env.UPSTASH_REDIS_REST_URL;
      process.env.REQUIRE_SHARED_RATE_LIMIT = "true";
      expect(await checkRateLimit("require-shared", 5, 60_000)).toEqual({
        allowed: false,
        reason: "STORE_UNAVAILABLE",
      });
    });
  });

  describe("getClientKey Trusted Proxy & Cloudflare Spoof Protection", () => {
    it("ignores cf-connecting-ip, x-real-ip, and x-forwarded-for from untrusted direct connections", () => {
      const req = new Request("http://localhost/api/auth/forgot-password", {
        headers: {
          "cf-connecting-ip": "203.0.113.10",
          "x-real-ip": "203.0.113.20",
          "x-forwarded-for": "203.0.113.30",
          "x-vercel-forwarded-for": "203.0.113.40",
        },
      });

      expect(getClientKey(req)).toBe("127.0.0.1");
    });

    it("trusts valid cf-connecting-ip only when TRUST_CLOUDFLARE=true", () => {
      process.env.TRUST_CLOUDFLARE = "true";

      const validV4 = new Request("http://localhost/api/auth/forgot-password", {
        headers: {
          "cf-connecting-ip": "198.51.100.42",
          "x-forwarded-for": "203.0.113.99",
        },
      });
      expect(getClientKey(validV4)).toBe("198.51.100.42");

      const invalidCf = new Request("http://localhost/api/auth/forgot-password", {
        headers: {
          "cf-connecting-ip": "not-an-ip; DROP TABLE",
        },
      });
      expect(getClientKey(invalidCf)).toBe("127.0.0.1");
    });

    it("prefers x-real-ip over spoofable x-forwarded-for when TRUST_PROXY=true", () => {
      process.env.TRUST_PROXY = "true";

      const req = new Request("http://localhost/api/auth/forgot-password", {
        headers: {
          "x-real-ip": "203.0.113.77",
          "x-forwarded-for": "1.1.1.1, 203.0.113.77",
          "cf-connecting-ip": "9.9.9.9",
        },
      });

      expect(getClientKey(req)).toBe("203.0.113.77");
    });
  });
});
