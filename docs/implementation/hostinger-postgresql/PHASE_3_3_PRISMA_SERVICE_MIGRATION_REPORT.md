# AVANFlix Work Tracker — Phase 3.3
# Complete Mongoose to Prisma 7 Service Migration Report

**Document ID:** `AVANFLIX-P3-3-SERVICE-MIGRATION-REPORT`  
**Date:** December 11, 2026  
**Repository:** `domainsafx/afx_work_tracker` (`main` @ `8e11768`)  
**Target Stack:** Hostinger Ubuntu VPS (`127.0.0.1:4000`, PM2 `avanflix-work-tracker`) • PostgreSQL 15 (`avanflix_work_tracker`) • Prisma ORM `7.10.1` (`@prisma/adapter-pg`) • Next.js `16.2.10` • Cloudflare R2

> [!NOTE]
> Per Phase 3.3 safety rules, **zero** remote migrations were applied, **zero** production/test records were written to Hostinger or Community OTT, and nothing was deployed or pushed to GitHub.

---

## 1. Executive Summary

All active application data access layers — **19 database-dependent services**, **9 direct-Mongoose API route handlers**, **Auth.js authentication & OTP flows**, **distributed concurrency locks**, and **the Super Admin bootstrap script** — have been migrated from Mongoose (`8.7.0`) to **Prisma ORM `7.10.1`** backed by PostgreSQL 15.

A full codebase import scan confirms **zero** active application runtime files under `app/`, `services/`, `lib/` (except preserved legacy `lib/db.ts`), or `scripts/` now import `mongoose`, `@/lib/db`, or `@/models/*`. Legacy `lib/db.ts`, `models/*.ts`, and the `mongoose` package are **intentionally preserved** until Phase 3.4 completes live MongoDB $\rightarrow$ PostgreSQL data ETL and parity verification.

---

## 2. Complete Mongoose Dependency Inventory

See [PHASE_3_3_MONGOOSE_DEPENDENCY_INVENTORY.md](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/docs/implementation/hostinger-postgresql/PHASE_3_3_MONGOOSE_DEPENDENCY_INVENTORY.md) for the complete item-by-item tracking table.

### Post-Migration Runtime Scan Summary
- `app/**`: **0** imports of `@/models/*`, `@/lib/db`, or `mongoose`
- `services/**`: **0** imports of `@/models/*`, `@/lib/db`, or `mongoose`
- `lib/auth.ts`, `lib/distributedLock.ts`: **0** Mongoose dependencies
- `scripts/seed-super-admin.ts`: **0** Mongoose dependencies (uses `getPrismaClient()` cleanly)

### Remaining Mongoose Artifacts (Intentionally Deferred per Step 8)
- `lib/db.ts` (connection cache helper — unused at app runtime)
- `models/*.ts` (`25` legacy Mongoose schemas — unused at app runtime; kept intact for Phase 3.4 MongoDB ETL extraction)
- `package.json` (`mongoose ^8.7.0` — remove only after Phase 3.4/3.5 cutover stabilization)

---

## 3. Migrated Services, Auth & Shared Helpers Inventory

### 3.1 Core Infrastructure & Serialization
| File | Role / Key Implementation Details |
|:---|:---|
| [lib/prisma-helpers.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/prisma-helpers.ts) | **New shared helper**: `isValidUuid()` (guards PostgreSQL `22P02` errors on invalid params), `isUniqueConstraintError()` (`P2002` / `23505`), `serializeUser()` (strips `passwordHash`, attaches `_id`), `withMongoId()`, `serializeTask()`, `serializeWorkLog()`, `serializeCorrectionRequest()`. |
| [lib/auth.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/auth.ts) | Migrated Auth.js `Credentials.authorize()` to `prisma.user.findUnique`, verifying `isActive` (`ACCOUNT_DISABLED`) and `bcryptjs` hashes, and calling `recordLoginActivity()` on `signIn`. |
| [lib/distributedLock.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/distributedLock.ts) | Migrated `SystemLock` lease acquisition to single-statement atomic PostgreSQL UPSERT (`INSERT INTO "system_locks" ... ON CONFLICT ("key") DO UPDATE ... WHERE "lockedUntil" IS NULL OR "lockedUntil" <= now RETURNING "lockedBy"`), with safe offline memory-lock fallback when `DATABASE_URL` is absent/unreachable. |
| [scripts/seed-super-admin.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/scripts/seed-super-admin.ts) | Migrated to `getPrismaClient().user`, removing `mongoose` and eliminating stdout logging of credentials (`MONGODB_URI` / plaintext password). |

