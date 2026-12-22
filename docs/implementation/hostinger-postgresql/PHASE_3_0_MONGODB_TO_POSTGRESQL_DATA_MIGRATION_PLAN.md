# AVANFlix Work Tracker — Phase 3.0
# MongoDB to Self-Hosted PostgreSQL Data Migration Plan

**Document ID:** `AVANFLIX-P3-0-DATA-MIGRATION-PLAN`  
**Audit Date:** December 7, 2026  
**Source Database:** MongoDB 8.x (`MONGODB_URI`) — **25 collections**  
**Target Database:** Hostinger Self-Hosted PostgreSQL 16/17 — **37+ relational tables** (31 Phase 2.4 tables + 6 new Worklog/Attendance/Correction tables)

---

## 1. Migration Objectives & Guarantees

Every operational record, relationship, historical log, and credential must survive the migration cleanly with **zero silent data loss**:
- **Users & Auth:** Preserve `bcrypt` `passwordHash`, `role`, `isActive`, `joiningDate`, `endDate`, `availabilityStatus`, and `lastLoginAt`.
- **Work & Approvals:** Preserve `tasks`, `task_timeline_entries`, `task_updates`, `task_delay_submissions`, `task_pending_updates`, and `transfer_requests`.
- **Worklogs, Attendance & Corrections:** Preserve `work_logs`, `work_log_activities`, `work_log_tasks`, `attendances`, `attendance_audit_logs`, `work_log_correction_requests`, `work_log_correction_activities`, `work_log_correction_tasks`, and R2 `attachmentKey` metadata.
- **Communications & Telemetry:** Preserve `conversations`, `messages`, `message_read_receipts`, `calls`, `call_participants`, `meetings`, `meeting_participants`, `notifications`, and `login_activities`.
- **Operations & CRM:** Preserve `clients`, `delivery_events`, `holidays`, `equipment`, `shoot_logs`, `shoot_log_items`, `departments`, `app_settings`, `leave_requests`.

---

## 2. Deterministic UUID v5 Mapping Strategy Review

The existing deterministic RFC 4122 v5 UUID strategy remains **mathematically sound and production-ready**:

1. **Primary Document IDs:**
   $$\text{CollectionNamespace} = \text{uuidv5}(\text{collectionName}, \text{AVANFLIX\_ROOT\_NAMESPACE\_UUID})$$
   $$\text{TargetUUID} = \text{uuidv5}(\text{String(doc.\_id)}, \text{CollectionNamespace})$$
2. **Embedded Subdocuments Without `_id` (`_id: false` in Mongoose):**
   - `ShootLog.items[i]` $\rightarrow$ `uuidv5("${shootLogMongoId}:item:${i}", NS_SHOOT_LOG_ITEMS)`
   - `Task.timeline[i]` $\rightarrow$ `uuidv5("${taskMongoId}:timeline:${i}", NS_TASK_TIMELINE)`
   - `WorkLog.activities[i]` $\rightarrow$ `uuidv5("${workLogMongoId}:activity:${i}", NS_WORK_LOG_ACTIVITIES)`
   - `WorkLogCorrectionRequest.activities[i]` $\rightarrow$ `uuidv5("${reqMongoId}:activity:${i}", NS_CORRECTION_ACTIVITIES)`
   - **1:1 Embedded Staging (`Task.delaySubmission`, `Task.pendingUpdate`):** `uuidv5("${taskMongoId}:delay", ...)` and `uuidv5("${taskMongoId}:pending", ...)`.
3. **Why This Works for Cutover & Idempotency:**
   - Multiple dry runs and delta syncs using `ON CONFLICT ("id") DO UPDATE` (or `DO NOTHING` for append-only tables) produce the exact same UUIDs.
   - Foreign key transformation (`String(refObjectId)` $\rightarrow$ `uuidv5(ref, targetCollectionNS)`) requires zero lookup round-trips.

---

## 3. Source-to-Target Normalization & Edge-Case Rules

