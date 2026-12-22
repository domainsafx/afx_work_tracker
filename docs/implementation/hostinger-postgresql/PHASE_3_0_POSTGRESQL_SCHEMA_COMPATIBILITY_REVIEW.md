# AVANFlix Work Tracker — Phase 3.0
# PostgreSQL Schema & Prisma Compatibility Review

**Document ID:** `AVANFLIX-P3-0-SCHEMA-COMPATIBILITY`  
**Audit Date:** December 7, 2026  
**Audited Files:** [prisma/schema.prisma](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma/schema.prisma), [prisma.config.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma.config.ts), [lib/prisma.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/prisma.ts), [prisma/migrations/20261126000000_init_postgresql_schema/migration.sql](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma/migrations/20261126000000_init_postgresql_schema/migration.sql)

---

## 1. Executive Verdict

**DO NOT apply the existing Phase 2.4 `migration.sql` as-is to Hostinger PostgreSQL.**

While the existing DDL is free of Supabase-specific extensions or schemas, the repository underwent significant feature evolution **after** Phase 2.4 (`1b33f34` Daily Worklogs, Automatic Leave & Correction Workflow + `8e11768` Admin Dashboard changes), leaving **critical schema drift, missing tables, missing partial indexes, and at least one guaranteed runtime Foreign Key/NOT-NULL crash** if deployed without remediation.

---

## 2. Prisma `7.10.1` & Driver Compatibility Audit

| Component | Status | Findings |
|:---|:---|:---|
| **`npx prisma validate`** | **PASSED (Local)** | Executed cleanly in read-only audit (`Loaded Prisma config from prisma.config.ts. The schema at prisma\schema.prisma is valid`). |
| **`prisma/schema.prisma`** | **Valid Syntax / Outdated Models** | Uses Prisma 7 `provider = "prisma-client"` generator outputting to `../generated/prisma`, `datasource db { provider = "postgresql" }` (correctly omits `url = env(...)` per Prisma 7 rules). |
| **`prisma.config.ts`** | **Supabase Coupling** | Line 15 reads `process.env.DIRECT_URL ? env("DIRECT_URL") : "postgresql://postgres:postgres@localhost:5432/postgres"`. Note `DIRECT_URL` is a Supabase PgBouncer workaround name. On Hostinger single-VPS without PgBouncer, either use `DATABASE_URL` (or keep `DIRECT_URL` for a privileged migration role while `DATABASE_URL` uses a least-privilege runtime role). |
| **`lib/prisma.ts`** | **Minor Issues** | 1) Line 22 error text explicitly mentions `"Supabase PostgreSQL"`.<br/>2) Line 36 only caches `globalThis._prismaPgPool` when `NODE_ENV !== "production"` (should store unconditionally alongside `_prismaClient`).<br/>3) `new Pool(...)` does not pass optional `ssl` configuration in case Next.js is ever hosted externally from PostgreSQL. |
| **PostgreSQL Compatibility** | **Standard Postgres 14–17 Compatible** | `@prisma/adapter-pg@7.10.1` + `pg@8.23.1` work identically against standard self-hosted PostgreSQL 16/17. Zero vendor lock-in. |

---

## 3. Supabase Coupling & Migration SQL Audit

An audit of the **921-line** `prisma/migrations/20261126000000_init_postgresql_schema/migration.sql` reveals:

