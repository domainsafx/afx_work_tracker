# AVANFlix Work Tracker — Phase 3.4A
# Production Preflight Report (Read-Only)

**Document ID:** `AVANFLIX-P3-4A-PREFLIGHT-REPORT`  
**Date:** December 11, 2026  
**Repository:** `domainsafx/afx_work_tracker` (`main` @ `8e11768`)  
**Target Stack:** Hostinger Ubuntu VPS (`127.0.0.1:4000`, PM2 `avanflix-work-tracker`) • PostgreSQL 15 (`avanflix_work_tracker`) • Prisma ORM `7.10.1` (`@prisma/adapter-pg`) • Next.js `16.2.10` • Cloudflare R2  
**Overall Phase 3.4A Verdict:** **CONDITIONALLY BLOCKED — Workspace lacks Hostinger PG 15 network path & credentials (`.env.local` still points to Supabase); MongoDB source data & local Prisma schema/SQL are audited and ready once Hostinger DB preflight SQL passes on the VPS.**

> [!IMPORTANT]
> Per Phase 3.4A safety rules, **zero** database migrations were applied, **zero** records were imported or modified in PostgreSQL or MongoDB, **zero** Cloudflare R2 objects were touched, and no Docker, Nginx, PM2, or Git state was altered.

---

## 1. Executive Preflight Summary

| Preflight Area | Status | Key Findings |
|:---|:---:|:---|
| **1. Hostinger PG 15 Environment & Connectivity** | **BLOCKED (Env / Network)** | Local workspace has no `.env`; [`.env.local`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/.env.local) still holds legacy **Supabase** `DATABASE_URL` / `DIRECT_URL` (`postgres.<ref>`, DB `postgres`, ports `6543`/`5432`). No Hostinger VPS SSH tunnel or private Docker `172.16.1.3:5432` route exists from this Windows workstation. Local port `5432` is a separate Windows `postgres` service, not Hostinger PG 15. |
| **2. Community OTT Isolation Verification** | **PARTIAL (Static Clean / Remote Pending)** | Codebase & Prisma config contain zero references to Community OTT DBs/roles; [`.env.example`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/.env.example) restricts target DB to `avanflix_work_tracker` with scoped `avanflix_app` / `avanflix_migrator`. Runtime PostgreSQL catalog verification (`pg_database`, role grants) must run on the Hostinger VPS (read-only SQL pack provided in Section 3.3). |
| **3. Prisma Schema & Baseline SQL Review** | **READY** | `npx prisma validate` passed. Exact 1:1 parity across **31 enums**, **37 tables**, **17 unique indexes** (including **3 custom partial unique indexes**), **85 indexes**, **73 foreign keys**, **4 `CHECK` constraints**, and **0 destructive statements**. All 6 raw SQL sites match `migration.sql` column/table identifiers. |
| **4. MongoDB Source Data & ETL Readiness** | **READY (With 4 Explicit ETL Rules)** | Live read-only scan of MongoDB `employee-tracker` found **28 collections** (`25` active Mongoose models + `3` empty legacy collections `sessions`, `videos`, `webhookevents`), **376 primary documents**, **0 orphan FKs**, and **4 concrete normalization edge cases** (`Conversation.participants` duplicate entry, `User.availability: null`, `65/82` legacy `WorkLog` missing `dateKey`/`source`, and Mongoose vs Prisma field-name differences). |
| **5. Backup & Restoration Readiness** | **GAP IDENTIFIED** | Cloudflare R2 dev credentials are present (`R2_ENDPOINT_URL`), **however** `scripts/` contains zero backup/restore scripts, pre-migration snapshot evidence is not yet recorded on Hostinger, and `CRON_SECRET` / `TRUST_PROXY` are missing from `.env.local`. |
| **6. Live PostgreSQL Integration Tests** | **MISSING (0 / 7 Real DB)** | Existing `vitest run` (`17` files, `104` tests) passes cleanly via mocked `@/lib/prisma` or pure Zod/RBAC assertions; **zero** tests execute live SQL against PostgreSQL 15. Section 7 defines the exact missing live integration suite. |

