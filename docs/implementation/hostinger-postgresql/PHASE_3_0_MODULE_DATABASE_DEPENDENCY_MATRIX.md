# AVANFlix Work Tracker — Phase 3.0
# Module Database Dependency Matrix

**Document ID:** `AVANFLIX-P3-0-DEPENDENCY-MATRIX`  
**Audit Date:** December 7, 2026  
**Scope:** All 22 operational modules, direct route handlers, auth adapters, distributed locks, and CLI scripts.

---

## 1. Current Database Dependency Summary

As of December 7, 2026:
- **22 / 22 operational modules** still depend **100% on MongoDB + Mongoose**.
- **Zero routes or services** call `lib/prisma.ts` at runtime (`lib/prisma.ts` is unused staging infrastructure).
- Beyond the **20 services** under `services/`, **11 API route files**, `lib/auth.ts`, `lib/distributedLock.ts`, and `scripts/seed-super-admin.ts` import `@/models/*` or `mongoose` directly.

### Non-Service Direct Mongoose Consumers Verified
- `lib/auth.ts` -> `User`
- `lib/distributedLock.ts` -> `SystemLock`
- `app/api/auth/forgot-password/route.ts` -> `User`, `PasswordResetOTP`
- `app/api/auth/verify-otp/route.ts` -> `PasswordResetOTP`
- `app/api/auth/reset-password/route.ts` -> `User`, `PasswordResetOTP`
- `app/api/calls/[roomId]/route.ts` -> `User`
- `app/api/calls/incoming/route.ts` -> `User`
- `app/api/chat/conversations/route.ts` -> `User`
- `app/api/chat/monitor/route.ts` -> `User`
- `app/api/departments/route.ts` -> `Department`
- `app/api/work-logs/attachments/route.ts` -> `WorkLogCorrectionRequest`
- `scripts/seed-super-admin.ts` -> `mongoose`, `User`

---

## 2. Complete 22-Module Dependency Matrix