| Source Field / Pattern | Normalization / Edge-Case Rule During ETL |
|:---|:---|
| `User.email` | `.toLowerCase().trim()`. Pre-flight check for case-insensitive duplicates across legacy docs before loading. |
| `User.employeeId` | Trim whitespace; convert empty string `""` $\rightarrow$ `NULL` so PostgreSQL `UNIQUE ("employeeId")` permits multiple `NULL`s without collision. |
| `User.passwordHash` | Copy verbatim (already `$2a$`/`$2b$` `bcryptjs` hashes); verify every active user has non-empty hash. |
| `Task.timeline[].author` | Preserve `NULL` when system-generated (`reconciliationService` overdue delay entries -> requires nullable `TaskTimelineEntry.authorId` fix). If author points to deleted user not in `users`, fallback to `NULL` + log warning rather than failing FK! |
| `WorkLog` (`date`, `dateKey`, `tasks[]`, `activities[]`) | Derive missing `dateKey` using `getISTDateKey(doc.date)` for legacy logs created before `1b33f34`. Map missing `source` $\rightarrow$ `'MANUAL'`, missing `lastUpdatedAt` $\rightarrow$ `submittedAt ?? updatedAt`. Filter `tasks[]` / `activities[].task` against valid `Task` IDs. |
| `WorkLog` circular FK with `WorkLogCorrectionRequest` | Break cycle cleanly: insert `work_log_correction_requests` with `createdWorkLogId = NULL` in Tier 4, insert `work_logs` in Tier 5, then `UPDATE work_log_correction_requests SET createdWorkLogId = ...` (or keep `WorkLog.correctionRequestId` nullable and update post-insert). |
| `Attendance` (`employee`, `dateKey`, `workLog`, `leaveRequest`, `correctionRequest`) | Validate `(employeeId, dateKey)` uniqueness. Link optional foreign keys (`workLogId`, `leaveRequestId`, `correctionRequestId`, `approvedById`); null out dangling refs with audit warning if target was deleted. |
| `WorkLogCorrectionRequest` partial uniqueness | Pre-validate there is at most one `PENDING` request per `(employee, dateKey)` before creating the partial unique index `WHERE status = 'PENDING'`. Flatten `attachment` subdoc into `attachmentKey`, `attachmentUrl`, `attachmentFilename`, `attachmentContentType`, `attachmentSize`. |
| `Conversation.isGlobal` & `participants[]` | Enforce single `isGlobal = true` row (`conversations_isGlobal_true_key`). Deduplicate `participants[]` before inserting `conversation_participants` composite PK `(conversationId, userId)`. |
| `Message.readBy[]` | Deduplicate array entries per message before bulk `COPY` / `createMany` into `message_read_receipts`. |
| `CallSignal` & `PasswordResetOTP` | Optional migration: only migrate unexpired records (`expiresAt > NOW()`, `createdAt > NOW() - 1h`) during final cutover. |
| `Notification.dedupeKey` | Convert empty strings to `NULL`. Pre-check duplicate non-null `dedupeKey` rows. |
| Orphan Foreign Keys (`assignedTo`, `createdBy`, `takenBy`, `updatedBy`, `recipient`) | Pre-run orphan detection script before ETL: detect references to hard-deleted `User` or `Task` IDs and define explicit resolution (`SetNull` on optional FKs, placeholder archived user, or skip orphaned alerts). |

---

## 4. Dependency Tier Ordering (Topological ETL Sequence)

All inserts must run in strict parent-to-child order:

- **Tier 0 (Root / Zero FKs):** `departments`, `system_locks`, `password_reset_otps` *(unexpired only)*
- **Tier 1 (Core Identities):** `users`
- **Tier 2 (Root Config & Catalogs):** `app_settings`, `holidays`, `clients`, `equipment`, `login_activities`, `conversations`
- **Tier 3 (Primary Domain Entities):** `delivery_events`, `tasks`, `leave_requests`, `meetings`, `conversation_participants`, `shoot_logs`
- **Tier 4 (Secondary Entities & Staging):** `task_timeline_entries`, `task_delay_submissions`, `task_pending_updates`, `task_updates`, `transfer_requests`, `shoot_log_items`, `meeting_participants`, `calls`, `notifications`, `work_log_correction_requests` *(initially with `createdWorkLogId = NULL`)*
- **Tier 5 (Worklogs, Messages, Signals, Attendance):** `work_logs`, `work_log_tasks`, `work_log_activities`, `work_log_correction_tasks`, `work_log_correction_activities`, `messages`, `call_participants`, `call_signals` *(last 1h only)*, `attendances`, `attendance_audit_logs`
- **Tier 6 (Back-fill Circular Refs):** Update `work_log_correction_requests.createdWorkLogId` where linked.

