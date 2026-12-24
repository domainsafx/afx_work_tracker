# Recommended Target Architecture

**Audit Date:** December 24, 2026

## 1. Core Architectural Target
1. **PostgreSQL 15 + Prisma 7.10.1 Only:** Remove unused `lib/db.ts` and `mongoose` dependency once verified unused across all scripts/tests.
2. **Uniform Shared Rate Limiting (`checkRateLimit`):** All rate-limited endpoints (auth and mutating operational routes) call `await checkRateLimit(...)` so Upstash Redis Lua enforcement and `REQUIRE_SHARED_RATE_LIMIT="true"` fail-closed (`503`) semantics apply uniformly.
3. **Trusted Proxy & Ingress Isolation:** Next.js bound to `127.0.0.1:4000` behind Nginx (`X-Real-IP` / `X-Forwarded-For` = `$remote_addr`), with Cloudflare either terminating through Nginx `ngx_http_realip_module` (`TRUST_CLOUDFLARE=false`) or firewalled origin ingress (`TRUST_CLOUDFLARE=true`). Both rate limiting and `LoginActivity` IP capture use the same trusted IP helper.
4. **Thin, Consistent API Layer:** Shared JSON body parser helper returning `400` on malformed JSON, consistent `{ error }` envelopes, participant-scoped SSE events, and consolidated R2 presigned URL generation via `lib/storage.ts`.
5. **Multi-Worker Readiness (Later Phase):** Replace in-memory `services/callEvents.ts` `EventEmitter` with PostgreSQL `LISTEN/NOTIFY` or Redis Pub/Sub before scaling PM2 beyond `instances: 1`.