### 3.2 Migrated Service Modules (`19` DB services; `callEvents.ts` remains pure SSE EventEmitter)

| # | Service | Highlighted Prisma 7 Pattern / Replacement |
|:---:|:---|:---|
| 1 | [services/userService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/userService.ts) | Case-insensitive `contains` filters, sequential `EMP-XXXX` generator, safe `WFH`/`HALF_DAY` $\rightarrow$ `AvailabilityStatus=ACTIVE` + `AvailabilityType` enum mapping. |
| 2 | [services/settingsService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/settingsService.ts) | Atomic `upsert` on `AppSettings` singleton (`key: "global"`). |
| 3 | [services/holidayService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/holidayService.ts) | Chronological UTC date range queries on `holidays`. |
| 4 | [services/clientService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/clientService.ts) | Normalized `clients` CRUD preserving API `mouLink` visibility boundaries. |
| 5 | [services/deliveryEventService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/deliveryEventService.ts) | Client-scoped delivery milestone CRUD with `clientId` FK filtering. |
| 6 | [services/equipmentService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/equipmentService.ts) | Replaced `ShootLog.aggregate([$unwind, $group])` with `prisma.shootLogItem.groupBy({ by: ["equipmentId"], where: { shootLog: { status: "OUT" } }, _sum: { quantity: true } })`. |
| 7 | [services/shootLogService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/shootLogService.ts) | Replaced `mongoose.startSession()` fallback with `withDistributedLock` + `prisma.$transaction` + PostgreSQL row-level `SELECT ... FROM "equipment" ... ORDER BY "id" ASC FOR UPDATE` + normalized `shoot_log_items`. |
| 8 | [services/taskService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/taskService.ts) | Replaced `.populate()` and `$push`/`$inc`/`$unset` with relational `include`, normalized `TaskTimelineEntry`, 1:1 `TaskDelaySubmission` & `TaskPendingUpdate` staging tables, immutable `TaskUpdate` history, and dashboard counts. |
| 9 | [services/transferService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/transferService.ts) | Transactional transfer approval/rejection updating `Task.assignedToId` and appending `TaskTimelineEntry` atomically. |
| 10 | [services/leaveService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/leaveService.ts) | Strict FIFO queue validation (`orderBy: [{ createdAt: "asc" }, { id: "asc" }]`), overlapping leave range queries, transactional `approve`/`reject`/`withdraw` + availability recalculation, keeping raw `requestedBy` UUID strings. |
| 11 | [services/workLogServices.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/workLogServices.ts) | Replaced `WorkLog.aggregate` with PostgreSQL `SELECT DISTINCT ON ("employeeId")` + hydrated normalized `work_log_activities` and `work_log_tasks`; strict IST calendar rules; transactional daily submission + `Attendance` upsert + `AttendanceAuditLog`. |
| 12 | [services/attendanceService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/attendanceService.ts) | End-of-day IST auto-leave job respecting holidays, Sundays, joining/end dates, existing logs, and approved leaves; `P2002` idempotent retries; nullable system `actorId: null`; replaced `WorkLogCorrectionRequest.aggregate` with `groupBy`. |
| 13 | [services/correctionRequestService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/correctionRequestService.ts) | Replaced `runInTransaction` replica-set fallback with strict `prisma.$transaction` (`updateMany` optimistic PENDING lock, `WorkLog` creation, `Attendance` `PRESENT` upsert, `AttendanceAuditLog` append, flattened R2 attachment metadata, `WorkLogCorrectionTask` & `WorkLogCorrectionActivity`). |
| 14 | [services/loginActivityService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/loginActivityService.ts) | 3-second dedup guard; transactional `loginActivity.create` + `user.update(lastLoginAt)`; SQL `DISTINCT ON ("userId")` + `groupBy` login summary replacing per-user N+1 queries; nullable `userId` history support. |
| 15 | [services/notificationService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/notificationService.ts) | `dedupeKey` uniqueness check + `P2002` catch for idempotent auto-leave & correction alerts + best-effort WhatsApp dispatch. |
| 16 | [services/chatService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/chatService.ts) | Partial-unique global group sync; exact 1:1 pair lookup via Prisma `some`+`none`; relational join tables (`conversation_participants`, `message_read_receipts`); atomic `$executeRaw` `ON CONFLICT DO NOTHING` read marking; SQL `message.groupBy` unread batch counts. |
| 17 | [services/callService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/callService.ts) | Relational `calls`, `call_participants` (`callId_userId` composite key), `call_signals` (`JSONB` payload), and race-safe meeting call creation catching `calls_active_meeting_uniq` (`P2002`). |
| 18 | [services/meetingService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/meetingService.ts) | Normalized `meeting_participants` join table, organizer guards, `callService.joinMeetingRoom` / `endCall` coordination, notification fan-out. |
| 19 | [services/reconciliationService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/reconciliationService.ts) | Transactional overdue task marking writing `TaskTimelineEntry` with `authorId: null` (`"System"`), leave window sync, auto-leave attendance sweep, and PostgreSQL expired `PasswordResetOTP` / `CallSignal` cleanup replacing Mongo TTL indexes. |

