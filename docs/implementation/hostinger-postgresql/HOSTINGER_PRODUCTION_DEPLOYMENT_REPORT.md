# AVANFlix Work Tracker — Hostinger Production Deployment Report

**Document ID:** `AVANFLIX-HOSTINGER-PROD-DEPLOY-REPORT`  
**Date:** December 11, 2026  
**Target Production URL:** `https://work-tracker.avanflix.com` (Nginx $\rightarrow$ `http://127.0.0.1:4000`, PM2 `avanflix-work-tracker`)  
**Target Database:** Hostinger PostgreSQL `15.20` (`avanflix_work_tracker`, Fresh Schema — **Zero MongoDB ETL**)  
**Current Execution Status:** **Phase A & Local Phase C/D/E/F/G Preparation COMPLETE; Remote Phases B–H on Hostinger VPS BLOCKED awaiting VPS SSH access & production credentials.**

> [!WARNING]
> Because this agent session runs on the local Windows development workstation with no SSH host/credentials for the Hostinger Ubuntu VPS and no Hostinger `avanflix_app` / `avanflix_migrator` passwords, remote execution phases (Phases B, C execution, D remote `.env` creation, E VPS build, F PM2 start, G Nginx enablement, and H live E2E verification) **have not been run on the VPS yet** and are honestly recorded as **PENDING** below. **Zero** existing test results were fabricated, **zero** MongoDB data was imported, and **zero** Community OTT services were touched.

---