1. **Zero Supabase Schemas/Roles:** No references to `auth.*`, `storage.*`, `realtime.*`, `supabase_admin`, or `RLS` policies.
2. **Zero Extension Dependencies:** No `CREATE EXTENSION`, `uuid-ossp`, or `pg_cron` statements in `migration.sql`.
3. **UUID Generation:** Every table defines `"id" UUID NOT NULL` with Prisma client-side `@default(uuid())` (UUIDv4 in JS). Note: Direct SQL inserts outside Prisma (e.g., manual pgAdmin inserts or raw ETL queries) will fail unless PostgreSQL `DEFAULT gen_random_uuid()` (built-in since PostgreSQL 13, no extension needed!) is added or explicit UUIDs are supplied.
4. **Native Enums:** All `CREATE TYPE ... AS ENUM` statements are 100% standard PostgreSQL DDL.
5. **Documentation Contradiction (`pg_cron`):** `PHASE_2_2_POSTGRESQL_SCHEMA_AND_MIGRATION_BLUEPRINT.md` Section 3.2 proposed using Supabase `pg_cron` to delete expired `password_reset_otps` and `call_signals`. Standard self-hosted PostgreSQL on Hostinger does **not** ship `pg_cron` enabled by default; Hostinger Linux `cron` or `/api/system/reconcile` should execute this cleanup instead.

---

## 4. Critical Schema Drift & Runtime Compatibility Defects Found

### Defect 1: 3 Core Production Models Missing from `prisma/schema.prisma` (BLOCKER)
Added in commit `1b33f34` after Phase 2.4:
1. **`Attendance` (`attendances`):** Missing `employeeId`, `employeeName`, `employeeCode`, `department`, `date`, `dateKey`, `status` (`PRESENT | LEAVE`), `source` (`WORKLOG_SUBMISSION | AUTO_WORKLOG_MISSING | APPROVED_LEAVE_REQUEST | CORRECTION_APPROVAL`), `workLogId`, `leaveRequestId`, `correctionRequestId`, `approvedById`, `approvedByName`, `markedAt`, `notes`, plus `@@unique([employeeId, dateKey])`.
2. **`AttendanceAuditLog` (`attendance_audit_logs`):** Missing immutable log table (`attendanceId`, `employeeId`, `employeeName`, `date`, `dateKey`, `actorId?`, `actorName`, `actorRole` [`SYSTEM | SUPER_ADMIN | ADMIN | EMPLOYEE`], `action`, `source`, `previousStatus`, `newStatus`, `reason`, `correctionRequestId`, `workLogId`, `occurredAt`).
3. **`WorkLogCorrectionRequest` (`work_log_correction_requests`):** Missing request table, attachment metadata (`attachmentKey`, `attachmentUrl`, `attachmentFilename`, `attachmentContentType`, `attachmentSize`), normalized child tables for `activities[]` (`work_log_correction_activities`) and `tasks[]` (`work_log_correction_tasks`), and status enum (`PENDING | APPROVED | REJECTED | CANCELLED`).

### Defect 2: Missing Columns & Enum Values on Existing Models (BLOCKER)
- **`User` (`models/User.ts:69-72`):** Missing `endDate DateTime?` (used by `attendanceService` and `correctionRequestService` to bound employment dates).
- **`WorkLog` (`models/WorkLog.ts:21-44`):** Missing:
  - `dateKey String?` (IST `YYYY-MM-DD`, indexed + unique sparse per employee)
  - `source WorkLogSource @default(MANUAL)` (`MANUAL | CORRECTION_REQUEST`)
  - `correctionRequestId String? @db.Uuid`
  - `lastUpdatedAt DateTime @default(now())` (used heavily for sorting recent worklogs)
  - `activities` embedded array (`WorkLogActivitySchema[]`) -> must normalize to `work_log_activities` child table (`id`, `workLogId`, `title`, `description`, `taskId?`, `status`, `durationMinutes`).
- **`Notification` (`models/Notification.ts:11-36`):**
  - Missing `dedupeKey String? @unique` (critical for idempotent auto-leave / correction alerts).
  - Missing **4 `NotificationType` enum values**: `AUTO_LEAVE_MARKED`, `WORKLOG_CORRECTION_SUBMITTED`, `WORKLOG_CORRECTION_APPROVED`, `WORKLOG_CORRECTION_REJECTED`.

