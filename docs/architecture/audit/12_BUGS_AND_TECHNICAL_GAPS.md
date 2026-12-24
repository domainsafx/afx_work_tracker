# Verified Bugs and Technical Gaps

**Audit Date:** December 24, 2026

| ID | Priority | Category | Verified Bug / Gap | Exact File(s) |
| :--- | :--- | :--- | :--- | :--- |
| **GAP-01** | **P0** | Rate Limiting | 4 API routes still call synchronous process-local `rateLimit()` instead of shared/fail-closed `checkRateLimit()`. | `app/api/calls/route.ts`, `app/api/chat/conversations/[id]/messages/route.ts`, `app/api/tasks/route.ts`, `app/api/users/route.ts` |
| **GAP-02** | **P0** | DB Integration Testing | 23 PostgreSQL concurrency/outbox integration tests in `passwordResetPostgres.test.ts` are skipped locally because `TEST_DATABASE_URL` is not configured. | `tests/integration/passwordResetPostgres.test.ts` |
| **GAP-03** | **P0** | Ingress Security | Nginx vhost lacks Cloudflare `real_ip` directives; VPS ingress/firewall alignment (`TRUST_PROXY` vs `TRUST_CLOUDFLARE`) and outbox worker/migrations remain pending VPS verification. | `deploy/nginx/work-tracker.avanflix.com.conf`, `docs/implementation/PASSWORD_RESET_PRODUCTION_SECURITY.md` |
| **GAP-04** | **P1** | Auth / Audit Spoofing | `lib/auth.ts` `events.signIn` extracts raw `cf-connecting-ip`/`x-forwarded-for` headers instead of using `getClientKey()` / `isIP()` trust rules. | `lib/auth.ts` |
| **GAP-05** | **P1** | SSE Privacy | `/api/calls/events` broadcasts `call_state` events to all connected users regardless of call participation. | `app/api/calls/events/route.ts`, `services/callService.ts` |
| **GAP-06** | **P1** | Dead Code / Deps | Unused MongoDB/Mongoose connection (`lib/db.ts`) and `mongoose` dependency remain in `package.json`. | `lib/db.ts`, `package.json` |
| **GAP-07** | **P2** | API Error Handling | 27+ API routes call `await req.json()` without `.catch(() => null)`, risking 500 `SyntaxError` responses on malformed JSON payloads. | `app/api/**/route.ts` |
| **GAP-08** | **P3** | Storage Duplication | Worklog attachments route re-implements AWS SigV4 R2 presigning instead of reusing `lib/storage.ts` (`@aws-sdk/s3-request-presigner`). | `app/api/work-logs/attachments/route.ts`, `lib/storage.ts` |
| **GAP-09** | **P3** | Scalability | `services/callEvents.ts` uses an in-memory `EventEmitter`, restricting the Next.js app to single-worker PM2 `fork` mode (`instances: 1`). | `services/callEvents.ts`, `ecosystem.config.cjs` |