---

## 2. Environment Configuration & Runtime Tooling Audit

Inspection of the workspace root (keys and URI shapes only; zero secrets inspected or printed):

- **Present `.env*` files:** `.env.example` (updated for Hostinger PG 15) and `.env.local` (still timestamped to Supabase Phase 2.1; **`.env` does not exist**).
- **Database URIs in `.env.local`:**
  - `MONGODB_URI`: `mongodb+srv:` targeting `/employee-tracker` (**active source verified reachable**).
  - `DATABASE_URL` & `DIRECT_URL`: **stale Supabase URI** (`postgresql:`, DB `/postgres`, ports `6543` and `5432`) — intentionally **NOT** queried during Phase 3.4A to prevent inspecting the superseded Supabase database instead of Hostinger `avanflix_work_tracker`.
- **Missing Production Keys in `.env.local`:**
  - `CRON_SECRET` — **MISSING** (required for Hostinger `/api/system/reconcile` cron).
  - `TRUST_PROXY` — **MISSING** (required for `lib/rateLimit.ts` and `loginActivityService.ts` behind Nginx).
  - `PG_POOL_MAX` — unset locally (defaults to `10` in [lib/prisma.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/prisma.ts#L12-L17)).
  - `AUTH_URL` / `NEXTAUTH_URL` — set to local dev URL (21 chars), must target `https://work-tracker.avanflix.com` behind Nginx port `4000` on Hostinger.
  - `R2_ENDPOINT_URL` is set (`lib/storage.ts` and `app/api/work-logs/attachments/route.ts` support both `R2_ENDPOINT` and `R2_ENDPOINT_URL`).
- **`prisma.config.ts` Dotenv Precedence Note:**
  - [prisma.config.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma.config.ts#L1-L6) executes `import "dotenv/config"` (`.env`) followed by `config({ path: ".env.local" })` without `{ override: true }`. On Hostinger where `.env` exists (and `.env.local` should not coexist or must match), `.env` takes precedence cleanly; on a dev host with `.env.local` pointing to Supabase, `prisma migrate deploy` must not be run without first replacing `.env.local` / supplying Hostinger `.env`.
- **Node.js Runtime Note:** Local workstation runs **Node.js `v26.5.0`**; Hostinger production VPS should pin **Node.js `22.x` LTS** (or `>=20.18 LTS`) under PM2 `fork` mode (`instances: 1`, `PORT=4000`).

---

## 3. Hostinger PostgreSQL State & Community OTT Isolation Preflight

### 3.1 Why Remote PG 15 Queries Were Blocked from This Workspace
1. Hostinger PostgreSQL 15 runs inside a private Docker network (`172.16.1.3:5432` per architecture specification) on the Hostinger Ubuntu VPS, which has no direct public route or SSH tunnel from this Windows machine (`~/.ssh/config` contains only `github-handngo`; `psql` is not installed locally; `docker` daemon is stopped; local `127.0.0.1:5432` belongs to a standalone Windows `postgres.exe` process).
2. Because `.env.local` still points to Supabase, executing `prisma` or `pg` queries from this workspace could **only** hit Supabase or local Windows PostgreSQL — neither of which is the target Hostinger `avanflix_work_tracker` database.

### 3.2 Static Isolation Verification (Workspace Verified)
- Inspected [`prisma.config.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma.config.ts), [`lib/prisma.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/prisma.ts), [`prisma/schema.prisma`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma/schema.prisma), and [`.env.example`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/.env.example):
  - **Zero** hardcoded IP addresses, passwords, or Community OTT database/role names exist anywhere in source code.
  - Database access is scoped strictly to `avanflix_work_tracker`, runtime user `avanflix_app`, and migration user `avanflix_migrator`.

### 3.3 Mandatory Read-Only SQL Gate on Hostinger VPS (Before Phase 3.4B)
Before running `npx prisma migrate deploy`, execute the following **read-only** queries inside the Hostinger VPS against `avanflix_work_tracker` (`172.16.1.3:5432`) and record their output:

```sql
-- 1. Confirm version, target database, and UTC timezone
SELECT version(), current_database(), current_user, current_setting('timezone') AS session_tz;
SELECT datname, datdba::regrole AS owner, encoding, datcollate
FROM pg_database
WHERE datistemplate = false
ORDER BY datname;

-- 2. Confirm ZERO privileges for avanflix_app / avanflix_migrator on any other DB (Community OTT isolation)
SELECT datname,
       has_database_privilege('avanflix_app', datname, 'CONNECT') AS app_connect,
       has_database_privilege('avanflix_migrator', datname, 'CONNECT') AS migrator_connect
FROM pg_database
WHERE datistemplate = false;

-- 3. Confirm avanflix_app has NO superuser/createdb/bypassrls privileges
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, rolconnlimit
FROM pg_roles
WHERE rolname IN ('avanflix_app', 'avanflix_migrator');

-- 4. Confirm avanflix_work_tracker is completely clean (0 user tables, 0 enums, 0 _prisma_migrations)
SELECT table_schema, table_name, table_type
FROM information_schema.tables
WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
ORDER BY table_schema, table_name;

SELECT n.nspname AS schema, t.typname AS enum_name
FROM pg_type t
JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE t.typtype = 'e' AND n.nspname NOT IN ('pg_catalog', 'information_schema');

-- 5. Confirm cluster connection headroom alongside Community OTT
SHOW max_connections;
SELECT datname, count(*) AS active_conns
FROM pg_stat_activity
GROUP BY datname
ORDER BY active_conns DESC;

-- 6. Verify core PG 15 built-in UUID generator & UTC config
SELECT gen_random_uuid(), pg_catalog.timezone('UTC', now()) AS utc_now;
```

**Pass Criteria:**
- `current_database()` = `avanflix_work_tracker`, `version()` = PostgreSQL `15.x`.
- Both `avanflix_app` and `avanflix_migrator` have `CONNECT = false` on all Community OTT databases, and `rolsuper = false`.
- `information_schema.tables` in `public` returns `0` rows (empty target DB, no `_prisma_migrations` conflict).
- `max_connections` minus sum(`active_conns`) provides $\ge 25$ free slots (`PG_POOL_MAX=10` for Next.js + `pgAdmin` + migration/dump headroom).
- Database default timezone set to `UTC` (`ALTER DATABASE avanflix_work_tracker SET timezone TO 'UTC';` if `session_tz` is not `UTC`).

---

## 4. Prisma Schema & Baseline Migration SQL Audit

### 4.1 Schema Validation & Object Counts
Command executed: `npx prisma validate` $\rightarrow$ **PASSED** (`The schema at prisma\schema.prisma is valid`).

Verified exact parity between [`prisma/schema.prisma`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma/schema.prisma) and [`prisma/migrations/20261211000000_init_postgresql_schema/migration.sql`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma/migrations/20261211000000_init_postgresql_schema/migration.sql):

| Object Category | `schema.prisma` | `migration.sql` | Notes |
|:---|:---:|:---:|:---|
| **Enums (`CREATE TYPE ...`)** | `31` | `31` | Includes `Attendance*`, `CorrectionRequestStatus`, `WorkLogSource`, `NotificationType` with all 4 correction/auto-leave types. |
| **Tables (`CREATE TABLE ...`)** | `37` | `37` | 25 primary domain models + 12 normalized child/join tables (`shoot_log_items`, `task_timeline_entries`, `task_delay_submissions`, `task_pending_updates`, `work_log_tasks`, `work_log_activities`, `conversation_participants`, `message_read_receipts`, `call_participants`, `meeting_participants`, `work_log_correction_tasks`, `work_log_correction_activities`). |
| **Unique Indexes** | `14` schema + `3` custom SQL | `17` | Custom PG 15 partial unique indexes: `conversations_isGlobal_true_key`, `work_log_correction_requests_pending_uniq`, `calls_active_meeting_uniq`. |
| **Standard Indexes** | `85` | `85` | Covers FK lookups, IST `dateKey` filters, `(employeeId, lastUpdatedAt DESC)` and `(userId, loginAt DESC)` supporting `DISTINCT ON`. |
| **Foreign Keys (`ALTER TABLE ...`)** | `73` | `73` | `TaskTimelineEntry.authorId`, `AttendanceAuditLog.actorId`, and `LoginActivity.userId` are all nullable with `ON DELETE SET NULL`. |
| **SQL `CHECK` Constraints** | `—` | `4` | `equipment_totalQuantity_check`, `shoot_log_items_quantity_check`, `tasks_completionPercent_check`, `work_logs_progress_check`. |
| **Destructive DDL (`DROP`/`TRUNCATE`/`DELETE`)** | `—` | **`0`** | Verified zero destructive statements in `migration.sql`. |

### 4.2 Raw SQL & PostgreSQL 15 Compatibility Verification
Inspected all **6** raw SQL call sites across the migrated Prisma DAL against `migration.sql` identifiers:
1. [`lib/distributedLock.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/distributedLock.ts#L40-L87): Atomic `INSERT INTO "system_locks" ... ON CONFLICT ("key") DO UPDATE ... WHERE ... RETURNING "lockedBy"` using PG 15 built-in `gen_random_uuid()` and exact quoted columns.
2. [`services/chatService.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/chatService.ts#L318-L324): `INSERT INTO "message_read_receipts" ... ON CONFLICT ("messageId", "userId") DO NOTHING` with explicit `${userId}::uuid` and `${conversationId}::uuid`.
3. [`services/loginActivityService.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/loginActivityService.ts#L211-L219): `SELECT DISTINCT ON ("userId") ... FROM "login_activities" WHERE "userId" IN (...) ORDER BY "userId", "loginAt" DESC`.
4. [`services/shootLogService.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/shootLogService.ts#L76-L83): `SELECT "id", "name", "category", "totalQuantity" FROM "equipment" WHERE "id" IN (...) ORDER BY "id" ASC FOR UPDATE` (deterministic deadlock-free row locking order).
5. [`services/workLogServices.ts`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/workLogServices.ts#L289-L323): `SELECT DISTINCT ON ("employeeId") "id" FROM "work_logs" WHERE ... ORDER BY "employeeId", "date" DESC, "lastUpdatedAt" DESC, "submittedAt" DESC, "updatedAt" DESC`.

### 4.3 Subtle Schema Notes to Preserve During Operations
- **No `TIMESTAMPTZ` in `migration.sql`:** All timestamp columns are `TIMESTAMP(3)` (timestamp without time zone). Therefore, enforcing `timezone = 'UTC'` on the `avanflix_work_tracker` database (and in session connections) is **mandatory** so server instants round-trip identically into `lib/timezone.ts` (`Asia/Kolkata`).
- **Circular Nullable Reference (`WorkLog` $\leftrightarrow$ `WorkLogCorrectionRequest`):** `work_logs.correctionRequestId` (`@unique`) and `work_log_correction_requests.createdWorkLogId` (`@unique`) form a mutual pair; ETL must load `work_log_correction_requests` with `"createdWorkLogId" = NULL` in Tier 4, load `work_logs` in Tier 5, and backfill `"createdWorkLogId"` in Tier 6.

---

## 5. MongoDB Source Data & ETL Readiness Inspection (Live Read-Only Audit)

Executed read-only queries against MongoDB `employee-tracker` (`MONGODB_URI` from `.env.local`). Zero records modified; zero PII or secrets output.

### 5.1 Live Collection Inventory (`28` Collections Found)

| MongoDB Collection | Count | Target PostgreSQL Table(s) | ETL Status / Disposition |
|:---|---:|:---|:---|
| `appsettings` | `1` | `app_settings` | Populate Tier 2 (`key = 'global'`) |
| `users` | `14` | `users` | **Has `null` values in `availability` -> coalesce `'AVAILABLE'`** |
| `holidays` | `2` | `holidays` | Clean (`0` orphan `createdBy`) |
| `equipment` | `25` | `equipment` | Clean (`0` orphan `createdBy`, all `totalQuantity >= 1`) |
| `systemlocks` | `3` | `system_locks` | Ephemeral locks (safe to skip or upsert with active TTL check) |
| `conversations` | `1` | `conversations`, `conversation_participants` | **1 global conversation; `15` raw participants for `14` unique users -> MUST DEDUP!** |
| `tasks` | `43` | `tasks`, `task_timeline_entries` (`143`), `task_delay_submissions` (`1`), `task_pending_updates` (`3`) | Clean (`26` timeline entries have `author: null` -> supported by nullable `authorId`) |
| `taskupdates` | `30` | `task_updates` | Clean (`0` orphan `task`/`updatedBy`) |
| `shootlogs` | `3` | `shoot_logs`, `shoot_log_items` (`8`) | Clean (`0` orphan `takenBy` or `equipment`, all `qty >= 1`) |
| `worklogs` | `82` | `work_logs`, `work_log_tasks` (`5`), `work_log_activities` (`6`) | **`65/82` missing `dateKey` & `source` -> backfill IST `dateKey` (`0` collisions!)** |
| `worklogcorrectionrequests` | `4` | `work_log_correction_requests`, `work_log_correction_tasks` (`1`), `work_log_correction_activities` (`0`) | `2 PENDING`, `2 APPROVED` (`2` set `createdWorkLog`); `0` duplicate pending |
| `attendances` | `23` | `attendances` | Clean (`0` dup `(employee, dateKey)`, `20` `workLog`, `2` `correctionRequest`) |
| `attendanceauditlogs` | `23` | `attendance_audit_logs` | Clean (all `23` have `actor: null` -> supported by nullable `actorId`) |
| `loginactivities` | `80` | `login_activities` | Clean (`0` orphan `user`; `device` $\in \{desktop, mobile\}$) |
| `notifications` | `96` | `notifications` | Clean (`0` orphan `recipient`, `0` empty/dup `dedupeKey`) |
| `clients`, `departments`, `deliveryevents`, `leaverequests`, `transferrequests`, `messages`, `calls`, `callsignals`, `meetings`, `passwordresetotps` | `0` each | Corresponding 10 tables | Empty in source (`0` docs; schema ready) |
| `sessions`, `videos`, `webhookevents` | `0` each | *(None — legacy unused)* | Legacy artifacts outside the 25 Mongoose models; **exclude from ETL** |
| **Total Source Records** | **376 primary** (+ **165 child/join rows**) | **37 PG tables** | **~541 total PostgreSQL rows** |

### 5.2 Four Concrete Source Edge Cases Discovered for Phase 3.4B ETL Script

1. **Duplicate Participant in Global Conversation (`Conversation.participants[]`):**
   - MongoDB global conversation holds **`15` array items** referencing only **`14` unique users** (`1` duplicate `userId`).
   - **Action for ETL:** Deduplicate participant ObjectIds per conversation (`new Set(...)`) before inserting into `conversation_participants` composite PK `("conversationId", "userId")`.
2. **Legacy `null` in Non-Nullable PostgreSQL Column (`User.availability`):**
   - `db.collection("users").distinct("availability")` returned `[null, "AVAILABLE"]`, whereas PostgreSQL `"users"."availability"` is `NOT NULL DEFAULT 'AVAILABLE'`. `1` user also has `joiningDate: null` (nullable in PG, safe).
   - **Action for ETL:** Explicitly coalesce defaults on `users`: `availability ?? "AVAILABLE"`, `availabilityStatus ?? "ACTIVE"`, `role ?? "EMPLOYEE"`, `isActive ?? true`, `whatsappOptIn ?? true`.
3. **Pre-`1b33f34` WorkLogs Missing `dateKey` & `source` (`65 / 82` documents):**
   - `65` historical worklogs predate the `1b33f34` attendance schema update and lack `dateKey` and `source`.
   - Verified preflight computation using `getISTDateKey(doc.date)` (`Asia/Kolkata`) across all `82` documents produces **`0` `(employeeId, dateKey)` collisions** and **`0` `(employeeId, date)` collisions**.
   - **Action for ETL:** Backfill `dateKey = getISTDateKey(doc.date)`, `source = doc.source ?? "MANUAL"`, and `lastUpdatedAt = doc.lastUpdatedAt ?? doc.submittedAt ?? doc.updatedAt`.
4. **Mongoose vs. PostgreSQL Foreign Key Field Names:**
   - Source MongoDB documents store un-suffixed field names (`WorkLog.correctionRequest`, `WorkLogCorrectionRequest.createdWorkLog`, `AttendanceAuditLog.attendance`/`actor`/`workLog`/`correctionRequest`, `Attendance.workLog`/`correctionRequest`, `LoginActivity.user`) while Prisma/SQL columns end in `Id`. ETL mappers must read the **exact Mongoose property names** verified in `models/*.ts` and confirmed live above.

### 5.3 Enum & `CHECK` Domain Validation Result
All live distinct values across `users`, `tasks`, `worklogs`, `attendances`, `attendanceauditlogs`, `worklogcorrectionrequests`, `notifications`, `loginactivities`, `equipment`, `shootlogs`, and `holidays` fall strictly inside the 31 Prisma enum definitions, with **0** `CHECK` violations (`badTaskPct = 0`, `badWlProg = 0`, `badShootQty = 0`).

---

## 6. Backup & Restoration Readiness Assessment

| Control | Current State in Repo / Env | Preflight Assessment & Required Action |
|:---|:---|:---|
| **MongoDB Pre-Cutover Snapshot** | Not automated in `scripts/` | **REQUIRED BEFORE PHASE 3.4B ETL:** Run `mongodump --archive=... --gzip` against `employee-tracker` before any migration test/cutover and retain for 30 days. |
| **PostgreSQL Backup / Restore Scripts** | **MISSING** (`scripts/` has only `capture-phase1-screenshots.ts`, `seed-super-admin.ts`, `verify-all-viewports.ts`) | **GAP:** Create automated `pg_dump -Fc` script (`02:30 IST` cron after `00:05 IST` `/api/system/reconcile`) + encrypted off-site upload + automated `pg_restore` count verification drill (targeting a scratch DB, never production or Community OTT). |
| **Cloudflare R2 Storage Config** | Present (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT_URL`, `R2_REGION`), `0` stored correction attachments in MongoDB today | Confirm R2 CORS rules allow `https://work-tracker.avanflix.com` and maintain a separate private R2 bucket (or dedicated prefix/IAM isolation) for encrypted `pg_dump` archives. |
| **ETL Manifest / Reverse Rollback Map** | Not built yet | Phase 3.4B ETL script must write an append-only UUIDv5 $\leftrightarrow$ ObjectId mapping manifest (no secrets) to enable lossless delta rollback if emergency rollback is triggered after cutover. |

---

## 7. Missing Live PostgreSQL Integration Tests

Inspection of all `20` test files under `tests/` (`10` unit, `7` integration, `3` Playwright E2E) confirms:
- Existing `npm test` (`17` suites, `104` assertions) runs offline using **`vi.mock("@/lib/prisma")`** (`tests/unit/prismaServices.test.ts`, `reconciliation.test.ts`, `loginActivity.test.ts`, `workLogAttendanceAndCorrection.test.ts`, `equipment_distributed_concurrency.test.ts`) or pure Zod/RBAC assertions (`api_auth_and_rbac.test.ts`, `employee_crud.test.ts`, `task_workflow.test.ts`, `work_log_and_mou.test.ts`, `reconcile_and_cron.test.ts`, `sse_and_rate_limiting.test.ts`).
- **Currently Missing:** **0 integration tests execute actual SQL against a live PostgreSQL 15 instance.**

Before production cutover on Hostinger (executed in Phase 3.4B against a dedicated test/staging PostgreSQL database — **never** production or Community OTT):

1. **Custom Partial Unique Index Enforcement (`psql` / Prisma PG 15):**
   - `conversations_isGlobal_true_key`: inserting two `isGlobal = true` conversations fails with PostgreSQL `23505` / Prisma `P2002`, while multiple `isGlobal = false` conversations succeed.
   - `work_log_correction_requests_pending_uniq`: second `PENDING` correction for same `(employeeId, dateKey)` throws `P2002`, while a new `PENDING` request after `REJECTED`/`CANCELLED` succeeds.
   - `calls_active_meeting_uniq`: concurrent active call room creation for the same `meetingId` throws `P2002` safely and returns the active room.
2. **PostgreSQL Row-Level Locking & Distributed Lock Races:**
   - `lib/distributedLock.ts`: concurrent callers executing `INSERT ... ON CONFLICT ("key") DO UPDATE ... WHERE "lockedUntil" <= now RETURNING "lockedBy"` allow exactly 1 winner until TTL expiry/release.
   - `services/shootLogService.ts`: concurrent parallel `Promise.all` equipment checkouts using `SELECT ... FOR UPDATE` prevent double-booking stock below `0`.
3. **Raw SQL & PostgreSQL-Specific Query Semantics:**
   - `services/workLogServices.ts`: `SELECT DISTINCT ON ("employeeId")` with IST `dateKey` filter, multiple worklogs, and hydrated `activities` / `tasks`.
   - `services/loginActivityService.ts`: `SELECT DISTINCT ON ("userId")` + `groupBy` count accuracy with IST boundary filters.
   - `services/chatService.ts`: `$executeRaw ... ON CONFLICT ("messageId", "userId") DO NOTHING` idempotency + 1:1 `DIRECT` conversation exact-pair matching + `message.groupBy` unread batch counts.
4. **ACID Multi-Table Transactions & Rollback Verification:**
   - `services/correctionRequestService.ts`: forced mid-transaction error after `WorkLog` insert rolls back `Attendance`, `AttendanceAuditLog`, and `WorkLogCorrectionRequest.status` cleanly.
   - `services/reconciliationService.ts`: system overdue task marking inserts `TaskTimelineEntry` with `authorId = NULL`; `cleanupExpiredEphemeralRecords()` removes expired `password_reset_otps` and old `call_signals`.
5. **Auth Stale Cookie / `22P02` Guard:**
   - Querying services or session callbacks with legacy 24-character MongoDB ObjectIds returns empty/`401` rather than crashing PostgreSQL with `22P02 invalid input syntax for type uuid`.

---

## 8. Pre-3.4B Go / No-Go Checklist

**Phase 3.4B (Applying schema + writing/dry-running ETL) is BLOCKED until:**
1. Owner provides/verifies Hostinger VPS access or executes Section 3.3 read-only SQL queries confirming `avanflix_work_tracker` PG 15 health, UTC timezone, empty `public` schema, `max_connections` headroom, and complete isolation from Community OTT databases.
2. `.env` / test `.env.local` on the execution host is updated from legacy Supabase credentials to valid `postgresql://avanflix_migrator:...@...` / `postgresql://avanflix_app:...@...` credentials (plus `CRON_SECRET` and `TRUST_PROXY="true"`), with no credentials committed to Git.
3. Pre-migration `mongodump` backup of `employee-tracker` is captured before the Phase 3.4B ETL dry run/import.

---

**STOP CONDITION HONORED:** Phase 3.4A read-only preflight completed and documented. Awaiting explicit owner confirmation of Hostinger PG 15 preflight results (Section 3.3) before starting Phase 3.4B.
