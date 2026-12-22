# AVANFlix Work Tracker — Phase 3.1
# PostgreSQL Migration Continuation Plan (Hostinger VPS / PostgreSQL 15 Docker)

**Document ID:** `AVANFLIX-P3-1-CONTINUATION-PLAN`  
**Date:** December 11, 2026  
**Repository:** `https://github.com/domainsafx/afx_work_tracker`  
**Target Architecture:** Hostinger Ubuntu VPS • Next.js `16.2.10` on `127.0.0.1:4000` (`PM2: avanflix-work-tracker`) • Nginx (`work-tracker.avanflix.com`) • Existing PostgreSQL 15 Docker Server (new dedicated DB: `avanflix_work_tracker`) • Prisma ORM `7.10.1` • Cloudflare R2

> [!IMPORTANT]
> **Strict Continuation Gate:** This document establishes the exact technical continuation plan from the completed Phase 2.1–2.4 and Phase 3.0 work. No application source files, schemas, migrations, Docker containers, or databases have been modified in preparing this plan.

---

## 1. Repository State & Current Migration Completion Status

### 1.1 Git Branch, Commit & Working Tree Audit
- **Branch:** `main` (tracking `origin/main`)
- **Latest Commit (`HEAD`):** `8e11768` — `admin dashboard changes` (Dec 7, 2026; UI toggle edit in [AdminOverview.tsx](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/components/dashboard/AdminOverview.tsx))
- **Prior Feature Commit:** `1b33f34` — `feat: implement daily worklogs, automatic leave and correction workflow` (41 files changed; introduced major DB schema & service additions after Phase 2.4)
- **Schema Baseline Commit When Prisma Schema Was Last Authored:** `12758cc` — `feat: add employee login activity tracking`
- **Uncommitted Local Workspace Items (Must Be Preserved):**
  - **Phase 2.1–2.4 Foundation:** [package.json](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/package.json), `package-lock.json`, [prisma.config.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma.config.ts), [prisma/schema.prisma](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma/schema.prisma), [migration.sql](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma/migrations/20261126000000_init_postgresql_schema/migration.sql), [lib/prisma.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/prisma.ts), [lib/storage.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/storage.ts), `generated/prisma/` (ignored in [`.gitignore`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/.gitignore#L54)), `.env.example`, `tests/unit/storageService.test.ts`, and `PHASE_0`–`PHASE_2_4` reports.
  - **Phase 1 Mobile UI Polish & `proxy.ts` Auth Fix:** Modified layout/navbar/dialog/table components and `/api/auth` exclusion in [proxy.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/proxy.ts).
  - **Phase 3.0 Reassessment Docs:** 8 reports under `docs/implementation/hostinger-postgresql/`.

### 1.2 Completion Matrix by Phase

| Migration Track | Completion | What Exists Today | What Remains |
|:---|:---:|:---|:---|
| **Prisma 7 & Driver Setup** | **~80%** | `prisma@7.10.1`, `@prisma/client@7.10.1`, `@prisma/adapter-pg@7.10.1`, `pg@8.23.1`, `@types/pg`, `prisma.config.ts`, `lib/prisma.ts` | Remove Supabase wording/assumptions, unconditionally cache `_prismaPgPool` in production, support PostgreSQL 15 Docker host URI cleanly. |
| **PostgreSQL Schema (`schema.prisma` & DDL)** | **~75%** | 31 tables & 25 enums matching `12758cc` baseline | **Reconcile 3 new operational models + 3 child/join tables, `User.endDate`, `WorkLog` IST/activity columns, `Notification` updates, `TaskTimelineEntry.authorId` nullability fix, and partial unique indexes.** |
| **Cloudflare R2 Storage Layer** | **~90%** | `lib/storage.ts` + zero-dep SigV4 `app/api/work-logs/attachments/route.ts` | Align presigned helper usage if desired; verify CORS for `https://work-tracker.avanflix.com`. Zero Supabase coupling. |
| **Database Infrastructure (`avanflix_work_tracker`)** | **0% (Target Changed)** | PG 15 Docker already exists on Hostinger VPS (for Community OTT) | Provision isolated `avanflix_work_tracker` DB + least-privilege roles inside existing PG 15 without touching Community OTT. |
| **Data Access Layer (Services, Routes, Auth)** | **0%** | All 20 services + 11 direct routes + `lib/auth.ts` still use Mongoose (`lib/db.ts`) | Rewrite all database consumers to Prisma 7 while preserving API DTO shapes and tests. |
| **ETL Migration & Production Cutover** | **0%** | UUIDv5 blueprint documented | Build idempotent ETL script, dry-run on Hostinger staging DB, verify counts/checksums, execute cutover on port `4000` (`PM2`). |

---

## 2. Schema Reconciliation: Missing Prisma Models, Fields & Fixes

Between `12758cc` (when Phase 2.2/2.4 `schema.prisma` was designed) and `HEAD` (`8e11768`), commit `1b33f34` expanded the live MongoDB schema from **22 models to 25 models**. The target PostgreSQL schema must expand from **31 tables to 38 relational tables** (25 primary + 13 normalized child/join tables).

### 2.1 Completely Missing Models (Add to `prisma/schema.prisma`)

| Model / Table | Key Columns & Types Required | Constraints & Foreign Keys |
|:---|:---|:---|
| **`Attendance` (`attendances`)** | `id` (`Uuid`), `employeeId` (`Uuid`), `employeeName`, `employeeCode?`, `department?`, `date` (`Timestamptz(3)`), `dateKey` (`VarChar(10)` IST `YYYY-MM-DD`), `status` (`AttendanceStatus`: `PRESENT \| LEAVE`), `source` (`AttendanceSource`: `WORKLOG_SUBMISSION \| AUTO_WORKLOG_MISSING \| APPROVED_LEAVE_REQUEST \| CORRECTION_APPROVAL`), `workLogId?`, `leaveRequestId?`, `correctionRequestId?`, `approvedById?`, `approvedByName?`, `markedAt`, `notes?`, `createdAt`, `updatedAt` | `@@unique([employeeId, dateKey])`, `@@index([dateKey, status])`, `@@index([department, dateKey])`. FKs: `employee` (`Restrict` / `Cascade` matching policy), `approvedBy`, `workLog`, `leaveRequest`, `correctionRequest`. |
| **`AttendanceAuditLog` (`attendance_audit_logs`)** | `id` (`Uuid`), `attendanceId?`, `employeeId` (`Uuid`), `employeeName`, `date`, `dateKey` (`VarChar(10)`), `actorId?` (`Uuid` — **nullable** for `"SYSTEM"`), `actorName`, `actorRole` (`AttendanceActorRole`: `SYSTEM \| SUPER_ADMIN \| ADMIN \| EMPLOYEE`), `action` (`AttendanceAuditAction`: `AUTO_MARKED_LEAVE \| WORKLOG_PRESENT \| LEAVE_APPROVED \| CORRECTION_APPROVED \| CORRECTION_REJECTED`), `source`, `previousStatus`, `newStatus`, `reason`, `correctionRequestId?`, `workLogId?`, `occurredAt`, `createdAt` (immutable, no `updatedAt`) | `@@index([employeeId, dateKey, occurredAt])`, `@@index([dateKey, action])`, `@@index([attendanceId])`. FKs with `onDelete: SetNull` on `actorId`/`attendanceId`/`correctionRequestId`/`workLogId` to guarantee **immutable audit retention**. |
| **`WorkLogCorrectionRequest` (`work_log_correction_requests`)** | `id` (`Uuid`), `employeeId` (`Uuid`), `employeeName`, `employeeCode?`, `employeeRole` (`UserRole`), `department?`, `date`, `dateKey` (`VarChar(10)`), `reason`, `workPerformed`, `taskReferenceText?`, flattened attachment columns (`attachmentKey?`, `attachmentUrl?`, `attachmentFilename?`, `attachmentContentType?`, `attachmentSize?`), `attendanceStatusAtRequest` (default `"LEAVE"`), `status` (`CorrectionRequestStatus`: `PENDING \| APPROVED \| REJECTED \| CANCELLED`), `submittedAt`, `reviewedById?`, `reviewedByName?`, `reviewedAt?`, `reviewRemarks?`, `createdWorkLogId?`, `createdAt`, `updatedAt` | `@@index([status, submittedAt(sort: Desc)])`, `@@index([employeeId, submittedAt(sort: Desc)])`. **Required partial unique index in SQL:** `CREATE UNIQUE INDEX ... ON "work_log_correction_requests"("employeeId", "dateKey") WHERE "status" = 'PENDING';`. |
| **`WorkLogCorrectionActivity` (`work_log_correction_activities`)** | `id` (`Uuid`), `correctionRequestId` (`Uuid`), `title`, `description?`, `taskId?` (`Uuid`), `status` (`WorkLogStatus` default `COMPLETED`), `durationMinutes` (`Int?`), `sortOrder` (`Int` default `0`) | Replaces embedded `WorkLogCorrectionRequest.activities[]`. Cascade on request delete; `SetNull` if optional `Task` deleted. |
| **`WorkLogCorrectionTask` (`work_log_correction_tasks`)** | `correctionRequestId` (`Uuid`), `taskId` (`Uuid`) | Composite PK `@@id([correctionRequestId, taskId])`. Replaces `WorkLogCorrectionRequest.tasks: ObjectId[]`. |
| **`WorkLogActivity` (`work_log_activities`)** | `id` (`Uuid`), `workLogId` (`Uuid`), `title`, `description?`, `taskId?` (`Uuid`), `status` (`WorkLogStatus` default `COMPLETED`), `durationMinutes` (`Int?`), `sortOrder` (`Int` default `0`) | Replaces embedded `WorkLog.activities[]` array (`models/WorkLog.ts:46-73`). Cascade on `WorkLog` delete; `SetNull` on `Task`. |

### 2.2 Missing Fields, Enums & Relationship Fixes on Existing Models

| Target Model | Missing / Broken Item | Required Change in `prisma/schema.prisma` / `migration.sql` |
|:---|:---|:---|
| **`User` (`users`)** | Missing `endDate` (`models/User.ts:69-72`) | Add `endDate DateTime?` (checked by `attendanceService` & `correctionRequestService` in IST). |
| **`WorkLog` (`work_logs`)** | Missing 4 fields + 2 indexes (`models/WorkLog.ts:21-44, 179-190`) | Add `dateKey String? @db.VarChar(10)`, `source WorkLogSource @default(MANUAL)` (`MANUAL \| CORRECTION_REQUEST`), `correctionRequestId String? @unique @db.Uuid` (nullable 1:1 back-link or indexed FK), `lastUpdatedAt DateTime @default(now())`, `@@unique([employeeId, dateKey])` (PG allows multiple `NULL`s automatically), `@@index([lastUpdatedAt(sort: Desc)])`, and `activities WorkLogActivity[]`. |
| **`Notification` (`notifications`)** | Missing `dedupeKey` & 4 enum values (`models/Notification.ts:26-35`) | Add `dedupeKey String? @unique` and enum values `AUTO_LEAVE_MARKED`, `WORKLOG_CORRECTION_SUBMITTED`, `WORKLOG_CORRECTION_APPROVED`, `WORKLOG_CORRECTION_REJECTED` to `NotificationType`. |
| **`TaskTimelineEntry` (`task_timeline_entries`)** | **`authorId` is `NOT NULL` -> Runtime Crash Blocker** (`services/reconciliationService.ts:79`) | Change `authorId String? @db.Uuid` with `onDelete: SetNull` because automated overdue-task reconciliation inserts `author: null, authorName: "System"`. |
| **`Conversation` (`conversations`)** | **Missing Partial Unique Index in `migration.sql`** (`models/Conversation.ts:30-33`) | Manually add `CREATE UNIQUE INDEX "conversations_isGlobal_true_key" ON "conversations"("isGlobal") WHERE "isGlobal" = true;` in SQL migration. |
| **`LoginActivity` (`login_activities`)** | Audit retention policy on user delete (`schema.prisma:841`) | Change `userId` to `String? @db.Uuid` + `onDelete: SetNull` so login telemetry (`userName`, `userEmail`, `employeeId`, `department`, `loginAt`, IP/UA) survives hard deletion if ever performed. |
| **`Call` (`calls`)** | Concurrent active call room uniqueness (`callService.ts:64`) | Add partial unique index in SQL: `CREATE UNIQUE INDEX "calls_active_meeting_uniq" ON "calls"("meetingId") WHERE "status" <> 'ENDED' AND "meetingId" IS NOT NULL;`. |
| **Timestamp Precision & TZ** | `TIMESTAMP(3)` vs `TIMESTAMPTZ(3)` mismatch | Standardize date-instant columns or enforce `timezone = 'UTC'` at the `avanflix_work_tracker` database & `avanflix_app` role level so UTC conversion into `Asia/Kolkata` (`lib/timezone.ts`) is deterministic. |

### 2.3 Special Reconciliation Checks Requested
- **Daily Worklogs & One-Day IST Restriction:** Enforced via normalized `dateKey` (`YYYY-MM-DD` in `Asia/Kolkata` from `lib/timezone.ts`), `@@unique([employeeId, date])`, and `@@unique([employeeId, dateKey])`.
- **Automatic Leave & Approvals:** `markAutomaticLeaveForDate` (`attendanceService.ts`) relies on `isISTDayClosed()`, Sunday/Holiday exclusion, `joiningDate`/`endDate` IST bounds, `Attendance` upsert-if-absent (`P2002` catch), `AttendanceAuditLog` immutable inserts, and `Notification.dedupeKey` idempotency. `correctionRequestService.reviewRequest` runs atomically inside `prisma.$transaction()` replacing MongoDB `startSession` + non-replica fallback.
- **Task History:** Preserved identically across `tasks`, `task_updates`, `task_timeline_entries` (with nullable system author), `task_delay_submissions`, and `task_pending_updates`.

---

## 3. Inventory of All Remaining Mongoose Dependencies

While **Mongoose remains active and untouched** until cutover verification, every database consumer below must be ported to Prisma 7:

### 3.1 Core Infrastructure & Auth (`4` files)
1. [lib/db.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/db.ts) — Legacy MongoDB connection cache (preserve until final decommission).
2. [lib/auth.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/auth.ts) — Credentials `User.findOne({ email }).select("+passwordHash")` & `signIn` audit trigger.
3. [lib/distributedLock.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/distributedLock.ts) — `SystemLock` atomic lease (`findOneAndUpdate` + duplicate catch `11000`) -> replace with SQL `INSERT ... ON CONFLICT ("key") DO UPDATE ... WHERE "lockedUntil" <= NOW()` or `pg_try_advisory_lock`.
4. [scripts/seed-super-admin.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/scripts/seed-super-admin.ts) — Bootstraps `SUPER_ADMIN` using `mongoose` (also remove stdout logging of `MONGODB_URI` & plaintext password!).

### 3.2 All 20 Service Modules (`services/*.ts`)
Every database-backed service currently calls `connectDB()`:
- **Simple CRUD / Single-Model (`6`):** `clientService.ts`, `deliveryEventService.ts`, `holidayService.ts`, `settingsService.ts`, `userService.ts`, `meetingService.ts` *(+ notification fan-out & M:N join)*.
- **Medium Relational / Workflow (`7`):** `taskService.ts` (`.populate`, `$regex`, `timeline`, `pendingUpdate`, `delaySubmission`), `transferService.ts` (multi-doc status + task assignee + timeline), `leaveService.ts` (overlapping leave availability recalculation), `notificationService.ts` (`dedupeKey` `11000` -> `P2002` + WhatsApp), `loginActivityService.ts` (3s dedup, `getLoginSummary` aggregation/$lookup rewrite, IST day bounds), `equipmentService.ts` (`ShootLog.aggregate` `$unwind`/`$group` -> `shootLogItem.groupBy`), `reconciliationService.ts` (batch leave/overdue task/attendance updates).
- **High-Complexity Transactional & Aggregation (`6`):**
  1. `workLogServices.ts` — `WorkLog.aggregate` (`$group`/`$first` latest per employee -> PostgreSQL `SELECT DISTINCT ON ("employeeId")`), normalized `activities[]` & `tasks[]`, IST `dateKey` enforcement, auto-present `Attendance` sync.
  2. `attendanceService.ts` — Multi-model daily auto-leave sweep, `WorkLogCorrectionRequest.aggregate` department counts -> SQL `groupBy`.
  3. `correctionRequestService.ts` — ACID `runInTransaction` -> `prisma.$transaction`, `WorkLog` creation + `Attendance` upsert + immutable `AttendanceAuditLog` + deduplicated notifications.
  4. `shootLogService.ts` — Distributed lock + `startSession` checkout -> `prisma.$transaction` + `SELECT ... FOR UPDATE` on `equipment` rows to prevent double-booking stock.
  5. `chatService.ts` — `Conversation.isGlobal`, 1:1 `$all` + `$size: 2` pair lookup, `Message.readBy` (`$addToSet` -> `ON CONFLICT DO NOTHING` on `message_read_receipts`), `Message.aggregate` unread counts -> `NOT EXISTS` / `GROUP BY`.
  6. `callService.ts` — Normalized `call_participants`, `CallSignal` Mixed `JSONB` payload + hourly cleanup replacing TTL index.
- **No DB Access (`1`):** `callEvents.ts` (in-memory Node `EventEmitter` for SSE).

### 3.3 Direct API Route Mongoose Consumers (`11` route files)
These routes bypass services and import `@/models/*` directly (must either migrate to services or Prisma directly):
1. [app/api/auth/forgot-password/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/auth/forgot-password/route.ts) (`User`, `PasswordResetOTP`)
2. [app/api/auth/verify-otp/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/auth/verify-otp/route.ts) (`PasswordResetOTP` — verify `expiresAt > NOW()` explicitly since Postgres has no TTL)
3. [app/api/auth/reset-password/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/auth/reset-password/route.ts) (`User`, `PasswordResetOTP`)
4. [app/api/departments/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/departments/route.ts) (`Department`)
5. [app/api/calls/[roomId]/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/calls/%5BroomId%5D/route.ts) (`User`)
6. [app/api/calls/incoming/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/calls/incoming/route.ts) (`User`)
7. [app/api/chat/conversations/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/chat/conversations/route.ts) (`User`)
8. [app/api/chat/monitor/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/chat/monitor/route.ts) (`User`)
9. [app/api/work-logs/attachments/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/work-logs/attachments/route.ts) (`WorkLogCorrectionRequest` — RBAC ownership lookup for R2 GET presign)

---

## 4. PostgreSQL 15 Compatibility & Hostinger Docker Connectivity Requirements

### 4.1 PostgreSQL 15 Compatibility Verification
Every Prisma 7 feature and SQL pattern required by this application is **100% compatible with PostgreSQL 15**:
- `@prisma/adapter-pg@7.10.1` + `pg@8.23.1` support PostgreSQL 12–17+.
- `UUID` storage (`@db.Uuid`), `gen_random_uuid()` (built-in core function since PG 13, no `pgcrypto`/`uuid-ossp` needed), native `ENUM`s, `TEXT[]`, `JSONB`, `SELECT DISTINCT ON`, `INSERT ... ON CONFLICT`, `SELECT ... FOR UPDATE`, and partial unique indexes (`WHERE ...`) are all standard PostgreSQL 15 capabilities.
- **No Extension Required:** Avoid `pg_cron` inside the shared PG 15 Docker container so container `postgresql.conf` / `shared_preload_libraries` never need modification. Run reconciliation and expired OTP/`CallSignal` pruning via Hostinger Ubuntu `cron` -> Next.js `/api/system/reconcile` (or dedicated cleanup endpoint/command).

### 4.2 Existing PG 15 Docker Co-tenancy & Hostinger Connectivity (`port 4000` <-> Docker PG 15)
Because the existing PostgreSQL 15 Docker container already runs **Community OTT databases**, isolation is paramount:
1. **Dedicated Database & Roles (Zero Impact on Community OTT):**
   - Create isolated database `avanflix_work_tracker`.
   - Create two scoped roles (`avanflix_migrator` owning `avanflix_work_tracker` for Prisma CLI; `avanflix_app` with DML-only `SELECT, INSERT, UPDATE, DELETE` on `avanflix_work_tracker` tables only).
   - **Isolation Rule:** Grant **zero** permissions to `avanflix_*` roles on any Community OTT database, and set timezone per-database (`ALTER DATABASE avanflix_work_tracker SET timezone TO 'UTC';`) rather than editing global Docker `postgresql.conf`.
2. **Docker Port Mapping & Network Path:**
   - **Host-Mapped Loopback (Recommended):** Verify existing Docker container binds `127.0.0.1:5432->5432/tcp` (never `0.0.0.0:5432`). PM2 process `avanflix-work-tracker` on Hostinger Ubuntu (`localhost:4000`) connects over loopback `127.0.0.1:5432`.
   - **Connection Pool Budget Alongside Community OTT:** Set `PG_POOL_MAX="10"` in `avanflix-work-tracker` env; inspect PG 15 `max_connections` (read-only) to confirm headroom for both Community OTT and `avanflix_work_tracker` (`+ pgAdmin`).
3. **PM2 & Nginx (`work-tracker.avanflix.com` -> `127.0.0.1:4000`):**
   - Start Next.js on `PORT=4000` under PM2 **`instances: 1` (`exec_mode: "fork"`)** — mandatory while `services/callEvents.ts` and `lib/rateLimit.ts` keep state in Node memory!
   - Configure Nginx reverse proxy for `https://work-tracker.avanflix.com` -> `http://127.0.0.1:4000` with `proxy_buffering off;` and extended `proxy_read_timeout` for `/api/calls/events` SSE, plus sanitized `X-Real-IP` / `X-Forwarded-For` (`TRUST_PROXY="true"`).
4. **Prisma Config Adjustments Required Later:**
   - Clean up [lib/prisma.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/prisma.ts) (remove Supabase wording, cache `globalThis._prismaPgPool` unconditionally across dev/prod, keep `connectionTimeoutMillis` and optional SSL toggle).
   - Align [prisma.config.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma.config.ts) with `DIRECT_URL` (`avanflix_migrator`) vs `DATABASE_URL` (`avanflix_app`).

---

## 5. Required Migration Implementation Order

1. **Step 1 — Schema Reconciliation & Baseline Migration Rebuild (Local Repo):**
   - Update `prisma/schema.prisma` (3 new models + 3 child/join tables, missing `User`/`WorkLog`/`Notification` fields/enums, nullable `TaskTimelineEntry.authorId`, nullable `LoginActivity.userId` `SetNull`, `@db.Timestamptz(3)` or documented UTC standard).
   - Regenerate initial Prisma migration SQL cleanly and inject custom PostgreSQL DDL (partial unique indexes for `Conversation.isGlobal`, `WorkLogCorrectionRequest` `PENDING`, active meeting `Call`, plus `CHECK` constraints).
   - Clean up `lib/prisma.ts` and `prisma.config.ts`. Verify `npx prisma validate` & `npx prisma generate`.
2. **Step 2 — Database & Role Provisioning on Hostinger PG 15 Docker (Non-Destructive):**
   - Verify container health, free disk space, and `max_connections` (read-only).
   - Create `avanflix_work_tracker` DB + `avanflix_migrator` + `avanflix_app` roles strictly scoped to it; set DB timezone `UTC`; test loopback connectivity.
   - Apply schema to `avanflix_work_tracker` via `prisma migrate deploy` (zero touch to Community OTT).
3. **Step 3 — Service, Auth, Route & Cron Refactoring (DAL Migration):**
   - Port `lib/auth.ts`, `lib/distributedLock.ts`, `scripts/seed-super-admin.ts`, the 11 direct Mongoose routes, and all 20 services from Mongoose to Prisma 7 **in strict test-verified batches** (`Core Auth/User/Dept/Holiday/Settings` $\rightarrow$ `Clients/Deliveries/Equipment/Shoots` $\rightarrow$ `Tasks/Transfers/Leaves` $\rightarrow$ `WorkLogs/Attendance/Corrections/Reconciliation` $\rightarrow$ `Chat/Calls/Meetings/Notifications/LoginActivity`).
   - Preserve `_id` JSON property compatibility at serialization boundaries so frontend React components & hooks remain unbroken.
   - Add expired OTP & `CallSignal` cleanup inside `/api/system/reconcile`.
   - Keep `lib/db.ts` / `mongoose` temporarily untouched until verification & cutover stabilization pass cleanly.
4. **Step 4 — Verification Suite & ETL Dry Run:**
   - Pass `npm run lint`, `npx tsc --noEmit`, adapted unit/integration `npm test`, `npm run build`, and Playwright E2E suite against `avanflix_work_tracker` staging clone.
   - Execute dry-run UUIDv5 MongoDB $\rightarrow$ PostgreSQL 15 ETL script + parity verifier against snapshot data.
5. **Step 5 — Hostinger Production Cutover & Post-Cutover Cleanup (Separate Final Phase):**
   - Maintenance window write-freeze, delta ETL, parity check, `AUTH_SECRET` rotation, PM2 `avanflix-work-tracker` switch to PostgreSQL, Nginx/cron verification, followed after 14–30 days by safe Mongoose removal.

---

## 6. Data Migration & Validation Plan

1. **Deterministic UUIDv5 Mapping:**
   - Primary documents: `uuidv5(String(doc._id), uuidv5(collectionName, AVANFLIX_ROOT_NS))`.
   - `_id: false` subdocuments (`ShootLog.items[i]`, `Task.timeline[i]`, `WorkLog.activities[i]`, `WorkLogCorrectionRequest.activities[i]`): deterministic `${parentMongoId}:${subType}:${index}`.
2. **Data Hygiene Pre-Flight:**
   - Normalize `User.email` (`lowercase().trim()`), convert `""` in `employeeId` / `Notification.dedupeKey` to `NULL`, backfill `WorkLog.dateKey` using `getISTDateKey(doc.date)` for pre-`1b33f34` logs, detect duplicate `PENDING` correction requests, detect orphan `ObjectId` references (`Task` authors/assignees, `WorkLog.tasks[]`).
3. **Topological Load Order (Tiers 0–6):**
   - Tier 0 (`departments`, `system_locks`, unexpired `password_reset_otps`) $\rightarrow$ Tier 1 (`users`) $\rightarrow$ Tier 2 (`app_settings`, `holidays`, `clients`, `equipment`, `login_activities`, `conversations`) $\rightarrow$ Tier 3 (`delivery_events`, `tasks`, `leave_requests`, `meetings`, `conversation_participants`, `shoot_logs`) $\rightarrow$ Tier 4 (`task_timeline_entries`, `task_delay_submissions`, `task_pending_updates`, `task_updates`, `transfer_requests`, `shoot_log_items`, `meeting_participants`, `calls`, `notifications`, `work_log_correction_requests` with `createdWorkLogId = NULL`) $\rightarrow$ Tier 5 (`work_logs`, `work_log_activities`, `work_log_tasks`, `work_log_correction_activities`, `work_log_correction_tasks`, `messages`, `message_read_receipts`, `call_participants`, recent `call_signals`, `attendances`, `attendance_audit_logs`) $\rightarrow$ Tier 6 (back-fill `work_log_correction_requests.createdWorkLogId`).
4. **Automated Validation Gates:**
   - **100% Row & Subdoc Sum Parity** across all 25 collections $\rightarrow$ 38 tables.
   - **Referential Integrity & Uniqueness** checks (`0` skipped orphaned active records without logged exception).
   - **SHA-256 Spot Checksums** verifying sensitive business payloads (`User.passwordHash`, `WorkLog.summary/dateKey`, `Attendance.status/dateKey`, `WorkLogCorrectionRequest.attachmentKey`, `Message.content`, `LoginActivity.loginAt`).

---

## 7. Authentication & Session Compatibility Risks

| Risk Area | Root Cause | Mitigation |
|:---|:---|:---|
| **Stale JWT Cookie `id` Format Crash (`22P02`)** | Existing Auth.js JWT cookies encode 24-char Mongo `ObjectId` in `token.id` / `token.sub`. Querying Postgres `WHERE id = $1::uuid` throws `invalid input syntax for type uuid`. | **Rotate `AUTH_SECRET` / `NEXTAUTH_SECRET` atomically at cutover** (cleanly logging out active browser sessions so users re-issue UUID-based JWTs), AND add UUID validation guard in `session`/API lookups returning `401` instead of `500`. |
| **Password Hash Compatibility** | `User.passwordHash` uses `bcryptjs` (`$2a$` / `$2b$` 10 rounds). | Direct byte-for-byte migration; zero password resets required for employees. Verify `passwordHash` non-empty check in ETL. |
| **Disabled Employee Blocking** | `lib/auth.ts` checks `isActive` on login; `proxy.ts` checks `(session.user as any).isActive === false` inside JWT. | Preserve exact `ACCOUNT_DISABLED` throw and JWT claims (`id`, `role`, `isActive`, `availabilityStatus`). |
| **OTP Replay / Expiry Without Mongo TTL** | Mongo `PasswordResetOTP` expires automatically via `expireAfterSeconds: 0`. PostgreSQL retains expired rows until pruned. | Always enforce `expiresAt > new Date()` in `verify-otp` & `reset-password` queries + delete expired rows every 15 min via Hostinger cron. |
| **`LoginActivity` 3s Deduplication & Audit Loss** | `lib/auth.ts` `signIn` calls `recordLoginActivity()`, reading `x-forwarded-for`/`cf-connecting-ip`. | Preserve Nginx forwarding headers + 3s duplicate check on Postgres `(userId, loginAt >= now - 3s)`; switch `LoginActivity.userId` FK to `onDelete: SetNull` so login forensics survive user removal. |
| **Seed Script Credential Leak** | `scripts/seed-super-admin.ts` prints `MONGODB_URI` & plaintext `password` to console. | Rewrite to Prisma and eliminate credential logging completely. |

---

## 8. Estimated Migration Complexity

| Workstream | Effort Estimate | Complexity | Primary Drivers |
|:---|:---:|:---:|:---|
| **Schema Reconciliation & DDL Rebuild (`schema.prisma` + SQL)** | ~1 session | **Medium** | Adding 6 missing models/tables, partial unique indexes, fixing `TaskTimelineEntry.authorId` & `LoginActivity`. |
| **PG 15 Docker DB & Role Setup (Owner-Coordinated)** | ~0.5 session | **Low** | Read-only check of PG 15 Docker port/limits; creating `avanflix_work_tracker` & roles safely beside Community OTT. |
| **DAL & Auth Rewrite (20 Services + 11 Routes + Lock + Tests)** | ~3–4 sessions | **High** | Rewriting Mongo aggregations (`WorkLog`, `ShootLog`, `Chat`, `LoginActivity`), transactional `shootLogService` + `correctionRequestService`, DTO `_id` compatibility, updating Vitest suites. |
| **ETL Migration Script +Parity Verifier + Dry Run** | ~1–2 sessions | **High** | Handling circular FKs (`WorkLog` <-> `WorkLogCorrectionRequest`), IST `dateKey` backfill, orphan detection, checksum parity. |
| **Production Cutover & Stabilization (`localhost:4000`)** | ~0.5–1 session | **Medium** | Maintenance window, Nginx/PM2 switch, `AUTH_SECRET` rotation, Hostinger cron setup, post-cutover smoke checks. |

---

## 9. Production Cutover Checklist (`work-tracker.avanflix.com`)

- [ ] **Pre-Cutover (T-24h):** Initial UUIDv5 seed run into `avanflix_work_tracker` on PG 15 Docker; 100% parity confirmed; Cloudflare R2 CORS verified for `https://work-tracker.avanflix.com`; encrypted pre-cutover snapshot of MongoDB Atlas & PG 15 container databases verified.
- [ ] **PG 15 Safety:** Confirm `avanflix_app` cannot connect to Community OTT DBs; confirm `ALTER DATABASE avanflix_work_tracker SET timezone TO 'UTC'`; verify `max_connections` headroom.
- [ ] **Write Freeze (T-0):** Pause Hostinger reconciliation cron; switch Nginx vhost for `work-tracker.avanflix.com` to static HTTP `503 Maintenance` page (`PM2 stop avanflix-work-tracker` or drain connections).
- [ ] **Delta Migration (`T+2m`):** Run incremental ETL (`updatedAt >= checkpoint`) + re-run parity verifier (`0` count/FK/checksum errors); execute `ANALYZE;` in `avanflix_work_tracker`.
- [ ] **Environment & Build (`T+5m`):** Update Hostinger runtime `.env`: `DATABASE_URL` (`127.0.0.1:5432`, `avanflix_app`), `DIRECT_URL` (`avanflix_migrator`), **rotated `AUTH_SECRET`/`NEXTAUTH_SECRET`**, `CRON_SECRET`, `TRUST_PROXY="true"`, `PORT=4000`, `NEXTAUTH_URL="https://work-tracker.avanflix.com"`, standardized `R2_ENDPOINT`. Ensure `next build` passes with generated Prisma client.
- [ ] **Launch App (`T+8m`):** Restart `pm2 restart avanflix-work-tracker` (running `PORT=4000`, `instances: 1` `fork` mode); verify Nginx `http://127.0.0.1:4000` health and restore live Nginx routing.
- [ ] **Smoke Verification (`T+10m`):** Verify login + `LoginActivity` row written in Postgres, dashboard stats load, today's IST worklog submission, correction approval test, SSE incoming call stream (`/api/calls/events`), R2 attachment upload/download presign, and manual `POST /api/system/reconcile` (`CRON_SECRET`).
- [ ] **Post-Cutover Monitoring:** Re-enable `00:05 IST` reconciliation cron & `02:30 IST` encrypted `pg_dump` to Cloudflare R2 backup bucket; monitor `pm2 logs avanflix-work-tracker` and PG 15 locks/connections; retain read-only MongoDB backup for 14–30 days before removing Mongoose.

---

## 10. Rollback Strategy

| Failure Stage | Rollback Action | Recovery Time & Data Impact |
|:---|:---|:---|
| **During Pre-Cutover / Dry Run** | Abort cutover before `PM2` switch; live production never stopped using MongoDB. | **0s downtime / 0 data loss.** |
| **Immediate Post-Cutover Smoke Failure (No real user writes yet)** | Enable Nginx `503`, switch `.env` / PM2 build back to preserved MongoDB branch (`MONGODB_URI`), restart `avanflix-work-tracker`, unfreeze Nginx. | **< 2 minutes / 0 data loss.** |
| **Severe Defect Discovered Hours After Cutover** | Freeze writes (`503`), export Postgres rows created `>= CutoverTimestamp` (`work_logs`, `attendances`, `tasks`, `messages`, `login_activities`, `notifications`, `work_log_correction_requests`) and replay into MongoDB (using deterministic UUID->ObjectId reverse map recorded in ETL manifest), then point `PM2` back to MongoDB build. | **~15–30 minutes / preserves post-cutover writes cleanly.** |

---

## 11. Recommended Next Implementation Phase

### **Recommended Next Step: Phase 3.2 — PostgreSQL 15 Schema Reconciliation, Migration SQL Rebuild & Prisma Config Hardening**

**Scope of Phase 3.2 (Strictly Bounded):**
1. Reconcile [prisma/schema.prisma](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma/schema.prisma) with all **25 Mongoose models** (adding `Attendance`, `AttendanceAuditLog`, `WorkLogCorrectionRequest`, normalized child/join tables, `User.endDate`, `WorkLog` IST/activity columns, `Notification.dedupeKey` & enum types, nullable `TaskTimelineEntry.authorId`, nullable `LoginActivity.userId`).
2. Regenerate the clean baseline PostgreSQL 15 migration SQL locally and embed the required partial unique indexes and `CHECK` constraints.
3. Update [prisma.config.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma.config.ts) and [lib/prisma.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/prisma.ts) for Hostinger PostgreSQL 15 compatibility (no Supabase wording, persistent production `_prismaPgPool` caching).
4. Validate locally (`npx prisma validate`, `npx prisma generate`, `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run build`) **without touching Hostinger Docker, Community OTT, or live data yet**.

After Phase 3.2 passes all local checks, request explicit authorization for **Phase 3.3 (Isolated `avanflix_work_tracker` DB setup & DAL rewrite)** and **Phase 3.4 (ETL & verification)**.