---

## 5. Batching, Validation & Verification Protocol

1. **Batch Sizing:** Stream cursors in batches of **500–1,000 rows** (`INSERT ... ON CONFLICT DO UPDATE` / `createMany({ skipDuplicates: true })`) inside per-batch transactions to avoid blowing Node heap or PostgreSQL lock tables.
2. **Pre-Cutover Dry Run (Zero Downtime):** Execute ETL against a staging database on Hostinger VPS from a MongoDB Atlas snapshot/secondary read-only URI. Record runtime duration to estimate maintenance window length.
3. **Automated Reconciliation Checks (Must Pass 100%):**
   - **Row Count Parity:** Exact `Mongo Collection Count == Postgres Table Count` for all 25 collections + flattened subdoc array element sums (`SUM(len(ShootLog.items)) == COUNT(shoot_log_items)`, `SUM(len(Task.timeline)) == COUNT(task_timeline_entries)`, `SUM(len(WorkLog.tasks)) == COUNT(work_log_tasks)`, etc.).
   - **Foreign Key & Constraint Integrity:** Zero FK violations, zero duplicate `email` / `dateKey` / `dedupeKey`.
   - **Checksum / Content Spot-Checks:** Sample SHA-256 hashes of normalized `users`, `tasks`, `work_logs`, `attendances`, `work_log_correction_requests`, and `messages` fields (`title`, `summary`, `dateKey`, `passwordHash`, `attachment.key`) matching MongoDB vs PostgreSQL.

---

## 6. Write-Freeze Cutover & Rollback Strategy

### 6.1 Cutover Steps (Low-Risk Maintenance Window, IST Late Night e.g. 01:00–02:00 IST)
1. **Before Window (T-24h):** Run initial bulk ETL seed into Hostinger PostgreSQL and verify parity.
2. **Disable Cron / Enable Maintenance Gate (T-0):** Pause Hostinger reconciliation cron; put Nginx into static HTTP `503 Maintenance` page (Write Freeze — zero active writes to MongoDB). Wait 30s for in-flight HTTP requests to drain.
3. **Final Delta Sync (`T+1m`):** Run incremental ETL filtering `updatedAt >= (InitialSyncStartTime - 5min)` + re-check deleted/modified documents and count parity (`WorkLog`, `Attendance`, `Task`, `Message`, `Notification`, `LoginActivity`).
4. **Full Parity & Smoke Verification (`T+5m`):** Run count/checksum verifier script (`0` mismatches). Confirm `pg_stat_database` healthy and `ANALYZE;` completed.
5. **Switch Application Runtime (`T+8m`):** Deploy Prisma-backed Next.js release + `DATABASE_URL` pointing to Hostinger PostgreSQL (`127.0.0.1:5432`). Force Auth.js cookie invalidation (`AUTH_SECRET` rotation or UUID session check) if any stale Mongo ObjectId JWT remains, OR support transparent UUIDv5 conversion for transitional tokens.
6. **Exit Maintenance & Verify (`T+10m`):** Remove Nginx 503 gate; run synthetic login, dashboard load, worklog submit, task update, and R2 attachment presign test. Re-enable Hostinger cron. Keep MongoDB read-only (no writes, snapshots retained) for **14–30 days**.

### 6.2 Rollback Strategy
- **Before Cutover Verification Passes:** Abort switchover, revert Next.js build symlink to MongoDB branch, remove maintenance mode — **zero data impact**.
- **Critical Failure Within Post-Cutover Window (Before Significant New Postgres Writes Diverge):** Re-enable maintenance page, switch Next.js deployment back to the preserved MongoDB branch/env (`MONGODB_URI`), and replay any post-cutover PostgreSQL deltas into MongoDB if traffic occurred during rollback window.
- **Note on `AUTH_SECRET`:** During cutover, if `User.id` changes from 24-char ObjectId to 36-char UUIDv5, **existing browser cookies hold the old 24-char `user.id`!** Rotating `AUTH_SECRET` cleanly forces users to re-login (eliminating `invalid input syntax for type uuid` crashes from old JWT cookies!).
