# Security Audit

**Audit Date:** December 24, 2026  
**Scope:** Authentication, RBAC, Rate Limiting, Proxy/IP Trust, Storage, Secrets, and Data Integrity

---

## 1. Security Controls Verified in Live Code

- **API & Dashboard Authentication Gate (`proxy.ts`):** All `/dashboard/*` and non-`/api/auth/*` `/api/*` routes require a valid active session (except `POST /api/system/reconcile` with valid `Bearer CRON_SECRET`). All 60 non-auth API route handlers also invoke `auth()` or `CRON_SECRET` directly.
- **Password Reset Security:** Outbox pattern (`REQUEST` -> `OTP_DELIVERY`), AES-256-GCM encryption at rest (`lib/passwordResetCrypto.ts`), atomic `MAX_ATTEMPTS=5` reservation, SHA-256 single-use reset token consumption, `withDistributedLock` lease renewal + socket abort (`lib/mailer.ts`), and fail-closed Upstash rate limiting (`checkRateLimit`).
- **R2 Storage Security (`lib/storage.ts`):** Server-side credentials only (no `NEXT_PUBLIC_` exposure), UUID-controlled object keys, private bucket presigned URLs.

---

## 2. Verified Security Findings

| ID | Severity | Finding | Location | Root Cause & Risk |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-AUD-01** | **P0 (High)** | Process-local `rateLimit()` on 4 mutating API routes | `app/api/calls/route.ts`, `app/api/chat/conversations/[id]/messages/route.ts`, `app/api/tasks/route.ts`, `app/api/users/route.ts` | Uses synchronous `Map`-backed `rateLimit()` instead of `await checkRateLimit()`. Bypasses Upstash shared rate limits and ignores `REQUIRE_SHARED_RATE_LIMIT="true"` fail-closed guarantees. |
| **SEC-AUD-02** | **P0 (High)** | Production Cloudflare/Nginx IP trust alignment unverified on VPS | `deploy/nginx/work-tracker.avanflix.com.conf`, `lib/rateLimit.ts` | Nginx sets `X-Real-IP`/`X-Forwarded-For` to `$remote_addr` without `ngx_http_realip_module`. Behind Cloudflare, `$remote_addr` is a Cloudflare edge IP; enabling `TRUST_CLOUDFLARE=true` without firewalling ports `80`/`443` to Cloudflare CIDRs (or Authenticated Origin Pulls) allows `CF-Connecting-IP` spoofing. |
| **SEC-AUD-03** | **P1 (Medium)** | Unvalidated header trust in `NextAuth` `signIn` login-activity recording | `lib/auth.ts:59-67` | Reads raw `cf-connecting-ip`, `x-forwarded-for`, and `x-real-ip` headers without `TRUST_CLOUDFLARE`/`TRUST_PROXY`/`isIP()` checks, allowing clients to spoof recorded `LoginActivity.ipAddress`. |
| **SEC-AUD-04** | **P1 (Medium)** | Global SSE `call_state` broadcast across unrelated users | `app/api/calls/events/route.ts:39-45` | `onCallState` pushes `{ callId, status }` to every connected SSE client rather than filtering by call participants (`initiatorId` / `participantIds`). |
| **SEC-AUD-05** | **P2 (Low)** | Unguarded `await req.json()` in 27+ API routes | `app/api/**/route.ts` | Malformed JSON triggers unhandled `SyntaxError` (500) instead of a clean 400 validation response. |