---

## 4. API Routes Directly Migrated (`9` route files)

In addition to all API routes delegating to the migrated services above, **all `9` API route handlers that directly imported Mongoose models** were migrated to Prisma 7:
1. [app/api/auth/forgot-password/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/auth/forgot-password/route.ts)
2. [app/api/auth/verify-otp/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/auth/verify-otp/route.ts)
3. [app/api/auth/reset-password/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/auth/reset-password/route.ts)
4. [app/api/departments/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/departments/route.ts)
5. [app/api/calls/[roomId]/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/calls/%5BroomId%5D/route.ts)
6. [app/api/calls/incoming/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/calls/incoming/route.ts)
7. [app/api/chat/conversations/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/chat/conversations/route.ts)
8. [app/api/chat/monitor/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/chat/monitor/route.ts)
9. [app/api/work-logs/attachments/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/work-logs/attachments/route.ts) (ownership RBAC query on `workLogCorrectionRequest.attachmentKey`, keeping private Cloudflare R2 presigned PUT/GET URL generation unchanged)

---

## 5. Authentication & Session Verification

- Preserved Auth.js `5.0.0-beta.31` JWT session architecture (`maxAge: 8h`, roles `SUPER_ADMIN | ADMIN | EMPLOYEE`, `isActive` guard).
- Password hashing continues using `bcryptjs`, preserving 100% compatibility with migrated `$2a$` / `$2b$` hashes from MongoDB without requiring password resets.
- `app/api/auth/forgot-password` and `reset-password` execute multi-step mutations inside `prisma.$transaction` and explicitly filter `expiresAt >= now` (augmented by periodic pruning in `reconciliationService.cleanupExpiredEphemeralRecords()`).
- Removed credential/URI `console.log` exposure from `scripts/seed-super-admin.ts`.

---

## 6. WorkLog, Attendance & IST Rule Verification

- **IST Calendar Boundaries (`lib/timezone.ts`):** Business dates use `Asia/Kolkata` (`getISTDateKey`, `getISTTodayDateKey`, `getISTYesterdayDateKey`, `isISTDayClosed`), while actual instant timestamps (`submittedAt`, `lastUpdatedAt`, `markedAt`, `occurredAt`, `loginAt`) persist in UTC.
- **One-Day Constraint & Corrections:** `workLogService.createDailyWorkLog` rejects non-today IST submissions and catches `P2002` duplicates; historical worklogs require `correctionRequestService.createRequest`.
- **Automatic Leave Idempotency:** `markAutomaticLeaveForDate` enforces closed IST day, Sunday, and `Holiday` exclusions, respects `joiningDate`/`endDate`, never overwrites existing `WorkLog` / approved `LeaveRequest` / `Attendance` rows, writes system audits (`actorId: null`), and deduplicates notifications via `dedupeKey`.

---

## 7. Prisma Transaction Usage (`prisma.$transaction`)

