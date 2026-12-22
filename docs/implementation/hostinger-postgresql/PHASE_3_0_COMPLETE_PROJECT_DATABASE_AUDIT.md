# AVANFlix Work Tracker — Phase 3.0
# Complete Project & Database Audit (Self-Hosted PostgreSQL on Hostinger)

**Document ID:** `AVANFLIX-P3-0-COMPLETE-AUDIT`  
**Audit Date:** December 7, 2026  
**Audit Mode:** **STRICT READ-ONLY REASSESSMENT** (Zero code, schema, or environment changes performed)  
**Target Hosting & Database Architecture:** Hostinger VPS + Self-Hosted PostgreSQL 16/17 + pgAdmin + Prisma ORM `7.10.1` (`@prisma/adapter-pg`) + Cloudflare R2

---

## 1. Current Application Architecture Inventory

An exhaustive inspection of the repository confirms the application is currently a **100% live MongoDB / Mongoose application** with staged, unapplied Phase 2.1–2.4 PostgreSQL/Prisma/R2 foundation files on the workspace.

### 1.1 Core Technology Stack

| Layer | Technology / Package | Exact Version Observed | File / Evidence |
|:---|:---|:---|:---|
| **Framework** | Next.js (App Router, Turbopack) | `16.2.10` | [package.json](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/package.json#L38) |
| **UI Runtime** | React & React DOM | `19.0.0` | [package.json](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/package.json#L42-L43) |
| **Language** | TypeScript | `^5.6.2` | [package.json](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/package.json#L69) |
| **Node.js (Dev Machine)** | Node.js / npm | `v26.5.0` / `12.0.2` | Local check; prod VPS should pin active Node LTS (`v20.x` or `v22.x`) |
| **Authentication** | Auth.js / `next-auth` | `5.0.0-beta.31` | [lib/auth.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/auth.ts), [auth.config.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/auth.config.ts) |
| **Live Primary Database** | MongoDB + Mongoose ODM | `mongoose ^8.7.0` | [lib/db.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/db.ts) |
| **Target ORM (Staged)** | Prisma ORM + `@prisma/adapter-pg` + `pg` | `7.10.1` / `^8.23.1` | [prisma.config.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/prisma.config.ts), [lib/prisma.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/prisma.ts) |
| **Object Storage** | Cloudflare R2 (S3-compatible) | `@aws-sdk/client-s3 ^3.1177.0` + built-in SigV4 | [lib/storage.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/storage.ts), [app/api/work-logs/attachments/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/work-logs/attachments/route.ts) |
| **Validation / UI / Testing** | Zod, Tailwind CSS, TanStack Query, Vitest, Playwright | `zod ^3.23.8`, `vitest ^5.1.1`, `@playwright/test ^1.65.1` | [package.json](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/package.json) |

### 1.2 Routing, Authentication & Authorization Architecture

- **Middleware / Edge Proxy ([proxy.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/proxy.ts)):**
  - Uses Next.js 16 `proxy` convention wrapping `NextAuth(authConfig).auth`.
  - Matcher: `["/dashboard/:path*", "/api/((?!auth).*)"]` with explicit bypass for `/api/auth` to prevent NextAuth route interception.
  - Public routes: `/login`, `/forgot-password`, `/api/auth`, `/download`.
  - Cron bypass: `/api/system/reconcile` when `Authorization: Bearer ${CRON_SECRET}` matches.
  - Enforces session presence, `isActive !== false` (redirecting disabled users), `SUPER_ADMIN` guard on `/dashboard/employees/new` and `/dashboard/admins`, and `ADMIN`/`SUPER_ADMIN` guard on `/dashboard/employees`.
- **Auth.js Configuration ([lib/auth.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/auth.ts), [auth.config.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/auth.config.ts)):**
  - **Strategy:** Stateless JWT sessions (`maxAge: 8 * 60 * 60` seconds = 8 hours), signed with `AUTH_SECRET || NEXTAUTH_SECRET`.
  - **Credentials Provider:** Normalizes `email.toLowerCase()`, loads `User` (`+passwordHash`), verifies `user.isActive` (throws `"ACCOUNT_DISABLED"`), compares `bcryptjs` hash.
  - **Login Tracking Hook (`events.signIn`):** Extracts client IP (`cf-connecting-ip`, `x-forwarded-for`, `x-real-ip`) and `user-agent`, dynamically imports `@/services/loginActivityService`, writes `LoginActivity`, and updates `User.lastLoginAt`.
  - **Password Reset Flow:** [app/api/auth/forgot-password/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/auth/forgot-password/route.ts), `verify-otp/route.ts`, and `reset-password/route.ts` store hashed 6-digit OTPs and SHA-256 reset tokens in `PasswordResetOTP` (10-minute TTL) and dispatch emails via `lib/mailer.ts` (`nodemailer` SMTP).
- **RBAC ([utils/permissions.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/utils/permissions.ts)):**
  - Three roles: `SUPER_ADMIN`, `ADMIN`, `EMPLOYEE`.
  - Centralized `PERMISSIONS` map + hierarchical scoping helpers: `getWorkLogVisibleRoles()`, `canViewWorkLogOf()`, `canViewShootLogOf()`, `canMonitorChats()`, `canMonitorAllChats()`, `canReviewCorrectionOf()`.

### 1.3 Service Layer, API Routes & Server Actions

- **Server Actions:** `next.config.js` configures `experimental.serverActions.bodySizeLimit: '5mb'`, but application mutations are exposed via **REST-style Next.js Route Handlers** (`63` route files under `app/api/`), NOT Next.js `"use server"` actions.
- **Database Connection ([lib/db.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/db.ts)):** Singleton `global._mongooseCache` using `process.env.MONGODB_URI` with `bufferCommands: false`. Imported across **all 20 services**, `lib/auth.ts`, `lib/distributedLock.ts`, and **11 API route handlers** directly touching Mongoose models.
- **Service Modules (`20` files under `services/`):**
  `attendanceService.ts`, `callEvents.ts` (in-memory SSE EventEmitter), `callService.ts`, `chatService.ts`, `clientService.ts`, `correctionRequestService.ts`, `deliveryEventService.ts`, `equipmentService.ts`, `holidayService.ts`, `leaveService.ts`, `loginActivityService.ts`, `meetingService.ts`, `notificationService.ts`, `reconciliationService.ts`, `settingsService.ts`, `shootLogService.ts`, `taskService.ts`, `transferService.ts`, `userService.ts`, `workLogServices.ts`.
- **Standalone Seed Script:** [scripts/seed-super-admin.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/scripts/seed-super-admin.ts) uses `mongoose` directly to bootstrap the `SUPER_ADMIN` user.

### 1.4 Background Jobs, Scheduling, Real-Time & External Integrations

- **Reconciliation & Cron ([app/api/system/reconcile/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/system/reconcile/route.ts), [services/reconciliationService.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/services/reconciliationService.ts)):**
  - Triggered externally (POST with `Authorization: Bearer ${CRON_SECRET}` or by `SUPER_ADMIN` UI). No `vercel.json` cron exists in the repository; on Hostinger VPS this must be scheduled via Linux `crontab` or a `systemd` timer.
  - Protected by `withDistributedLock("system_reconciliation", ...)` backed by `SystemLock` ([lib/distributedLock.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/distributedLock.ts)) with an in-memory fallback.
  - Executes 3 idempotent tasks in parallel using `Asia/Kolkata` (`lib/timezone.ts`): `reconcileLeaveWindows()`, `reconcileOverdueTasks()`, and `reconcileAutomaticAttendance()`.
- **External Integrations:**
  - **SMTP (`lib/mailer.ts`):** `nodemailer` transactional OTP emails.
  - **WhatsApp Cloud API (`lib/whatsapp.ts`):** Best-effort Graph API template/text alerts invoked inside `notificationService.create()`.
  - **Cloudflare R2 (`app/api/work-logs/attachments/route.ts`, `lib/storage.ts`):** Short-lived (900s) S3 presigned upload/download URLs.
  - **WebRTC STUN/TURN (`hooks/useWebRTCCall.ts`):** Client-side `RTCPeerConnection` using Google STUN + public `openrelay.metered.ca` fallback + optional custom `NEXT_PUBLIC_TURN_*` relay, with 1.5s polling of `CallSignal` and SSE incoming call events (`app/api/calls/events/route.ts`).
  - **Rate Limiting (`lib/rateLimit.ts`):** Bounded in-memory sliding window (`MAX_BUCKETS = 10_000`) + optional `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` async mode. Note `forgot-password` / `verify-otp` / `reset-password` use synchronous in-memory `rateLimit()`.

---

## 2. Complete Database Inventory (25 Mongoose Models)

Live database row counts were **not** queried during this strict read-only audit to avoid connecting to or altering any live MongoDB/Supabase environment. Growth profiles reflect workspace operational patterns.

| # | Model (`models/*.ts`) | Key Fields & Types | Required / Defaults | Unique & Indexes | References (`ref`) | Embedded Docs / Arrays | Lifecycle & Used By |
|:---:|:---|:---|:---|:---|:---|:---|:---|
| 1 | `User` | `name`, `firstName`, `lastName`, `employeeId`, `email`, `passwordHash` (`select:false`), `role`, `department`, `designation`, `joiningDate`, `endDate`, `isActive`, `availabilityStatus`, `availability`, `leaveFrom`, `leaveTo`, `leaveReason`, `phone`, `whatsappOptIn`, `lastLoginAt`, timestamps | Req: `name`, `email`, `passwordHash`, `role`. Defaults: `role="EMPLOYEE"`, `isActive=true`, `availabilityStatus="ACTIVE"`, `availability="AVAILABLE"`, `whatsappOptIn=true`, `endDate/leaveFrom/leaveTo/lastLoginAt=null`, `leaveReason=""` | `email` (unique + idx), `employeeId` (unique sparse), `availabilityStatus` (idx), `availability` (idx), text idx `{name, email, department}` | Self/External targets from most tables | None | Prefer soft-deactivation (`isActive=false`) over delete. Used by `lib/auth.ts`, `userService`, `loginActivityService`, `attendanceService`, `leaveService`, `reconciliationService`, `chatService`, `callService`, `app/api/auth/*`, `scripts/seed-super-admin.ts`. |
| 2 | `AppSettings` | `key`, `leaveApprover`, `leaveApproverName`, timestamps | Req: `key`. Default: `key="global"` | `key` (unique) | `leaveApprover -> User` | None | Singleton configuration row. Used by `settingsService`. |
| 3 | `Department` | `name`, `description`, `createdAt` | Req: `name` | `name` (unique) | None (referenced by string `department` across `User`, `Task`, etc.) | None | Lookup catalog. Used by `app/api/departments/route.ts`. |
| 4 | `Holiday` | `title`, `date`, `description`, `type`, `createdBy`, `createdByName`, timestamps | Req: `title`, `date`, `createdBy`, `createdByName`. Default: `type="PUBLIC"` | `date` (idx) | `createdBy -> User` | None | Calendar non-working dates. Used by `holidayService`, `attendanceService`, `correctionRequestService`, `workLogServices`. |
| 5 | `SystemLock` | `key`, `lockedBy`, `lockedAt`, `lockedUntil`, timestamps | Req: all 4 core fields | `key` (unique + idx) | None | None | Distributed lease mutex. Used by `lib/distributedLock.ts` (`reconciliation`, `shootLog`). |
| 6 | `PasswordResetOTP` | `email`, `otpHash`, `attempts`, `verified`, `resetTokenHash`, `expiresAt`, `createdAt` | Req: `email`, `otpHash`, `expiresAt`. Defaults: `attempts=0`, `verified=false` | `email` (idx), `expiresAt` (`expireAfterSeconds: 0` TTL index) | None | None | Deleted on consumption (`deleteMany` / `deleteOne`) or Mongo TTL. Used by `app/api/auth/forgot-password`, `verify-otp`, `reset-password`. |
| 7 | `Client` | `name`, `description`, `isActive`, `deckLink`, `deliverablesLink`, `contentLink`, `mouLink`, `createdBy`, `createdByName`, timestamps | Req: `name`, `createdBy`, `createdByName`. Default: `isActive=true` | `name` (unique) | `createdBy -> User` | None | Cascade deletes `DeliveryEvent` manually or via FK. `mouLink` restricted to `SUPER_ADMIN` at API layer. Used by `clientService`. |
| 8 | `DeliveryEvent` | `client`, `title`, `date`, `description`, `createdBy`, `createdByName`, timestamps | Req: `client`, `title`, `date`, `createdBy`, `createdByName` | `client` (idx), `date` (idx) | `client -> Client`, `createdBy -> User` | None | Used by `deliveryEventService`. |
| 9 | `Equipment` | `name`, `category`, `code`, `notes`, `totalQuantity`, `isActive`, `createdBy`, `createdByName`, timestamps | Req: `name`, `createdBy`, `createdByName`. Defaults: `category="OTHER"`, `totalQuantity=1` (`min:1`), `isActive=true` | None beyond `_id` | `createdBy -> User` | None | Inventory catalog; restrict delete if active in `ShootLog`. Used by `equipmentService`, `shootLogService`. |
| 10 | `ShootLog` | `shootTitle`, `shootDate`, `location`, `takenBy`, `takenByName`, `takenByRole`, `items`, `status`, `checkedOutAt`, `returnedAt`, `returnNote`, timestamps | Req: `shootTitle`, `shootDate`, `takenBy*`, `items` (`length>0`). Defaults: `status="OUT"`, `checkedOutAt=now` | `takenBy` (idx), `status` (idx) | `takenBy -> User`; `items[].equipment -> Equipment` | **`items[]` subdoc** (`_id:false`): `equipment`, `equipmentName`, `category`, `quantity`, `takeNote`, `returnCondition`, `returnNote` | Atomic checkout/return via lock + transaction. Used by `shootLogService`, `equipmentService`. |
| 11 | `Task` | `title`, `description`, `priority`, `department`, `assignedTo`, `createdBy`, `startDate`, `deadline`, `estimatedHours`, `status`, `stage`, `completionPercent`, `remarks`, `currentIssue`, `stageLink`, `stageLinks`, `stageNote`, `timeSpentMinutes`, `delaySubmission`, `pendingUpdate`, `timeline`, `estimatedCompletionDate`, `lastUpdatedBy`, `lastUpdatedAt`, timestamps | Req: `title`, `description`, `department`, `assignedTo`, `createdBy`, `startDate`, `deadline`. Defaults: `priority="MEDIUM"`, `status="PENDING"`, `stage="CHECKLIST"`, `completionPercent=0`, `timeSpentMinutes=0`, `stageLinks=[]`, `timeline=[]` | `assignedTo` (idx), `status` (idx), `stage` (idx), text idx `{title, description}` | `assignedTo -> User`, `createdBy -> User`, `lastUpdatedBy -> User`, embedded `author/reviewedBy/submittedBy -> User` | **`stageLinks: String[]`**, **`delaySubmission`** (1:1 subdoc), **`pendingUpdate`** (1:1 staging subdoc), **`timeline[]`** (audit subdoc array; `author` can be `null` on system overdue updates!) | Core work entity. Used by `taskService`, `transferService`, `reconciliationService`. |
| 12 | `TaskUpdate` | `task`, `updatedBy`, `status`, `progressPercent`, `workDone`, `comment`, `issueDescription`, `timeSpentMinutes`, `estimatedCompletionDate`, `createdAt` | Req: `task`, `updatedBy` | `task` (idx) | `task -> Task`, `updatedBy -> User` | None | Immutable audit history of approved/admin updates. Used by `taskService`. |
| 13 | `TransferRequest` | `task`, `requestedBy*`, `transferTo*`, `reason`, `requestedAt`, `status`, `approvedBy*`, `approvedDate`, `previousAssignee`, timestamps | Req: `task`, `requestedBy*`, `transferTo*`, `reason`, `previousAssignee`. Default: `status="PENDING"`, `requestedAt=now` | `task` (idx), `status` (idx) | `task -> Task`, `requestedBy/transferTo/approvedBy/previousAssignee -> User` | None | Used by `transferService`. |
| 14 | `WorkLog` | `employee`, `date`, `dateKey`, `tasks`, `activities`, `summary`, `progress`, `status`, `blockers`, `notes`, `expectedCompletionDate`, `source`, `correctionRequest`, `submittedAt`, `lastUpdatedAt`, timestamps | Req: `employee`, `date`, `summary`. Defaults: `progress=0`, `status="WORKING"`, `source="MANUAL"`, `activities=[]`, `correctionRequest=null`, `submittedAt/lastUpdatedAt=now` | `{employee, date}` (unique), `{employee, dateKey}` (unique sparse), `lastUpdatedAt:-1`, `date` (idx), `dateKey` (idx) | `employee -> User`, `tasks[] -> Task`, `activities[].task -> Task`, `correctionRequest -> WorkLogCorrectionRequest` | **`tasks: ObjectId[]`**, **`activities[]` subdoc** (`title`, `description`, `task`, `status`, `durationMinutes`) | 1 log per employee per IST date. Used by `workLogServices`, `attendanceService`, `correctionRequestService`. |
| 15 | `LeaveRequest` | `requestedBy*`, `department`, `leaveFrom`, `leaveTo`, `reason`, `status`, `reviewedBy*`, `reviewedAt`, `reviewNote`, `withdrawnBy`, `withdrawnAt`, `withdrawalReason`, timestamps | Req: `requestedBy*`, `leaveFrom`, `leaveTo`, `reason`, `status`. Default: `status="PENDING"` | `{requestedBy, createdAt:-1}`, `{status, createdAt}`, `{requestedBy, status, leaveFrom, leaveTo}`, `{status, leaveFrom, leaveTo}` | `requestedBy/reviewedBy/withdrawnBy -> User` | None | Used by `leaveService`, `attendanceService`, `workLogServices`, `correctionRequestService`. |
| 16 | `Conversation` | `type`, `isGlobal`, `name`, `participants`, `createdBy`, `lastMessageText`, `lastMessageAt`, `lastMessageBy`, timestamps | Req: `type`, `participants`. Defaults: `type="DIRECT"`, `isGlobal=false`, `lastMessageText=""` | `{participants, updatedAt:-1}`, `{isGlobal}` (`unique:true, partialFilterExpression:{isGlobal:true}`) | `participants[] -> User`, `createdBy/lastMessageBy -> User` | **`participants: ObjectId[]`** | Used by `chatService`. |
| 17 | `Message` | `conversation`, `sender`, `content`, `readBy`, `createdAt` | Req: `conversation`, `sender`, `content` (`maxlength:4000`) | `{conversation, createdAt:1}` | `conversation -> Conversation`, `sender -> User`, `readBy[] -> User` | **`readBy: ObjectId[]`** | High-volume append-only chat table. Used by `chatService`. |
| 18 | `Call` | `type`, `callType`, `conversation`, `meeting`, `initiator`, `participants`, `status`, `startedAt`, `endedAt`, timestamps | Req: `type`, `initiator`. Defaults: `callType="VIDEO"`, `status="RINGING"` | `meeting` (idx), `status` (idx), `{"participants.user", status}` | `conversation -> Conversation`, `meeting -> Meeting`, `initiator -> User`, `participants[].user -> User` | **`participants[]` subdoc**: `user`, `status`, `joinedAt`, `leftAt` | Used by `callService`, `meetingService`. |
| 19 | `CallSignal` | `call`, `from`, `to`, `type`, `payload`, `createdAt` | Req: `call`, `from`, `to`, `type`, `payload` (`Mixed`) | `{call, to, createdAt:1}`, `createdAt` (`expireAfterSeconds: 3600` TTL index) | `call -> Call`, `from/to -> User` | `payload: Schema.Types.Mixed` | Ephemeral WebRTC SDP/ICE polling signals; auto-deleted after 1h. Used by `callService`. |
| 20 | `Meeting` | `title`, `description`, `organizer`, `participants`, `scheduledAt`, `durationMinutes`, `meetingType`, `callType`, `externalLink`, `status`, `call`, timestamps | Req: `title`, `organizer`, `participants`, `scheduledAt`, `durationMinutes`, `meetingType`. Defaults: `durationMinutes=30`, `meetingType="IN_APP"`, `callType="VIDEO"`, `status="SCHEDULED"` | `{organizer, scheduledAt:-1}`, `{participants, scheduledAt:-1}`, `status` (idx) | `organizer -> User`, `participants[] -> User`, `call -> Call` | **`participants: ObjectId[]`** | Used by `meetingService`. |
| 21 | `Notification` | `recipient`, `title`, `message`, `type`, `relatedTask`, `dedupeKey`, `isRead`, `createdAt` | Req: `recipient`, `title`, `message`. Defaults: `type="GENERAL"`, `isRead=false` | `recipient` (idx), `dedupeKey` (unique sparse) | `recipient -> User`, `relatedTask -> Task` | None | Deduplication via `dedupeKey` (catch E11000). **19 enum values** (incl. 4 new attendance/correction types). Used by `notificationService`. |
| 22 | `LoginActivity` | `user`, `userName`, `userEmail`, `userRole`, `employeeId`, `department`, `loginAt`, `ipAddress`, `userAgent`, `browser`, `os`, `device`, `status`, timestamps | Req: `user`, `userName`, `userEmail`, `userRole`, `loginAt`, `status`. Defaults: `"Unknown"`, `device="unknown"`, `status="SUCCESS"` | `{user, loginAt:-1}`, `{department, loginAt:-1}`, `{userRole, loginAt:-1}`, `{loginAt:-1}` | `user -> User` | None | Append-only audit log with denormalized identity snapshot. Used by `loginActivityService`, `lib/auth.ts`. |
| 23 | `Attendance` | `employee`, `employeeName`, `employeeCode`, `department`, `date`, `dateKey`, `status`, `source`, `workLog`, `leaveRequest`, `correctionRequest`, `approvedBy`, `approvedByName`, `markedAt`, `notes`, timestamps | Req: `employee`, `employeeName`, `date`, `dateKey`, `status`, `source`, `markedAt`. Defaults: nullable links, `markedAt=now` | `{employee, dateKey}` (unique), `{dateKey, status}`, `{department, dateKey}` | `employee/approvedBy -> User`, `workLog -> WorkLog`, `leaveRequest -> LeaveRequest`, `correctionRequest -> WorkLogCorrectionRequest` | None | **Missing from Phase 2.4 Prisma schema.** Authoritative IST daily status. Used by `attendanceService`, `workLogServices`, `correctionRequestService`, `leaveService`. |
| 24 | `AttendanceAuditLog` | `attendance`, `employee`, `employeeName`, `date`, `dateKey`, `actor`, `actorName`, `actorRole`, `action`, `source`, `previousStatus`, `newStatus`, `reason`, `correctionRequest`, `workLog`, `occurredAt`, `createdAt` | Req: `employee*`, `date`, `dateKey`, `actorName`, `actorRole`, `action`, `source`, `previousStatus`, `newStatus`, `reason`, `occurredAt` | `{employee, dateKey, occurredAt}`, `{dateKey, action}`, `attendance` (idx) | `attendance -> Attendance`, `employee/actor -> User`, `correctionRequest -> WorkLogCorrectionRequest`, `workLog -> WorkLog` | None | **Missing from Phase 2.4 Prisma schema.** Immutable audit trail. Used by `attendanceService`, `workLogServices`, `correctionRequestService`. |
| 25 | `WorkLogCorrectionRequest` | `employee*`, `department`, `date`, `dateKey`, `reason`, `workPerformed`, `tasks`, `taskReferenceText`, `activities`, `attachment`, `attendanceStatusAtRequest`, `status`, `submittedAt`, `reviewedBy*`, `reviewedAt`, `reviewRemarks`, `createdWorkLog`, timestamps | Req: `employee*`, `date`, `dateKey`, `reason`, `workPerformed`, `status`, `submittedAt`. Defaults: `tasks=[]`, `activities=[]`, `attendanceStatusAtRequest="LEAVE"`, `status="PENDING"` | `{employee, dateKey}` (**unique partial**: `status="PENDING"`), `{status, submittedAt:-1}`, `{employee, submittedAt:-1}` | `employee/reviewedBy -> User`, `tasks[] -> Task`, `activities[].task -> Task`, `createdWorkLog -> WorkLog` | **`tasks: ObjectId[]`**, **`activities[]` subdoc**, **`attachment` subdoc** (`key`, `url`, `filename`, `contentType`, `size`) | **Missing from Phase 2.4 Prisma schema.** Atomic approval creates `WorkLog`, upserts `Attendance`, logs `AttendanceAuditLog`. Used by `correctionRequestService`, `attendanceService`, `app/api/work-logs/attachments/route.ts`. |

---

## 3. MongoDB-Specific Operations Requiring Conversion

| MongoDB / Mongoose Construct | Exact Locations Observed | Target PostgreSQL / Prisma Translation |
|:---|:---|:---|
| **`ObjectId` & String Coercion** | `mongoose.Types.ObjectId` in `chatService.ts:207-209`, string/ObjectId equality checks across all 20 services | Deterministic RFC 4122 UUIDv5 strings mapped from 24-char hex ObjectIds (`@db.Uuid` in PostgreSQL). Replace `.toString()` / `_id` serialization uniformly (`id` <-> `_id` DTO compatibility or API normalization). |
| **`.populate()` Joins** | `taskService.ts`, `transferService.ts`, `workLogServices.ts`, `leaveService.ts`, `correctionRequestService.ts` | Prisma `include` / `select` relational joins (typed SQL `LEFT/INNER JOIN`). |
| **Aggregation Pipelines (`$match`, `$group`, `$unwind`, `$sort`, `$first`)** | `attendanceService.ts:480` (`WorkLogCorrectionRequest.aggregate`), `chatService.ts:204` (`Message.aggregate` unread counts), `equipmentService.ts:8` (`ShootLog.aggregate` with `$unwind`), `workLogServices.ts:292` (`WorkLog.aggregate` latest per employee), `loginActivityService.ts` (`$lookup` / grouping) | Relational SQL `GROUP BY`, `SUM()`, `DISTINCT ON ("employeeId")` (`$queryRaw` for `WorkLog` latest-per-employee), or Prisma `groupBy` / `aggregate` queries on normalized child tables (`shoot_log_items`, `message_read_receipts`, `work_log_tasks`). |
| **Embedded Documents & Subdoc Arrays** | `Task.timeline`, `Task.delaySubmission`, `Task.pendingUpdate`, `ShootLog.items`, `WorkLog.activities`, `WorkLogCorrectionRequest.activities` & `attachment`, `Call.participants` | Normalized child tables (`task_timeline_entries`, `task_delay_submissions`, `task_pending_updates`, `shoot_log_items`, `work_log_activities`, `work_log_correction_activities`, `call_participants`) + discrete columns or JSONB for `attachment`. |
| **Array Ref Fields (`ObjectId[]`)** | `WorkLog.tasks`, `WorkLogCorrectionRequest.tasks`, `Conversation.participants`, `Message.readBy`, `Meeting.participants` | Explicit relational M:N join tables (`work_log_tasks`, `conversation_participants`, `message_read_receipts`, `meeting_participants`, `work_log_correction_tasks`). |
| **Atomic Array Operators (`$push`, `$addToSet`, `$all`, `$size`)** | `chatService.ts:70` (`$all` + `$size:2` for 1:1 conversation), `chatService.ts:188` (`$addToSet` readBy), `taskService.ts` / `transferService.ts` / `reconciliationService.ts` (`$push` timeline), `callService.ts:32` (`$all`) | Standard relational `INSERT ... ON CONFLICT DO NOTHING` (for `message_read_receipts`), `create` on `task_timeline_entries`, and `GROUP BY` / `EXISTS` joins for 1:1 `DIRECT` conversations (`COUNT(userId) = 2`). |
| **MongoDB Transactions (`startSession` / `withTransaction`)** | `correctionRequestService.ts:28-66`, `shootLogService.ts:30-101` (currently with graceful non-replica-set fallback) | Native PostgreSQL ACID transactions via `prisma.$transaction(async (tx) => { ... })` — 100% deterministic rollback without replica-set fallback hacks. |
| **TTL Indexes (`expireAfterSeconds`)** | `PasswordResetOTP.expiresAt` (`0`), `CallSignal.createdAt` (`3600`) | PostgreSQL has no native row-level TTL. Filter `expiresAt > NOW()` in queries AND run periodic `DELETE` inside the Hostinger cron (`/api/system/reconcile` or dedicated PostgreSQL cleanup cron). |
| **Partial & Sparse Unique Indexes** | `Conversation.isGlobal` (`partialFilterExpression`), `WorkLogCorrectionRequest` (`employee+dateKey` where `status='PENDING'`), `User.employeeId`, `Notification.dedupeKey`, `WorkLog.dateKey` | Standard PostgreSQL `UNIQUE` allows multiple `NULL`s automatically (covers `employeeId`, `dedupeKey`, `dateKey`). Partial unique indexes (`WHERE "isGlobal" = true`, `WHERE status = 'PENDING'`) require custom SQL in Prisma `migration.sql`. |
| **Regex / Text Indexes** | `UserSchema`, `TaskSchema` text indexes; `$regex` + `$options: "i"` across `userService.ts`, `taskService.ts`, `workLogServices.ts`, `loginActivityService.ts` | Prisma `contains` with `mode: "insensitive"` (`ILIKE` in Postgres), optionally backed by `pg_trgm` GIN indexes if table size grows. |
| **Atomic Lease Lock (`findOneAndUpdate`)** | `lib/distributedLock.ts` (`SystemLock`) | `INSERT ... ON CONFLICT (key) DO UPDATE ... WHERE locked_until <= NOW()` raw SQL, or PostgreSQL session-level `pg_try_advisory_lock`. |

---

## 4. Environment Variable Audit & Proposed Hostinger `.env.example`

Inspection of `.env.local`, `.env.example`, and all `process.env.*` usages (without inspecting or printing secret values):

| Classification | Variable Name | Present in `.env.local` | Present in `.env.example` | Code Usage & Hostinger Status |
|:---|:---|:---:|:---:|:---|
| **App Authentication** | `AUTH_SECRET`, `NEXTAUTH_SECRET` | Yes | Yes | Auth.js v5 JWT signing (`auth.config.ts`). Keep. |
| **App Authentication** | `AUTH_URL`, `NEXTAUTH_URL` | Yes | Yes | Canonical HTTPS origin on Hostinger (`https://tracker.yourdomain.com`). Keep. |
| **App Auth Seed** | `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` | Yes | Yes | Initial admin bootstrap only (`scripts/seed-super-admin.ts`). **Remove plaintext logging.** |
| **MongoDB Legacy** | `MONGODB_URI` | Yes | Yes | Legacy live DB (`lib/db.ts`). Needed for ETL source & rollback window; retire post-cutover. |
| **Prisma / PostgreSQL** | `DATABASE_URL` | Yes | Yes | Primary app connection string (`lib/prisma.ts`). Update to Hostinger PostgreSQL (`127.0.0.1:5432` or VPC IP with app role). |
| **Prisma / PostgreSQL** | `PG_POOL_MAX` | No (default `10`) | No | Used in `lib/prisma.ts:31`. Explicit inclusion recommended on Hostinger. |
| **Supabase-Specific (Retire)** | `DIRECT_URL` | Yes | Yes | Referenced in `prisma.config.ts:15` (Supabase pooler vs direct port 5432 workaround). On Hostinger without external pooler, consolidate or reserve for dedicated migration role (`MIGRATION_DATABASE_URL` / `DIRECT_URL`). |
| **Cloudflare R2** | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_REGION` | Yes | Yes | Permanent private object storage (`lib/storage.ts`, `app/api/work-logs/attachments/route.ts`). Keep. |
| **Cloudflare R2 (Naming Mismatch)** | `R2_ENDPOINT_URL` vs `R2_ENDPOINT` | `R2_ENDPOINT_URL` | `R2_ENDPOINT` | Standardize to `R2_ENDPOINT` (code reads both `R2_ENDPOINT \|\| R2_ENDPOINT_URL`). |
| **Notifications (SMTP)** | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Yes | Yes | OTP email delivery (`lib/mailer.ts`). Keep. |
| **Notifications (WhatsApp)** | `WHATSAPP_ENABLED`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_API_VERSION`, `WHATSAPP_MESSAGE_MODE`, `WHATSAPP_TEMPLATE_NAME`, `WHATSAPP_TEMPLATE_LANG` | Yes | Yes | Best-effort WhatsApp alerts (`lib/whatsapp.ts`). Keep. |
| **Cron / Reconciliation** | `CRON_SECRET` | **Missing in `.env.local`** | Yes | Bearer token protecting `POST /api/system/reconcile` (`proxy.ts`, `route.ts`). **Must be set in Hostinger production `.env`.** |
| **WebRTC (Public Client)** | `NEXT_PUBLIC_TURN_URL`, `NEXT_PUBLIC_TURN_USERNAME`, `NEXT_PUBLIC_TURN_CREDENTIAL` | Yes | Yes | Intentional client-exposed ICE/TURN config (`hooks/useWebRTCCall.ts`). Keep. |
| **Rate Limit / Proxy / Runtime** | `TRUST_PROXY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `NODE_ENV`, `VERCEL`, `CF_PAGES` | No | No | `TRUST_PROXY=true` required behind Hostinger Nginx reverse proxy (`lib/rateLimit.ts:154`). |

### 4.1 Proposed Sanitized `.env.example` (For Future Hostinger Architecture — Documented Only)

```dotenv
# ==========================================
# Application Runtime & Auth.js
# ==========================================
NODE_ENV="production"
AUTH_SECRET="replace-with-openssl-rand-base64-32"
NEXTAUTH_SECRET="replace-with-same-secret-if-legacy-fallback-needed"
AUTH_URL="https://worktracker.yourdomain.com"
NEXTAUTH_URL="https://worktracker.yourdomain.com"
TRUST_PROXY="true"

# ==========================================
# Hostinger Self-Hosted PostgreSQL (Prisma 7)
# ==========================================
# Least-privilege runtime role connecting over localhost / private VPC
DATABASE_URL="postgresql://avanflix_app:CHANGE_ME@127.0.0.1:5432/avanflix_work_tracker?schema=public"
# Dedicated migration/owner role used strictly by Prisma CLI (`prisma.config.ts`)
DIRECT_URL="postgresql://avanflix_migrator:CHANGE_ME@127.0.0.1:5432/avanflix_work_tracker?schema=public"
PG_POOL_MAX="10"
# Enable only if PostgreSQL is on a separate host over TLS:
# PG_SSL="true"

# ==========================================
# Legacy MongoDB (Only needed during migration & rollback window)
# ==========================================
# MONGODB_URI="mongodb+srv://user:pass@cluster.mongodb.net/avanflix"

# ==========================================
# Cloudflare R2 Private Object Storage
# ==========================================
R2_ACCOUNT_ID="your-cloudflare-account-id"
R2_ACCESS_KEY_ID="your-r2-access-key-id"
R2_SECRET_ACCESS_KEY="your-r2-secret-access-key"
R2_BUCKET_NAME="avanflix-work-tracker-prod"
R2_ENDPOINT="https://your-cloudflare-account-id.r2.cloudflarestorage.com"
R2_REGION="auto"

# ==========================================
# Cron & Reconciliation Security
# ==========================================
CRON_SECRET="replace-with-openssl-rand-hex-32"

# ==========================================
# Transactional Email (SMTP) & WhatsApp
# ==========================================
SMTP_HOST="smtp.example.com"
SMTP_PORT="587"
SMTP_SECURE="false"
SMTP_USER="noreply@example.com"
SMTP_PASSWORD="CHANGE_ME"
SMTP_FROM="noreply@example.com"

WHATSAPP_ENABLED="false"
WHATSAPP_API_VERSION="v20.0"
WHATSAPP_PHONE_NUMBER_ID=""
WHATSAPP_ACCESS_TOKEN=""
WHATSAPP_MESSAGE_MODE="template"
WHATSAPP_TEMPLATE_NAME="work_notification"
WHATSAPP_TEMPLATE_LANG="en_US"

# ==========================================
# WebRTC TURN Server (Browser-Visible)
# ==========================================
NEXT_PUBLIC_TURN_URL=""
NEXT_PUBLIC_TURN_USERNAME=""
NEXT_PUBLIC_TURN_CREDENTIAL=""

# ==========================================
# Initial Bootstrap Only (Remove/Rotate after first deploy)
# ==========================================
SUPER_ADMIN_EMAIL="admin@avanflix.com"
SUPER_ADMIN_PASSWORD="CHANGE_ON_FIRST_LOGIN"
```
