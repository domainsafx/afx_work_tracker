# Architecture Audit Traceability Matrix

**Audit Date:** December 24, 2026

| Finding ID | Security Audit Ref | Gap Ref | Priority | Target Component(s) | Roadmap Phase |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ARCH-P0-01** | `SEC-AUD-01` | `GAP-01` | `P0` | `app/api/calls/route.ts`, `app/api/chat/conversations/[id]/messages/route.ts`, `app/api/tasks/route.ts`, `app/api/users/route.ts` | P0 |
| **ARCH-P0-02** | — | `GAP-02` | `P0` | `tests/integration/passwordResetPostgres.test.ts` | P0 |
| **ARCH-P0-03** | `SEC-AUD-02` | `GAP-03` | `P0` | `deploy/nginx/work-tracker.avanflix.com.conf`, `lib/rateLimit.ts`, VPS `.env` / firewall | P0 |
| **ARCH-P1-01** | `SEC-AUD-03` | `GAP-04` | `P1` | `lib/auth.ts`, `services/loginActivityService.ts` | P1 |
| **ARCH-P1-02** | `SEC-AUD-04` | `GAP-05` | `P1` | `app/api/calls/events/route.ts`, `services/callService.ts` | P1 |
| **ARCH-P1-03** | — | `GAP-06` | `P1` | `lib/db.ts`, `package.json` | P1 |
| **ARCH-P2-01** | `SEC-AUD-05` | `GAP-07` | `P2` | `app/api/**/route.ts` (unguarded `req.json()` handlers) | P2 |
| **ARCH-P3-01** | — | `GAP-08` | `P3` | `app/api/work-logs/attachments/route.ts`, `lib/storage.ts` | P3 |
| **ARCH-P3-02** | — | `GAP-09` | `P3` | `services/callEvents.ts`, `ecosystem.config.cjs` | P3 |
