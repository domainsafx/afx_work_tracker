import { isIP } from "node:net";

/**
 * Rate limiter supporting:
 * 1. Atomic fixed-window Upstash Redis counters (`EVAL` Lua `INCR` + initial `PEXPIRE`)
 *    when `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are configured.
 *    If the configured shared store fails or returns malformed data, it FAILS CLOSED
 *    without silently falling back to process-local memory.
 * 2. Process-local sliding-window in-memory storage when no shared store is configured
 *    (development/testing or explicitly non-replicated single-process deployments).
 */

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimitResult {
  allowed: boolean;
  reason?: "LIMIT_EXCEEDED" | "STORE_UNAVAILABLE";
}

const MAX_BUCKETS = 10_000;
const CLEANUP_INTERVAL_MS = 60_000;
const UPSTASH_TIMEOUT_MS = 3_000;

// Atomic fixed-window counter: sets PEXPIRE only when key is created (count == 1)
// or if an existing key somehow lacks TTL (< 0), avoiding sliding extension or non-atomic races.
const REDIS_ATOMIC_FIXED_WINDOW_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], tonumber(ARGV[1]))
elseif redis.call("PTTL", KEYS[1]) < 0 then
  redis.call("PEXPIRE", KEYS[1], tonumber(ARGV[1]))
