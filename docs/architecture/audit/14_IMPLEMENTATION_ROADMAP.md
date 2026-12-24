# Prioritized P0–P6 Implementation Roadmap

**Audit Date:** December 24, 2026

## Git Branching Prerequisite (Before Code Changes)
Because `main` currently holds verified uncommitted changes across multiple files, **do not** reset, stash, or discard them. Create a feature branch directly from the current state (carrying the working tree safely to the new branch, e.g., `git switch -c feat/architecture-hardening-p0` without touching `main` or committing unreviewed changes), keeping `main` clean.

---

## Priority Phases

### P0 — Critical Production & Security (Next)
1. **Migrate remaining 4 synchronous `rateLimit()` callers to `await checkRateLimit()`** (`app/api/calls/route.ts`, `app/api/chat/conversations/[id]/messages/route.ts`, `app/api/tasks/route.ts`, `app/api/users/route.ts`), returning HTTP `503` on `STORE_UNAVAILABLE` and `429` on `LIMIT_EXCEEDED`, with unit tests.
2. **Verify live PostgreSQL integration tests** (`tests/integration/passwordResetPostgres.test.ts` — 23 DB tests) against a disposable `TEST_DATABASE_URL` when provisioned.
3. **Production ingress & outbox operational verification** (Cloudflare/Nginx real-IP vs firewall check; deploy migrations `20261216000000` / `20261217000000` and `ecosystem.password-reset-worker.config.cjs` via approved release flow).

### P1 — Authentication, Authorization & Legacy Cleanup
1. Update `lib/auth.ts` `events.signIn` to use trusted IP resolution (`getClientKey` / `TRUST_PROXY` / `TRUST_CLOUDFLARE`) instead of raw `cf-connecting-ip` / `x-forwarded-for`.
2. Scope `/api/calls/events` `call_state` SSE broadcasts strictly to call participants.
3. Remove unused `lib/db.ts` and `mongoose` dependency from `package.json` after full test verification.

### P2 — Core Business Workflow Robustness
1. Guard `await req.json()` across the 27+ API routes with a shared safe JSON parser returning HTTP `400` on malformed JSON.
2. Verify transactional + IST/UTC edge cases across `leaveService`, `workLogServices`, `correctionRequestService`, and `shootLogService`.

### P3 — Backend Consolidation
1. Refactor `app/api/work-logs/attachments/route.ts` to use `lib/storage.ts` (`@aws-sdk/s3-request-presigner`) instead of duplicate custom SigV4 signing.
2. Plan `callEvents.ts` Pub/Sub abstraction (PostgreSQL `LISTEN/NOTIFY` or Redis) for multi-worker scaling.

### P4 — Frontend & Mobile UX
1. Re-run `tests/e2e/mobile-ergonomics.spec.ts` and verify loading/empty/error states and accessibility across dashboard pages.

### P5 — Performance & Scalability
1. Validate `PG_POOL_MAX`, cron scheduling for `prunePasswordResetOutbox` (`--dry-run` / `--apply`), and `call_signals` cleanup.

### P6 — Testing, Monitoring & Maintainability
1. Keep `docs/implementation/ARCHITECTURE_IMPLEMENTATION_TRACKER.md` updated for every finding through `VERIFIED`.
2. Maintain CI gates (`prisma validate`, `tsc --noEmit`, `npm run lint`, `vitest run`, `npm run build`, Playwright).