### Defect 3: Guaranteed FK / NOT-NULL Crash on Automated Overdue Tasks (CRITICAL BLOCKER)
In `services/reconciliationService.ts:76-83`:
```ts
timeline: {
  timestamp: new Date(),
  author: null,
  authorName: "System",
  action: "Task automatically marked as delayed because the deadline has passed.",
}
```
However, `prisma/schema.prisma:485-486` defines:
```prisma
authorId   String   @db.Uuid
author     User     @relation("TimelineAuthor", fields: [authorId], references: [id])
```
`authorId` is **required (`NOT NULL`)**! In PostgreSQL, whenever `reconcileOverdueTasks()` attempts to insert a system timeline entry with `authorId = null`, PostgreSQL will reject the statement with a `NOT NULL` constraint violation.
- **Required Fix:** Change `authorId String? @db.Uuid` with `onDelete: SetNull`.

### Defect 4: Missing Partial Unique Indexes in `migration.sql` (HIGH)
Prisma schema language cannot express conditional `WHERE` predicates inside `@@unique`. Consequently:
1. **`Conversation.isGlobal`:** `models/Conversation.ts:30-33` defines `{ unique: true, partialFilterExpression: { isGlobal: true } }`. Checking `migration.sql` confirms **no such index was generated**! Without manually adding `CREATE UNIQUE INDEX "conversations_isGlobal_true_key" ON "conversations"("isGlobal") WHERE "isGlobal" = true;` in SQL, concurrent requests calling `ensureGlobalGroup()` could create duplicate global groups!
2. **`WorkLogCorrectionRequest`:** `models/WorkLogCorrectionRequest.ts:171-177` defines `{ employee: 1, dateKey: 1 }, { unique: true, partialFilterExpression: { status: "PENDING" } }`. Once added to Prisma, `migration.sql` **must** manually append `CREATE UNIQUE INDEX "work_log_correction_requests_pending_uniq" ON "work_log_correction_requests"("employeeId", "dateKey") WHERE "status" = 'PENDING';`.

### Defect 5: `TIMESTAMP(3)` vs. `TIMESTAMPTZ(3)` Mismatch
- `PHASE_2_2` documented `TIMESTAMP WITH TIME ZONE` (`TIMESTAMPTZ`), whereas `migration.sql` actually contains `TIMESTAMP(3)` (timestamp *without* time zone).
- Prisma ORM reads/writes `TIMESTAMP(3)` strictly as UTC, which works cleanly when all dates are stored in UTC and converted via `Asia/Kolkata` (`lib/timezone.ts`) in Node.js. However, if any Hostinger VPS PostgreSQL session or pgAdmin client runs queries using `NOW()` under `Asia/Kolkata` server timezone instead of UTC, `TIMESTAMP WITHOUT TIME ZONE` strips timezone offsets!
- **Required Standard:** Either keep PostgreSQL server `timezone = 'UTC'` (mandatory!) and/or explicitly annotate `@db.Timestamptz(3)` for unambiguous instant columns while keeping IST `dateKey` (`VARCHAR(10)`) as the authoritative calendar key.

### Defect 6: Referential Delete Behavior for Audit Logs & Active Meeting Calls
1. **`LoginActivity.userId` (`schema.prisma:841`):** Currently `onDelete: Cascade`. Should be updated to `userId String? @db.Uuid` + `onDelete: SetNull` so security audit records survive any accidental user deletion (keeping snapshot `userName`, `userEmail`).
2. **`Call` per `Meeting`:** `callService.joinMeetingRoom()` expects at most one non-`ENDED` `Call` per `meetingId`. Recommend a partial unique index `CREATE UNIQUE INDEX "calls_active_meeting_uniq" ON "calls"("meetingId") WHERE "status" <> 'ENDED' AND "meetingId" IS NOT NULL;`.
3. **Check Constraints:** Add `CHECK ("totalQuantity" >= 1)` on `equipment`, `CHECK ("quantity" >= 1)` on `shoot_log_items`, and `CHECK ("completionPercent" BETWEEN 0 AND 100)` on `tasks` and `work_logs` (`progress`).