## 1. Repository Commit and Branch
- **Branch:** `main`
- **Base Commit (`HEAD`):** `8e11768` (`admin dashboard changes`)
- **Workspace Readiness Edits Completed in Phase A/C/F/G Preparation (Uncommitted Local Working Tree):**
  - [`scripts/seed-super-admin.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/scripts/seed-super-admin.ts) — Hardened single-Super-Admin bootstrap script.
  - [`auth.config.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/auth.config.ts) — Added reverse-proxy `trustHost` evaluation for Nginx + Auth.js v5 production compatibility.
  - [`prisma.config.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma.config.ts) — Added optional `ENV_FILE` external env loading (outside Git) ahead of `.env` and `.env.local`.
  - [`.env.example`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/.env.example) — Added `PORT=4000`, `AUTH_TRUST_HOST=true`, `SUPER_ADMIN_NAME`, and HTTPS production URL guidance.
  - [`ecosystem.config.cjs`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/ecosystem.config.cjs) — Dedicated PM2 process config (`avanflix-work-tracker`, `127.0.0.1:4000`, `instances: 1`, `fork` mode, loading external env `/etc/avanflix/work-tracker.env` outside Git).
  - [`deploy/nginx/work-tracker.avanflix.com.conf`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/deploy/nginx/work-tracker.avanflix.com.conf) — Isolated Nginx server block (`work-tracker.avanflix.com` $\rightarrow$ `http://127.0.0.1:4000`, SSE `/api/calls/events` unbuffered, WebSocket upgrade headers).
  - *(All Phase 3.3 Prisma 7 service/route migrations remain in the working tree pending commit/push to the VPS.)*

---

## 2. Server Runtime & Tooling Versions
| Environment | Node.js | npm | Next.js | Prisma ORM | PostgreSQL |
|:---|:---|:---|:---|:---|:---|
| **Local Workspace (Verified)** | `v26.5.0` | `12.0.2` | `16.2.10` | `7.10.1` (`@prisma/adapter-pg`) | N/A *(local Windows service intentionally unused)* |
| **Hostinger Ubuntu VPS** | **PENDING VPS CHECK** *(recommend `22.x` LTS / `>=20.18`)* | **PENDING VPS CHECK** | Target `16.2.10` | Target `7.10.1` | `15.20` *(owner preflight confirmed empty `avanflix_work_tracker`)* |

---

## 3. Phase A Audit & Database Migration Status

### 3.1 Phase A Source & Migration Verification Results (PASSED)
- **PostgreSQL Provider & Schema:** [`prisma/schema.prisma`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma/schema.prisma) uses `provider = "postgresql"`, [`prisma/migrations/migration_lock.toml`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma/migrations/migration_lock.toml) locks `provider = "postgresql"`, and [`prisma.config.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma.config.ts) resolves `DIRECT_URL` (`avanflix_migrator`) cleanly.
- **Prisma Runtime Separation:** Zero runtime imports of `mongoose`, `@/lib/db`, or `@/models/*` remain in `app/`, `services/`, `scripts/`, or active `lib/` modules (`lib/db.ts` and `models/*.ts` remain unused at runtime).
- **Timezone & IST Architecture:** [`lib/timezone.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/timezone.ts) converts instants to `Asia/Kolkata` for `dateKey`, day bounds, and display formatting while storing all database timestamps in UTC (aligned with DB-level `timezone = 'UTC'` on `avanflix_work_tracker`).
- **Resolution of 6 vs. 5 Raw SQL Call Sites Discrepancy:**
  Full workspace regex scan confirmed **6 Prisma raw SQL call sites across 5 files** (`lib/distributedLock.ts` holds **2** raw SQL statements; the other **4** service files each hold **1**; `0` `$queryRawUnsafe` / `$executeRawUnsafe` / `Prisma.raw` usages exist):
  1. [`lib/distributedLock.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/distributedLock.ts#L40-L51) (`$queryRaw` — atomic `INSERT ... ON CONFLICT ("key") DO UPDATE ... RETURNING "lockedBy"` using PG 15 `gen_random_uuid()`).
  2. [`lib/distributedLock.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/distributedLock.ts#L82-L86) (`$executeRaw` — lease expiry release `UPDATE "system_locks"`).
  3. [`services/chatService.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/chatService.ts#L318-L324) (`$executeRaw` — `INSERT INTO "message_read_receipts" ... ON CONFLICT ("messageId", "userId") DO NOTHING` with explicit `::uuid` casts).
  4. [`services/loginActivityService.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/loginActivityService.ts#L211-L219) (`$queryRaw` — `SELECT DISTINCT ON ("userId") ... FROM "login_activities" ORDER BY "userId", "loginAt" DESC`).
  5. [`services/shootLogService.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/shootLogService.ts#L68-L83) (`$queryRaw` — `SELECT ... FROM "equipment" ... ORDER BY "id" ASC FOR UPDATE`).
  6. [`services/workLogServices.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/workLogServices.ts#L318-L323) (`$queryRaw` — `SELECT DISTINCT ON ("employeeId") "id" FROM "work_logs" ... ORDER BY "employeeId", "date" DESC, "lastUpdatedAt" DESC, "submittedAt" DESC, "updatedAt" DESC`).

### 3.2 Remote Phase B Migration Status (PENDING VPS Execution)
- `npx prisma migrate deploy` has **NOT yet executed** against Hostinger PostgreSQL `15.20` (`avanflix_work_tracker`) due to missing VPS SSH access and `avanflix_migrator` credentials in this workstation environment.

---

## 4. Table, Enum, Index, and Constraint Verification

| Category | Verified in `schema.prisma` & Baseline `migration.sql` | Verified in Live Hostinger `avanflix_work_tracker` |
|:---|:---:|:---:|
| **Tables** | **37** (`CREATE TABLE`) | **PENDING (`Phase B`)** |
| **Enums** | **31** (`CREATE TYPE`) | **PENDING (`Phase B`)** |
| **Unique Indexes** | **17** (`14` standard + `3` custom PG 15 partial unique indexes: `conversations_isGlobal_true_key`, `work_log_correction_requests_pending_uniq`, `calls_active_meeting_uniq`) | **PENDING (`Phase B`)** |
| **Non-Unique Indexes** | **85** (`CREATE INDEX`) | **PENDING (`Phase B`)** |
| **Foreign Keys** | **73** (`ALTER TABLE ... FOREIGN KEY`) | **PENDING (`Phase B`)** |
| **`CHECK` Constraints** | **4** (`equipment_totalQuantity_check`, `shoot_log_items_quantity_check`, `tasks_completionPercent_check`, `work_logs_progress_check`) | **PENDING (`Phase B`)** |
| **Destructive DDL (`DROP`/`TRUNCATE`/`DELETE`)** | **0** | N/A |

---

## 5. Super Admin Bootstrap (`scripts/seed-super-admin.ts`)

- **Local Code Verification & Hardening (`PASSED`):**
  - Updated [`scripts/seed-super-admin.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/scripts/seed-super-admin.ts) to load optional `ENV_FILE`, validate `DATABASE_URL` (`postgres://` or `postgresql://`), validate `SUPER_ADMIN_EMAIL` format, enforce `SUPER_ADMIN_PASSWORD` length $\ge 8$, hash with `bcryptjs` cost factor `10` (matching [`services/userService.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/userService.ts#L144)), log zero passwords/URIs, disconnect Prisma cleanly in `finally`, and guarantee idempotency:
    - If any `SUPER_ADMIN` already exists in `users`, exits `0` without resetting passwords or creating duplicates.
    - If `SUPER_ADMIN_EMAIL` is already bound to another role, aborts without overwriting it.
  - Verified [`createEmployeeSchema`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/validations.ts#L48) (`z.enum(["ADMIN", "EMPLOYEE"])`) and [`app/api/users/route.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/users/route.ts#L49-L62) (`POST` requires authenticated `SUPER_ADMIN`): public registration of `SUPER_ADMIN` is impossible.
- **Required Environment Variables for Seed Script (Names Only):**
  - `DATABASE_URL` *(or `ENV_FILE=/etc/avanflix/work-tracker.env` supplying `DATABASE_URL`)*
  - `SUPER_ADMIN_EMAIL`
  - `SUPER_ADMIN_PASSWORD`
  - `SUPER_ADMIN_NAME` *(optional, defaults to `"Super Admin"`)*
- **Remote Execution Status:** **PENDING (`Phase C` on VPS after `npx prisma migrate deploy`)**.

---

## 6. Environment Configuration Checklist (Names & Status Only)

Audited every `process.env.*` reference across `app/`, `lib/`, `services/`, `scripts/`, `auth.config.ts`, `proxy.ts`, and `prisma.config.ts`:

| Variable | Purpose | Local `.env.local` Status | Required Production VPS State (`/etc/avanflix/work-tracker.env`, `chmod 600`) |
|:---|:---|:---:|:---|
| `DATABASE_URL` | Prisma runtime (`avanflix_app`) | Stale Supabase URI | Hostinger `postgresql://avanflix_app:...@172.16.1.3:5432/avanflix_work_tracker?schema=public` (**PENDING**) |
| `DIRECT_URL` | Prisma CLI (`avanflix_migrator`) | Stale Supabase URI | Hostinger `postgresql://avanflix_migrator:...@172.16.1.3:5432/avanflix_work_tracker?schema=public` (**PENDING**) |
| `MONGODB_URI` | Legacy MongoDB *(unused at app runtime)* | Set | **Omit / DO NOT set in production `.env`** |
| `PG_POOL_MAX` | `pg.Pool` max connections | Unset *(default `10`)* | Set `10` |
| `PG_SSL` | Optional PG TLS toggle | Unset | `false` *(private Docker network)* unless PG SSL enabled |
| `PORT` | Next.js bind port | Unset | `4000` |
| `AUTH_SECRET` / `NEXTAUTH_SECRET` | Auth.js v5 JWT signing key | Set | Fresh CSPRNG secret (`openssl rand -hex 32`) (**PENDING**) |
| `AUTH_URL` / `NEXTAUTH_URL` | Canonical public URL | Localhost URL | `https://work-tracker.avanflix.com` |
| `TRUST_PROXY` / `AUTH_TRUST_HOST` | Proxy IP & Host header trust (`lib/rateLimit.ts`, `auth.config.ts`) | Unset | `true` |
| `CRON_SECRET` | Bearer token for `POST /api/system/reconcile` | **MISSING** | Fresh CSPRNG secret (`openssl rand -hex 32`) (**PENDING**) |
| `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` / `SUPER_ADMIN_NAME` | Bootstrap `seed-super-admin.ts` | Set *(dev)* | Production Super Admin credentials (**remove or rotate after bootstrap**) |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT` (or `R2_ENDPOINT_URL`), `R2_REGION` | Cloudflare R2 private storage | Set *(dev bucket)* | Production/designated private R2 bucket & scoped token; verify R2 CORS for `https://work-tracker.avanflix.com` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Password reset OTP email (`lib/mailer.ts`) | Set | Production SMTP credentials |
| `WHATSAPP_ENABLED`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_API_VERSION`, `WHATSAPP_MESSAGE_MODE`, `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANG` | Optional WhatsApp alerts (`services/notificationService.ts`) | Disabled (`PHONE_NUMBER_ID` & `ACCESS_TOKEN` empty) | Keep `WHATSAPP_ENABLED="false"` unless live Meta Cloud API credentials are supplied |
| `NEXT_PUBLIC_TURN_URL`, `NEXT_PUBLIC_TURN_USERNAME`, `NEXT_PUBLIC_TURN_CREDENTIAL` | Optional WebRTC TURN relay | Empty | Populate if NAT/symmetric-firewall TURN relay is required; STUN works without them |

---

## 7. PM2 Process Status
- **Config File Ready:** [`ecosystem.config.cjs`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/ecosystem.config.cjs) configures `name: "avanflix-work-tracker"`, `next start -p 4000 -H 127.0.0.1`, `instances: 1`, `exec_mode: "fork"`, `NODE_ENV: "production"`, and reads `/etc/avanflix/work-tracker.env` (`chmod 600`) outside the Git working tree.
- **VPS Process Status (`Phase F`):** **PENDING** (requires VPS deployment; `pm2 save` and `pm2 startup` to be run without touching any existing Community OTT PM2 processes).

---

## 8. Nginx and HTTPS Status
- **Config File Ready:** [`deploy/nginx/work-tracker.avanflix.com.conf`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/deploy/nginx/work-tracker.avanflix.com.conf) configures an isolated virtual host for `work-tracker.avanflix.com` $\rightarrow$ `http://127.0.0.1:4000`, HTTP-to-HTTPS `301` redirect, `proxy_buffering off;` on `/api/calls/events`, WebSocket `Upgrade`/`Connection` headers, and forwarded protocol/IP headers without altering `/etc/nginx/sites-available/default` or Community OTT vhosts.
- **DNS Check:** `Resolve-DnsName work-tracker.avanflix.com -Type A` returned `201.18.216.70`.
- **VPS Activation (`Phase G`):** **PENDING** (`nginx -t`, SSL certificate issuance/validation compatible with Cloudflare DNS/proxy mode, and `systemctl reload nginx`).

---

## 9. Verification & Module-by-Module Testing Results

### 9.1 Local Verification Gates Executed After Final Edits (ALL PASSED)
| Verification Command | Result | Details |
|:---|:---:|:---|
| `npx prisma validate` | **PASSED** | `prisma/schema.prisma` valid |
| `npx prisma generate` | **PASSED** | Generated Prisma Client `7.10.1` in `482ms` |
| `npx next typegen` | **PASSED** | Route types generated |
| `npx tsc --noEmit` | **PASSED** | `0` errors |
| `npm run lint` | **PASSED** | `0` errors (`eslint .`) |
| `npm test` | **PASSED** | `17 / 17` Vitest files, `104 / 104` tests passed *(unit/integration tests mock `@/lib/prisma` locally)* |
| `npm run build` | **PASSED** | Next.js `16.2.10` Turbopack production build compiled cleanly (`55 / 55` routes) |

### 9.2 Live Hostinger Production Module Verification (`Phase H` — PENDING VPS Cutover)
Live end-to-end tests against `https://work-tracker.avanflix.com` and Hostinger PostgreSQL `15.20` are **PENDING** VPS deployment completion:
- Authentication & RBAC (`SUPER_ADMIN`, `ADMIN`, `EMPLOYEE`, logout, unauthorized route protection): **PENDING**
- User Management (`SUPER_ADMIN` creates `ADMIN`/`EMPLOYEE`, employee privilege block, no public registration): **PENDING**
- Departments, Tasks, Updates & Transfers: **PENDING**
- Worklogs, IST business-date keys, Attendance, Worklog Corrections & Approvals: **PENDING**
- Leave Requests & Holidays: **PENDING**
- Clients, Equipment & Shoot Logs (`SELECT ... FOR UPDATE`): **PENDING**
- Notifications, Login Activity, Chat & Conversations, Calls & WebRTC (`SSE /api/calls/events`), Meetings: **PENDING**
- Cron (`/api/system/reconcile` with `CRON_SECRET`) & Cloudflare R2 Attachment Upload/Download: **PENDING**

---

## 10. Known Limitations, Missing Credentials & Hostinger Execution Runbook

### 10.1 Exact Missing Items Blocking Remote Execution from This Workstation
1. **Hostinger VPS SSH Access:** No VPS SSH host alias, IP target with key, or sudo shell access is available from this local Windows workstation (`~/.ssh/config` contains only `github-handngo`).
2. **Production Credentials:** Actual passwords for `avanflix_migrator` and `avanflix_app` on Hostinger PostgreSQL (`172.16.1.3:5432/avanflix_work_tracker`), production `AUTH_SECRET`, `CRON_SECRET`, and initial production `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` must be placed into `/etc/avanflix/work-tracker.env` on the VPS.
3. **Optional External Integrations:** `WHATSAPP_PHONE_NUMBER_ID` / `WHATSAPP_ACCESS_TOKEN` are currently empty (notifications fall back safely to in-app when `WHATSAPP_ENABLED=false`); `NEXT_PUBLIC_TURN_*` is empty (STUN works; add TURN if strict corporate NAT is encountered).
4. **PM2 Single-Instance Constraint:** Because `services/callEvents.ts` and `lib/rateLimit.ts` hold state in Node memory unless `UPSTASH_REDIS_REST_*` is set, PM2 **must** stay on `instances: 1` (`fork` mode).

### 10.2 Exact Hostinger VPS Deployment Commands (Phases B–H)
Once the tested repository changes are pushed/synced to the Hostinger VPS application directory:
```bash
# 1. Phase D: Create secure external production env (chmod 600) outside Git
sudo install -d -m 750 /etc/avanflix
# Populate /etc/avanflix/work-tracker.env (DATABASE_URL=avanflix_app, DIRECT_URL=avanflix_migrator, AUTH_SECRET, AUTH_URL, NEXTAUTH_URL, TRUST_PROXY=true, AUTH_TRUST_HOST=true, CRON_SECRET, R2_*, SMTP_*, PORT=4000)
sudo chmod 600 /etc/avanflix/work-tracker.env

# 2. Phase E: Install & build
git status --short && node -v && npm -v
npm ci
ENV_FILE=/etc/avanflix/work-tracker.env npx prisma generate
npx tsc --noEmit && npm test && npm run build

# 3. Phase B: Verify empty target DB & apply fresh Prisma baseline migration
set -a; . /etc/avanflix/work-tracker.env; set +a
npx prisma migrate deploy
npx prisma migrate status

# 4. Phase C: Bootstrap single SUPER_ADMIN (pass temporary SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD env vars for this run only, then unset)
ENV_FILE=/etc/avanflix/work-tracker.env SUPER_ADMIN_EMAIL="..." SUPER_ADMIN_PASSWORD="..." npm run seed:super-admin

# 5. Phase F: Start isolated PM2 process on 127.0.0.1:4000
AVANFLIX_ENV_FILE=/etc/avanflix/work-tracker.env pm2 start ecosystem.config.cjs
pm2 status avanflix-work-tracker
curl -I http://127.0.0.1:4000/login
pm2 save

# 6. Phase G: Install isolated Nginx site & enable HTTPS (without touching Community OTT sites)
sudo cp deploy/nginx/work-tracker.avanflix.com.conf /etc/nginx/sites-available/work-tracker.avanflix.com
sudo ln -s /etc/nginx/sites-available/work-tracker.avanflix.com /etc/nginx/sites-enabled/work-tracker.avanflix.com
sudo nginx -t && sudo systemctl reload nginx
# Install/verify Let's Encrypt or Cloudflare Origin SSL cert matching Cloudflare SSL/TLS Full (Strict), then re-test HTTPS

# 7. Schedule daily 00:05 IST (18:35 UTC) reconciliation + OTP/CallSignal cleanup cron:
# 35 18 * * * /usr/bin/curl -sf -X POST -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:4000/api/system/reconcile >/dev/null
```

---

## 11. Exact Production URL
- `https://work-tracker.avanflix.com` *(target production endpoint pending VPS execution of Phases B–H)*

---

## 12. Rollback Instructions (Zero Impact on Community OTT)
If any issue occurs during or immediately after deploying on Hostinger:
1. **Stop Only the Work Tracker App & Site Routing:**
   ```bash
   pm2 stop avanflix-work-tracker
   sudo rm -f /etc/nginx/sites-enabled/work-tracker.avanflix.com
   sudo nginx -t && sudo systemctl reload nginx
   ```
   *(Never run `pm2 reload all`, never stop Docker/PostgreSQL, and never alter Community OTT vhosts or databases.)*
2. **Restore Previous Code Revision (If Needed):**
   - Check out the previous known-good release commit in the Work Tracker repository directory, run `npm ci && npm run build`, and `pm2 restart avanflix-work-tracker`.
3. **Reset Fresh `avanflix_work_tracker` Database Only (If Re-running Fresh Migration Before Real Traffic):**
   - Connect strictly to `avanflix_work_tracker` as `avanflix_migrator` (or `postgres` scoped strictly to `avanflix_work_tracker`) and drop/recreate `SCHEMA public` inside `avanflix_work_tracker` **only** — zero cross-database impact on Community OTT.
