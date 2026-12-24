# Current System Architecture

**Audit Date:** December 24, 2026  
**Source of Truth:** Live workspace inspection (`package.json`, `prisma/schema.prisma`, `app/`, `lib/`, `services/`, `deploy/`)

---

## 1. Verified Technology Stack

| Layer | Technology / Version | Location |
| :--- | :--- | :--- |
| Framework | Next.js `16.2.10` (App Router, Turbopack) | `package.json`, `app/` |
| UI Runtime | React `19.0.0`, TypeScript `5.6.2`, Tailwind CSS `3.4.13`, Radix UI | `components/`, `app/dashboard/` |
| Database & ORM | PostgreSQL 15 + Prisma ORM `7.10.1` (`@prisma/adapter-pg`, `pg` `8.23.1`) | `prisma/schema.prisma`, `prisma.config.ts`, `lib/prisma.ts` |
| Auth | Auth.js / NextAuth `5.0.0-beta.31` (JWT session, `bcryptjs`) | `lib/auth.ts`, `auth.config.ts`, `proxy.ts` |
| Storage | Cloudflare R2 (`@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`) | `lib/storage.ts`, `app/api/work-logs/attachments/route.ts` |
| Rate Limiting | Atomic Upstash Redis REST Lua (`checkRateLimit`) + memory fallback | `lib/rateLimit.ts` |
| Background / Worker | Standalone PM2 outbox worker + `/api/system/reconcile` cron endpoint | `scripts/password-reset-outbox-worker.ts`, `services/reconciliationService.ts` |
| Deployment | Hostinger Ubuntu VPS, Nginx, PM2 (`fork` mode), GitHub Actions | `deploy/nginx/work-tracker.avanflix.com.conf`, `deploy/production-deploy.sh`, `ecosystem*.cjs`, `.github/workflows/deploy-production.yml` |
| Testing | Vitest `5.1.1`, Playwright `1.65.1`, ESLint `9.11.1` | `tests/unit/`, `tests/integration/`, `tests/e2e/` |

---

## 2. Runtime Topology

```
Internet / Cloudflare -> Nginx (80/443, X-Real-IP=$remote_addr, X-Forwarded-For=$remote_addr)
                           |
                           v
                 http://127.0.0.1:4000 (PM2: avanflix-work-tracker, instances: 1, fork)
                   ├── proxy.ts (Edge/Node auth gate for /dashboard/* and /api/* except /api/auth/*)
                   ├── app/api/** (63 route handlers -> services/* -> lib/prisma.ts)
                   ├── services/callEvents.ts (in-process EventEmitter -> /api/calls/events SSE)
                   └── lib/rateLimit.ts (Upstash REST Lua EVAL or process-local Map)

Separate Opt-In Worker:
  PM2 (ecosystem.password-reset-worker.config.cjs) -> scripts/password-reset-outbox-worker.ts
    └── lib/passwordResetOutbox.ts -> lib/distributedLock.ts + lib/mailer.ts (SMTP)

PostgreSQL 15 (avanflix_work_tracker):
  ├── avanflix_app (runtime)
  └── avanflix_migrator (Prisma CLI migrations only)
```

---

## 3. Data & Migration Architecture

- **Migrations present under `prisma/migrations/`:**
  1. `20261211000000_init_postgresql_schema` (baseline 37 tables, 31 enums, partial unique indexes, CHECK constraints)
  2. `20261216000000_unique_password_reset_otp_email` (unique normalized email on `password_reset_otps` with duplicate preflight guard)
  3. `20261217000000_password_reset_transactional_outbox` (outbox, request cursors, worker heartbeats, `deliveryState`, `issuanceId`)
- **Legacy artifacts still in repo (unused at runtime):** `lib/db.ts`, `models/` (if present), and `mongoose` `^8.7.0` in `package.json`.