end
return current
`.trim();

// In-memory sliding window bucket store (process-local only)
const buckets = new Map<string, Bucket>();

let cleanupTimer: ReturnType<typeof setInterval> | null = null;
let loggedProductionFallbackWarning = false;

export function cleanupExpiredBuckets(): void {
  const now = Date.now();
  for (const [key, bucket] of buckets.entries()) {
    if (now > bucket.resetAt) {
      buckets.delete(key);
    }
  }
}

if (typeof setInterval !== "undefined") {
  if (!cleanupTimer) {
    cleanupTimer = setInterval(cleanupExpiredBuckets, CLEANUP_INTERVAL_MS);
    if (typeof cleanupTimer.unref === "function") {
      cleanupTimer.unref();
    }
  }
}

function ensureCapacity(): void {
  if (buckets.size < MAX_BUCKETS) return;

  cleanupExpiredBuckets();

  if (buckets.size >= MAX_BUCKETS) {
    const entries = Array.from(buckets.entries()).sort(
      (a, b) => a[1].resetAt - b[1].resetAt
    );
    const toRemove = Math.ceil(MAX_BUCKETS * 0.2);
    for (let i = 0; i < toRemove && i < entries.length; i++) {
      buckets.delete(entries[i][0]);
    }
  }
}

/**
 * Synchronous process-local in-memory rate limiter.
 * NOT shared across multiple worker processes and resets on restart.
 */
export function rateLimit(key: string, limit = 20, windowMs = 60_000): boolean {
  try {
    const now = Date.now();
    const bucket = buckets.get(key);

    if (!bucket || now > bucket.resetAt) {
      ensureCapacity();
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }

    if (bucket.count >= limit) {
      return false;
    }

    bucket.count += 1;
    return true;
  } catch {
    console.error("[RateLimit] In-memory rate limit evaluation failed.");
    return false;
  }
}

/**
 * Evaluates a rate limit using the configured shared store (Upstash Redis) when
 * configured, failing closed without falling back to memory if the shared store fails.
 */
export async function checkRateLimit(
  key: string,
  limit = 20,
  windowMs = 60_000
): Promise<RateLimitResult> {
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  // Partial configuration is treated as a broken shared store -> fail closed.
  if (Boolean(upstashUrl) !== Boolean(upstashToken)) {
    console.error(
      "[RateLimit] Shared rate-limit configuration incomplete; failing closed."
    );
    return { allowed: false, reason: "STORE_UNAVAILABLE" };
  }

  if (upstashUrl && upstashToken) {
    const normalizedBase = upstashUrl.replace(/\/+$/, "");
    const safeWindowMs = Math.max(1_000, Math.floor(windowMs));
    const redisKey = `ratelimit:${key}`;

    try {
      const res = await fetch(`${normalizedBase}/`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${upstashToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify([
          "EVAL",
          REDIS_ATOMIC_FIXED_WINDOW_LUA,
          "1",
          redisKey,
          String(safeWindowMs),
        ]),
        signal: AbortSignal.timeout(UPSTASH_TIMEOUT_MS),
      });

      if (!res.ok) {
        console.error(
          `[RateLimit] Shared Upstash store returned HTTP ${res.status}; failing closed without memory fallback.`
        );
        return { allowed: false, reason: "STORE_UNAVAILABLE" };
      }

      const data = (await res.json()) as { result?: unknown; error?: unknown };
      if (data?.error || typeof data?.result !== "number" || !Number.isFinite(data.result)) {
        console.error(
          "[RateLimit] Shared Upstash store returned invalid payload; failing closed without memory fallback."
        );
        return { allowed: false, reason: "STORE_UNAVAILABLE" };
      }

      if (data.result > limit) {
        return { allowed: false, reason: "LIMIT_EXCEEDED" };
      }
      return { allowed: true };
    } catch {
      console.error(
        "[RateLimit] Shared Upstash store request failed; failing closed without memory fallback."
      );
      return { allowed: false, reason: "STORE_UNAVAILABLE" };
    }
  }

  // Explicitly configured to require a shared store in production.
  if (process.env.REQUIRE_SHARED_RATE_LIMIT === "true") {
    console.error(
      "[RateLimit] Shared rate limit required but UPSTASH_REDIS_REST_* is not configured; failing closed."
    );
    return { allowed: false, reason: "STORE_UNAVAILABLE" };
  }

  if (process.env.NODE_ENV === "production" && !loggedProductionFallbackWarning) {
    loggedProductionFallbackWarning = true;
    console.warn(
      "[RateLimit] UPSTASH_REDIS_REST_URL/TOKEN not configured; using process-local memory rate limiting (not shared across multiple workers)."
    );
  }

  const allowed = rateLimit(key, limit, windowMs);
  return allowed ? { allowed: true } : { allowed: false, reason: "LIMIT_EXCEEDED" };
}

/**
 * Boolean convenience wrapper around `checkRateLimit`.
 * Never falls back to memory when an external shared store fails.
 */
export async function rateLimitAsync(
  key: string,
  limit = 20,
  windowMs = 60_000
): Promise<boolean> {
  const result = await checkRateLimit(key, limit, windowMs);
  return result.allowed;
}

function normalizeValidIp(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const candidate = raw.trim();
  if (!candidate || candidate.length > 64) return null;
  return isIP(candidate) !== 0 ? candidate : null;
}

/**
 * Resolves a trusted, `isIP()`-validated client IP from request headers,
 * or `null` if no trusted proxy/CDN header contains a valid IP.
 *
 * Security model:
 * - `cf-connecting-ip` is trusted ONLY when `TRUST_CLOUDFLARE="true"` or `CF_PAGES` is set
 *   (requires origin ports 80/443 firewalled exclusively to Cloudflare edge CIDRs or Authenticated Origin Pulls).
 * - `x-vercel-forwarded-for` is trusted ONLY when running on Vercel (`VERCEL` is set).
 * - When `TRUST_PROXY="true"` (Hostinger Nginx reverse proxy), prefers `x-real-ip`
 *   (set to `$remote_addr` by Nginx, non-spoofable by TCP clients), falling back to `x-forwarded-for`
 *   if `x-real-ip` is absent.
 */
export function resolveTrustedClientIp(
  headers: Pick<Headers, "get">
): string | null {
  if (process.env.TRUST_CLOUDFLARE === "true" || Boolean(process.env.CF_PAGES)) {
    const cfIp = normalizeValidIp(headers.get("cf-connecting-ip"));
    if (cfIp) return cfIp;
  }

  if (Boolean(process.env.VERCEL)) {
    const firstVercel = headers.get("x-vercel-forwarded-for")?.split(",")[0];
    const vercelIp = normalizeValidIp(firstVercel);
    if (vercelIp) return vercelIp;
  }

  if (process.env.TRUST_PROXY === "true") {
    // Prefer X-Real-IP (Nginx `proxy_set_header X-Real-IP $remote_addr;`) over client-prependable X-Forwarded-For
    const realIp = normalizeValidIp(headers.get("x-real-ip"));
    if (realIp) return realIp;

    const firstForwarded = headers.get("x-forwarded-for")?.split(",")[0];
    const forwardedIp = normalizeValidIp(firstForwarded);
    if (forwardedIp) return forwardedIp;
  }

  return null;
}

/**
 * Resolves the trusted client IP address for rate limiting, falling back to
 * `"127.0.0.1"` for direct untrusted requests.
 */
export function getClientKey(req: Request): string {
  return resolveTrustedClientIp(req.headers) ?? "127.0.0.1";
}

export function _getRateLimitStats() {
  return {
    bucketCount: buckets.size,
    maxBuckets: MAX_BUCKETS,
  };
}

export function _resetRateLimitBuckets() {
  buckets.clear();
  loggedProductionFallbackWarning = false;
}