| # | Module | Current Database Access (Files & Models) | Target PostgreSQL Implementation (`Prisma 7`) | Migration Complexity | Key Risks & Special Considerations |
|:---:|:---|:---|:---|:---:|:---|
| 1 | **Authentication and sessions** | `lib/auth.ts` (`User`), `app/api/auth/forgot-password`, `verify-otp`, `reset-password` (`User`, `PasswordResetOTP`), `scripts/seed-super-admin.ts` | Query `prisma.user` (`email` lowercased) & `prisma.passwordResetOtp` (`expiresAt > new Date()`). Rewrite `seed-super-admin.ts` to use Prisma. | **Medium** | JWT payload stores `token.id` (UUID). Must verify all existing cookies expire/re-issue on cutover so `ObjectId` JWTs do not fail `UUID` queries! Replace TTL index with cron cleanup. |
| 2 | **RBAC and permissions** | `utils/permissions.ts`, `proxy.ts`, plus inline role checks in API routes (`attachments`, `departments`, `clients`) | Pure TypeScript logic remains unchanged; edge proxy reads JWT claims (`role`, `isActive`). | **Low** | Zero DB queries in `utils/permissions.ts`. Must preserve `employeeRole` snapshot or join in `WorkLogCorrectionRequest` for `canReviewCorrectionOf()`. |
| 3 | **Employee management** | `services/userService.ts`, `app/api/users/*` (`User`) | `prisma.user` CRUD with `caseInsensitive` `contains` filters; `getNextEmployeeId()` via SQL sequence or regex/max query (`EMP-XXXX`). | **Medium** | `User.endDate` must be added to `schema.prisma`. Case-insensitive email uniqueness (`citext` or `.toLowerCase()`). Sequential `EMP-` ID race condition under concurrency if not locked/sequenced. |
| 4 | **Department management** | `app/api/departments/route.ts` (`Department`) — no dedicated service module | Create `services/departmentService.ts` or update route directly using `prisma.department`. | **Low** | `Department.name` is unique string referenced denormalized on `users.department` and `tasks.department`. |
| 5 | **Task management** | `services/taskService.ts`, `app/api/tasks/*`, `app/api/dashboard/stats/route.ts` (`Task`, `TaskUpdate`) | `prisma.task` + `prisma.taskTimelineEntry` child table + `stageLinks: String[]` (`TEXT[]`). Replace `$regex` search with Prisma `mode: "insensitive"`. | **High** | `reconciliationService` writes `author: null` to `Task.timeline` — **Schema blocker**: `TaskTimelineEntry.authorId` MUST be made nullable (`onDelete: SetNull`). Normalize `ObjectId -> string` IDs cleanly in API responses (`_id` vs `id` DTO contract!). |
| 6 | **Task updates and approvals** | `services/taskService.ts`, `app/api/tasks/[id]/updates/route.ts` (`Task.pendingUpdate`, `TaskUpdate`, `Task.timeline`) | 1:1 `TaskPendingUpdate` table (`@unique taskId`) + immutable `TaskUpdate` history table wrapped in `prisma.$transaction`. | **Medium** | Ensure `reviewProgressUpdate` deletes/clears `TaskPendingUpdate` row atomically when inserting into `TaskUpdate` and `TaskTimelineEntry`. |
| 7 | **Task transfers** | `services/transferService.ts`, `app/api/transfer/*`, `app/api/tasks/[id]/transfer/route.ts` (`TransferRequest`, `Task`) | `prisma.transferRequest` with relations (`task`, `requestedBy`, `transferTo`, `approvedBy`, `previousAssignee`) + `prisma.$transaction` updating `Task.assignedToId` & appending `TaskTimelineEntry`. | **Medium** | Avoid non-atomic two-step writes from Mongoose (`request.save()` then `Task.findByIdAndUpdate`) by wrapping in `prisma.$transaction`. |
| 8 | **Daily worklogs** | `services/workLogServices.ts`, `hooks/useWorkLogs.ts`, `app/api/work-logs/route.ts`, `[id]`, `calendar`, `recent` (`WorkLog`, `User`, `LeaveRequest`, `Holiday`, `Attendance`, `AttendanceAuditLog`, `WorkLogCorrectionRequest`) | `prisma.workLog` + `work_log_tasks` + normalized `work_log_activities` table; `WorkLog.aggregate` latest-per-employee replaced by PostgreSQL `SELECT DISTINCT ON ("employeeId") ... ORDER BY "employeeId", "date" DESC, "lastUpdatedAt" DESC` (`$queryRaw` or lateral join). | **High** | **Schema blocker:** `dateKey`, `activities[]`, `source`, `correctionRequestId`, `lastUpdatedAt` missing from `prisma/schema.prisma`. Enforce strict IST `Asia/Kolkata` date normalization (`lib/timezone.ts`) cleanly. |
| 9 | **Automatic Leave and attendance** | `services/attendanceService.ts`, `app/api/attendance/route.ts` (`Attendance`, `AttendanceAuditLog`, `User`, `WorkLog`, `LeaveRequest`, `Holiday`, `WorkLogCorrectionRequest`) | `prisma.attendance` (`@@unique([employeeId, dateKey])`) + `prisma.attendanceAuditLog` + `prisma.$transaction`. Replace `WorkLogCorrectionRequest.aggregate` with `prisma.workLogCorrectionRequest.groupBy`. | **High** | **Schema blocker:** Both `Attendance` and `AttendanceAuditLog` models are missing from Phase 2.4 `prisma/schema.prisma`. Keep strict IST day-closed guard & idempotency (`dedupeKey` notifications + unique constraint catch `P2002`). |
| 10 | **Worklog correction requests** | `services/correctionRequestService.ts`, `app/api/work-logs/corrections/*`, `app/api/work-logs/attachments/route.ts` (`WorkLogCorrectionRequest`, `WorkLog`, `Attendance`, `AttendanceAuditLog`, `User`, `LeaveRequest`, `Holiday`) | `prisma.workLogCorrectionRequest` + normalized `work_log_correction_activities` & `work_log_correction_tasks` + native `prisma.$transaction` (removing Mongo replica-set fallback). Enforce partial unique index (`WHERE status = 'PENDING'`). | **High** | **Schema blocker:** Model + partial unique index missing from `prisma/schema.prisma`. R2 attachment ownership check in `attachments/route.ts` must query Postgres instead of MongoDB. Self-approval guard & RBAC remain strict. |
| 11 | **Leave management** | `services/leaveService.ts`, `services/settingsService.ts`, `app/api/leave/*` (`LeaveRequest`, `User`, `AppSettings`) | `prisma.leaveRequest` + `prisma.user` + `prisma.appSettings` inside transactions for `approve`/`reject`/`withdraw` and availability recalculation (`reconcileUserLeaveAvailability`). | **Medium** | Note `leaveService` normalizes dates to UTC midnight (`startOfDay`), while `attendanceService` uses IST `dateKey` (`getISTDateKey`). Verify date boundaries remain aligned during conversion. |
| 12 | **Holidays** | `services/holidayService.ts`, `app/api/holidays/*` (`Holiday`) | `prisma.holiday` queries bounded by UTC calendar ranges. | **Low** | Simple CRUD + range filter. Preserve exact midnight UTC storage matching `getCanonicalDateBounds()`. |
| 13 | **Client CRM** | `services/clientService.ts`, `app/api/clients/*` (`Client`) | `prisma.client` CRUD with `name` unique constraint. | **Low** | Preserve API-layer filtering stripping `mouLink` for non-`SUPER_ADMIN` roles. |
| 14 | **Delivery calendar** | `services/deliveryEventService.ts`, `app/api/clients/[id]/deliveries/*` (`DeliveryEvent`, `Client`) | `prisma.deliveryEvent` filtered by `clientId` and `date` range (`onDelete: Cascade` from `Client`). | **Low** | Simple relational lookup and date filtering. |
| 15 | **Equipment inventory** | `services/equipmentService.ts`, `app/api/equipment/*` (`Equipment`, `ShootLog`) | Replace `ShootLog.aggregate([$match, $unwind, $group])` with `prisma.shootLogItem.groupBy({ by: ['equipmentId'], where: { shootLog: { status: 'OUT' } }, _sum: { quantity: true } })`. | **Medium** | `totalQuantity >= 1` CHECK constraint recommended at PostgreSQL DDL level. |
| 16 | **Shoot logs** | `services/shootLogService.ts`, `app/api/shoots/*` (`ShootLog`, `Equipment`) | Normalized `shoot_logs` + `shoot_log_items` inside `prisma.$transaction` (with `SERIALIZABLE` or row-level `SELECT ... FOR UPDATE` on `equipment` rows, eliminating the Mongoose `session.withTransaction` fallback). | **High** | High concurrency sensitivity: double-booking gear prevented cleanly using `FOR UPDATE` on selected `Equipment` IDs + transaction + `SystemLock` if desired. |
| 17 | **Login activity** | `services/loginActivityService.ts`, `app/api/login-activity/route.ts`, `lib/auth.ts` (`LoginActivity`, `User`) | `prisma.loginActivity` + `User.lastLoginAt` transactionally/concurrently; 3-second dedup query; `getLoginSummary` rewritten with SQL aggregation / `DISTINCT ON`. | **Medium** | Current `getLoginSummary` uses Mongo aggregation/$lookup semantics (`user` + `LoginActivity`). Requires clean PostgreSQL `LEFT JOIN` / `GROUP BY` / lateral latest query + `LoginActivity.userId` delete policy (`Cascade` vs `SetNull`). |
| 18 | **Chat and conversations** | `services/chatService.ts`, `app/api/chat/*` (`Conversation`, `Message`, `User`) | Normalized `conversations`, `conversation_participants`, `messages`, `message_read_receipts`. Unread batch count uses SQL `GROUP BY` with `NOT EXISTS` on `message_read_receipts`. | **High** | **Schema blocker:** `conversations` partial unique index (`WHERE "isGlobal" = true`) is **MISSING** from `migration.sql`! `getOrCreateDirectConversation` (`$all` + `$size: 2`) requires careful relational query/locking to avoid duplicate DM pairs. High read-receipt row volume. |
| 19 | **WebRTC calls and signaling** | `services/callService.ts`, `services/callEvents.ts`, `app/api/calls/*` (`Call`, `CallSignal`, `User`) | `calls`, `call_participants`, `call_signals` (`payload Json` / `JSONB`). `acceptCall`/`declineCall`/`leaveCall` become transactional updates on `Call` + `CallParticipant`. | **High** | `callEvents` uses in-process Node `EventEmitter` for SSE (`/api/calls/events`). **Critical Hostinger rule:** If deployed with PM2 cluster (`>1` worker), SSE misses events emitted by other workers unless single-process or backed by Postgres `LISTEN/NOTIFY` or Redis Pub/Sub! Remove `CallSignal` 1h TTL assumption via cron cleanup. |
| 20 | **Meetings** | `services/meetingService.ts`, `app/api/meetings/*` (`Meeting`, `Call`) | `meetings` + `meeting_participants` join table; `callService.joinMeetingRoom()` linked via `Meeting.call` / `Call.meetingId`. | **Medium** | Schema currently allows multiple `Call` rows per `meetingId` (1:N in `schema.prisma`, while code assumes 1 active call per meeting). Add partial unique index `WHERE status != 'ENDED'` or enforce in transaction. |
| 21 | **Notifications** | `services/notificationService.ts`, `app/api/notifications/route.ts`, `lib/whatsapp.ts` (`Notification`, `User`) | `prisma.notification` with `dedupeKey @unique` handling `P2002` idempotently; WhatsApp dispatch remains non-blocking post-commit side effect. | **Medium** | **Schema blocker:** Missing `dedupeKey` column + unique index and 4 new `NotificationType` enum values in `prisma/schema.prisma`. |
| 22 | **Reconciliation and scheduled jobs** | `services/reconciliationService.ts`, `app/api/system/reconcile/route.ts`, `lib/distributedLock.ts` (`SystemLock`, `User`, `Task`, `Attendance`, `WorkLog`, etc.) | Replace `SystemLock` Mongo upsert with PostgreSQL atomic upsert (`INSERT ... ON CONFLICT`) or `pg_try_advisory_lock`. Run `reconcileAll()` + expired `PasswordResetOTP` & `CallSignal` pruning via Hostinger `cron`. | **High** | Fix `TaskTimelineEntry.authorId` nullable constraint before migrating `reconcileOverdueTasks()`. `CRON_SECRET` is missing from local `.env.local` and must be provisioned on Hostinger. |

---

## 3. Complexity Distribution

- **High Complexity (`7` modules):** Daily worklogs, Automatic Leave & attendance, Worklog correction requests, Task management, Shoot logs, Chat & conversations, WebRTC calls & signaling, Reconciliation & scheduled jobs *(8 including task/reconciliation overlap)*.
- **Medium Complexity (`8` modules):** Authentication & sessions, Employee management, Task updates & approvals, Task transfers, Leave management, Equipment inventory, Login activity, Meetings, Notifications.
- **Low Complexity (`6` modules):** RBAC & permissions, Department management, Holidays, Client CRM, Delivery calendar.