PostgreSQL ACID transactions (`prisma.$transaction`) now protect all multi-table mutations:
- **Correction Approvals & Rejections** (`correctionRequestService.reviewRequest`): locks `PENDING` state, creates `WorkLog` + tasks + activities, upserts `Attendance` to `PRESENT`, appends `AttendanceAuditLog`, and sets `createdWorkLogId`.
- **Daily Worklog Creation & Updates** (`workLogServices.createDailyWorkLog` / `update`): updates normalized activities/tasks, upserts `Attendance`, and logs `AttendanceAuditLog`.
- **Automatic Leave & Presence Sync** (`attendanceService.markAutomaticLeaveForDate`): pairs `Attendance` creation with `AttendanceAuditLog`.
- **Shoot Equipment Checkout & Return** (`shootLogService.create` / `markReturned`): combines `SELECT ... FOR UPDATE` on `equipment` with `ShootLog` + `ShootLogItem` writes.
- **Task Updates, Pending Approvals, Delays & Transfers** (`taskService`, `transferService`).
- **Leave Approvals & Withdrawals** (`leaveService.decide` / `withdraw`) + availability sync.
- **Chat Messages** (`chatService.sendMessage` + conversation preview), **Calls** (`joinMeetingRoom`, `acceptCall`, `declineCall`, `leaveCall`, `endCall`), **Login Activity + `lastLoginAt`**, **OTP Resets**, and **System Overdue Task Reconciliation** (`reconcileOverdueTasks`).

---

## 8. Verification Commands & Actual Results

All checks ran locally after the final code/test edit:

| Gate | Command | Result | Details |
|:---|:---|:---:|:---|
| Prisma Schema Validation | `npx prisma validate` | **PASSED** | `prisma/schema.prisma` valid (37 tables, 31 enums) |
| Prisma Client Generation | `npx prisma generate` | **PASSED** | Generated Prisma Client `7.10.1` to `./generated/prisma` in `311ms` |
| Next.js Route Types | `npx next typegen` | **PASSED** | Generated route types cleanly |
| TypeScript Check | `npx tsc --noEmit` | **PASSED** | `0` errors across codebase & tests |
| ESLint Check | `npm run lint` | **PASSED** | `0` errors |
| Automated Test Suite | `npm test` | **PASSED** | **17 / 17 test files passed, 104 / 104 tests passed** (`vitest run`) |
| Production Build | `npm run build` | **PASSED** | `next build` compiled cleanly (`55 / 55` static/app routes generated) |

*(Note: DB-dependent Vitest suites mock `@/lib/prisma` cleanly in offline mode and concurrency tests avoid touching any live Hostinger/Community OTT databases, per Step 7 rules.)*

---

## 9. Known Limitations & Remaining Risks

1. **Test Mocking Scope vs. Live PG 15 Execution:** Because remote migrations and live DB test runs are prohibited in Phase 3.3, Prisma queries have been verified by TypeScript compilation, Prisma Client generation, and mocked unit/integration tests (`104/104`). Executing a smoke/integration pass against a clean local/staging `avanflix_work_tracker` PG 15 instance right after `prisma migrate deploy` in Phase 3.4 will validate every SQL statement (`DISTINCT ON`, `FOR UPDATE`, partial unique indexes) directly against PostgreSQL 15.
2. **In-Process SSE & Memory Rate Limiters:** `services/callEvents.ts` and `lib/rateLimit.ts` still run in-memory; Hostinger PM2 (`avanflix-work-tracker`) must run in single-instance `fork` mode (`PORT=4000`) until Redis/Postgres PubSub is introduced.
3. **Cutover Session Invalidations:** Because `User.id` shifts from 24-char MongoDB ObjectIds to 36-char RFC 4122 UUIDs, `AUTH_SECRET` must be rotated at cutover to invalidate legacy browser JWT cookies cleanly.

---

## 10. Next Step — Phase 3.4 Data Migration & Cutover Readiness Plan

Upon explicit owner approval:
1. **Apply Baseline Migration (`prisma migrate deploy`):** Run `DIRECT_URL` (`avanflix_migrator`) against empty `avanflix_work_tracker` on Hostinger PG 15 (never touching Community OTT).
2. **Verify Live Queries:** Run targeted integration smoke queries against PG 15 (`FOR UPDATE`, `DISTINCT ON`, `conversations_isGlobal_true_key`, `work_log_correction_requests_pending_uniq`).
3. **Execute Deterministic UUIDv5 ETL (`scripts/migrate-mongo-to-postgres.ts`):** Stream all **25 MongoDB collections** $\rightarrow$ **37 PostgreSQL tables** across Tiers 0–6, verify 100% row/subdoc counts + FK integrity + SHA-256 spot checksums.
4. **Cutover & Mongoose Removal:** Perform Nginx maintenance window on `work-tracker.avanflix.com`, run final delta ETL, rotate `AUTH_SECRET`, start PM2 `avanflix-work-tracker` on port `4000`, configure `00:05 IST` `/api/system/reconcile` cron + daily encrypted `pg_dump`, and remove `lib/db.ts`, `models/*.ts`, and `mongoose` after the post-cutover stability window.
