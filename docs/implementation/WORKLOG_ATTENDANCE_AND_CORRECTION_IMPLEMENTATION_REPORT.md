# AVANFlix Work Tracker — Worklog, Automatic Leave & Correction Request Implementation Report

**Document ID:** `AVANFLIX-WORKLOG-ATTENDANCE-CORRECTION`  
**Date:** December 5, 2026  
**Database Engine:** MongoDB 8.x with Mongoose 8.7.0 (`lib/db.ts`)  
**Timezone Standard:** `Asia/Kolkata` (IST) for business dates & display, UTC persisted in database  

---

## 1. Existing Architecture Inspected

Before modifying any source files, the existing repository structure and business logic were thoroughly inspected:
- **Database Layer (`lib/db.ts`, `models/`):** Verified the live application uses MongoDB/Mongoose (PostgreSQL migration in Phase 2.4 remains pending deployment). All changes were built strictly on Mongoose schemas without introducing premature Prisma/PostgreSQL runtime dependencies.
- **WorkLog System (`models/WorkLog.ts`, `services/workLogServices.ts`, `app/api/work-logs/**`, `components/forms/WorkLogForm.tsx`, `components/dashboard/TeamWorkLogCalendars.tsx`):**
  - `WorkLog` previously lacked IST date-key normalization, allowed multi-day direct backfilling via `WORK_LOG_EDIT_WINDOW_DAYS = 5`, and had no structured `activities` support.
  - `TeamWorkLogCalendars.tsx` required manually selecting an employee from a `<Select>` dropdown before viewing worklog activity.
- **Reconciliation & Cron Infrastructure (`services/reconciliationService.ts`, `app/api/system/reconcile/route.ts`, `lib/distributedLock.ts`):**
  - Existing distributed-lock-protected reconciliation runner (`reconcileAll()`) was extended for automatic attendance marking instead of introducing a conflicting cron framework.
- **Leave, Holiday, Notification & R2 Storage Modules (`models/LeaveRequest.ts`, `models/Holiday.ts`, `services/notificationService.ts`, `lib/storage.ts`):**
  - Reused approved `LeaveRequest` overlap logic, company `Holiday` exclusions, WhatsApp+in-app `notificationService`, and existing Cloudflare R2 presigned URL utilities (`work-logs/attachments` prefix).

---

## 2. Files Created & Modified

### Created Files
- `lib/timezone.ts` — Centralized `Asia/Kolkata` (IST) utility for date-key resolution, UTC day bounds, day-closure checks, Sunday checks, and IST formatting.
- `models/Attendance.ts` — Daily attendance records (`PRESENT` | `LEAVE`) with unique `(employee, dateKey)` constraint.
- `models/AttendanceAuditLog.ts` — Immutable append-only audit trail for automatic leaves, worklog submissions, and correction decisions.
- `models/WorkLogCorrectionRequest.ts` — Missed-worklog correction request schema with DB-level partial unique index preventing duplicate `PENDING` requests per employee/date.
- `services/attendanceService.ts` — End-of-day IST automatic leave marking job, Admin/Super Admin attendance overview, department statistics, and employee attendance queries.
- `services/correctionRequestService.ts` — Correction request validation, transactional approval (`WorkLog` + `Attendance` + `AttendanceAuditLog`), rejection handling, and RBAC-scoped queries.
- `app/api/work-logs/recent/route.ts` — Automatic employee-wise latest worklog endpoint with RBAC scoping & filters.
- `app/api/work-logs/corrections/route.ts` — List & submit correction requests.
- `app/api/work-logs/corrections/[id]/route.ts` — Inspect, cancel, approve, or reject correction requests.
- `app/api/work-logs/attachments/route.ts` — Presigned R2 upload/download endpoints for correction request attachments (`work-logs/attachments`).
- `app/api/attendance/route.ts` — Role-scoped attendance overview & employee attendance history endpoint.
- `components/work-log/RecentWorkLogsPanel.tsx` — Employee-wise recent worklog panel (no member selection dropdown required).
- `components/work-log/CorrectionRequestModal.tsx` — Employee correction request submission modal.
- `components/work-log/CorrectionRequestsPanel.tsx` — Unified employee correction history and admin approval/rejection panel.
- `tests/unit/workLogAttendanceAndCorrection.test.ts` — 17 unit tests covering all 16 required business, RBAC, transaction, and IST midnight boundary requirements.
- `tests/e2e/worklog-attendance.spec.ts` — Playwright dashboard layout & zero-overflow verification tests.

### Modified Files
- `lib/utils.ts` — Updated `formatDate` and `formatDateTime` to default to `Asia/Kolkata` (`APP_TIMEZONE`).
- `models/User.ts` — Added optional `endDate` field for employment end-date checks.
- `models/WorkLog.ts` — Added `dateKey`, `activities`, `source`, `correctionRequest`, `lastUpdatedAt`, and sparse unique `(employee, dateKey)` index.
- `models/Notification.ts` & `services/notificationService.ts` — Added `AUTO_LEAVE_MARKED`, `WORKLOG_CORRECTION_SUBMITTED`, `WORKLOG_CORRECTION_APPROVED`, `WORKLOG_CORRECTION_REJECTED` types and sparse unique `dedupeKey` for idempotent notifications.
- `types/index.ts`, `utils/permissions.ts`, `lib/validations.ts` — Added TypeScript types, RBAC permissions (`canReviewCorrectionOf`), and Zod schemas.
- `services/workLogServices.ts`, `services/reconciliationService.ts`, `services/loginActivityService.ts` — Enforced IST today-only normal submission, multi-activity support, automatic employee-wise recent worklog aggregation, auto-attendance reconciliation hook, and IST date bounds on login activity filters.
- `app/api/work-logs/route.ts`, `app/api/work-logs/[id]/route.ts`, `app/api/work-logs/calendar/route.ts`, `app/api/system/reconcile/route.ts` — Updated API handlers to enforce one-day IST rules, duplicate rejection (`409`), RBAC isolation (`403`), and reconciliation triggers.
- `hooks/useWorkLogs.ts`, `components/forms/WorkLogForm.tsx`, `components/dashboard/WorkLogCalendar.tsx`, `components/dashboard/TeamWorkLogCalendars.tsx`, `components/dashboard/EmployeeOverview.tsx`, `components/dashboard/AdminOverview.tsx`, `app/dashboard/work-log/page.tsx`, `app/dashboard/login-activity/page.tsx` — Updated employee/admin dashboards, multi-activity worklog form, calendar correction click-through, and IST display labels.
- `tests/unit/reconciliation.test.ts` — Added mock for `reconcileAutomaticAttendance` in distributed lock isolation test.

---

## 3. Database Model Changes

1. **`WorkLog`:** Preserves `{ employee: 1, date: 1 }` unique index, adds sparse unique `{ employee: 1, dateKey: 1 }`, `activities` array (`title`, `description`, `task`, `status`, `durationMinutes`), `source` (`MANUAL` | `CORRECTION_REQUEST`), `correctionRequest`, and `lastUpdatedAt`.
2. **`Attendance`:** Enforces unique `{ employee: 1, dateKey: 1 }` (`status`: `PRESENT` | `LEAVE`; `source`: `WORKLOG_SUBMISSION` | `AUTO_WORKLOG_MISSING` | `APPROVED_LEAVE_REQUEST` | `CORRECTION_APPROVAL`).
3. **`AttendanceAuditLog`:** Append-only audit collection capturing `employee`, `dateKey`, `actor`, `actorRole`, `action`, `source`, `previousStatus`, `newStatus`, `reason`, `correctionRequest`, `workLog`, and UTC `occurredAt`.
4. **`WorkLogCorrectionRequest`:** Enforces partial unique `{ employee: 1, dateKey: 1 }` where `status === "PENDING"`, storing `reason`, `workPerformed`, `tasks`, `taskReferenceText`, `activities`, `attachment`, `attendanceStatusAtRequest`, `status` (`PENDING` | `APPROVED` | `REJECTED` | `CANCELLED`), and reviewer metadata.
5. **`Notification`:** Sparse unique `dedupeKey` prevents duplicate alert records during cron retries.
6. **`User`:** Optional `endDate` alongside existing `joiningDate`.

---

## 4. API Endpoints & Authorization

| Endpoint | Methods | Authorization & Scope |
| :--- | :--- | :--- |
| `/api/work-logs` | `GET`, `POST` | Authenticated user. `GET` restricts `EMPLOYEE` to self (`403` on cross-employee query). `POST` restricts normal creation to today's IST date and rejects duplicates (`409`). |
| `/api/work-logs/[id]` | `GET`, `PATCH`, `DELETE` | `PATCH` permitted only to owner on today's IST worklog. `DELETE` restricted to Admin/Super Admin within scope. |
| `/api/work-logs/recent` | `GET` | `ADMIN` (sees `EMPLOYEE` logs) & `SUPER_ADMIN` (sees `ADMIN` + `EMPLOYEE`). `EMPLOYEE` denied (`403`). |
| `/api/work-logs/corrections` | `GET`, `POST` | `GET` scoped (`EMPLOYEE` own; `ADMIN` employees + own; `SUPER_ADMIN` all). `POST` restricted to `EMPLOYEE`/`ADMIN` for own missed past working IST dates. |
| `/api/work-logs/corrections/[id]` | `GET`, `PATCH` | Owner can view or cancel `PENDING`. Only authorized `ADMIN` (`EMPLOYEE` requests) or `SUPER_ADMIN` (`EMPLOYEE` + `ADMIN` requests) can approve/reject; self-approval always blocked (`403`). |
| `/api/work-logs/attachments` | `GET`, `POST` | Authenticated presigned R2 URLs scoped to `work-logs/attachments/` and request ownership/reviewer role. |
| `/api/attendance` | `GET` | `EMPLOYEE` gets own attendance (`403` on other employee). `ADMIN`/`SUPER_ADMIN` get overview, department stats, and auto-leave list within scope. |
| `/api/system/reconcile` | `POST` | `CRON_SECRET` Bearer token or `SUPER_ADMIN` session. Runs automatic leave marking alongside leave-window & overdue-task reconciliation. |

---

## 5. Automatic Attendance Job Implementation

- Integrated into `reconciliationService.reconcileAll()` as `reconcileAutomaticAttendance()` backed by `attendanceService.markAutomaticLeaveForDate()` and distributed locking (`withDistributedLock("system_reconciliation", ...)`).
- Evaluates yesterday's closed IST date (`getISTYesterdayDateKey(now)`) by default, strictly halting (`skipped: true`) if `isISTDayClosed(dateKey, now)` is false.
- Skips Sundays (`isSundayDateKey`) and company `Holiday` records.
- Filters `User.find({ isActive: true, role: { $in: ["EMPLOYEE", "ADMIN"] } })` and verifies `joiningDate <= dateKey` and `(!endDate || endDate >= dateKey)`.
- Never overwrites existing `WorkLog`, approved `LeaveRequest`, or existing `Attendance` records; uses unique key enforcement (`11000` catch) and notification `dedupeKey` (`auto-leave:<userId>:<dateKey>`) for full idempotency.

---

## 6. IST Handling

- `lib/timezone.ts` centralizes all calendar-date & clock conversions against `APP_TIMEZONE = "Asia/Kolkata"` using `Intl.DateTimeFormat`.
- All timestamps (`submittedAt`, `lastUpdatedAt`, `markedAt`, `occurredAt`, `reviewedAt`, `loginAt`) continue to be stored in UTC in MongoDB.
- Date-boundary queries (including dashboard filters, calendar views, login activity filters, and daily worklog uniqueness) convert IST calendar dates (`YYYY-MM-DD`) to exact UTC windows (`[18:30:00Z prior UTC day, 18:29:59.999Z]`).
- `lib/utils.ts` (`formatDate`, `formatDateTime`) renders dates and times in IST globally without depending on browser local timezones.

---

## 7. Employee & Admin UI Changes

- **Employee:**
  - `WorkLogForm`: Supports adding multiple tasks/activities per daily worklog for today (IST) and updating today's submission.
  - `WorkLogCalendar`: Displays IST months, Approved Leave, Holidays, Logged (Present/Corrected), and Auto Leave badges; clicking eligible missed/auto-leave days opens `CorrectionRequestModal`.
  - `EmployeeOverview`: Displays today's IST worklog/attendance status, automatic Leave date banners with one-click correction trigger, and correction request history with admin remarks.
- **Admin & Super Admin:**
  - `RecentWorkLogsPanel`: Automatically loads the latest worklog per employee sorted by recent activity, with Employee Name/ID search, Department filter, IST Date filter, and modal calendar drill-down (no manual dropdown selection required).
  - `CorrectionRequestsPanel`: Filterable by status (`PENDING`, `APPROVED`, `REJECTED`, `ALL`), department, and search, with attachment inspection and Approve/Reject modal with review remarks.
  - `AdminOverview`: Added Today's Attendance Overview cards, Super Admin organization & department-wise attendance/correction table, Employees Automatically Marked Leave list, Pending Correction Requests queue, and compact Recent Worklogs table.

---

## 8. Verification & Test Results

All verification checks ran cleanly after the final edit:

| Check | Command | Result |
| :--- | :--- | :--- |
| **ESLint** | `npm run lint` | **PASSED** — 0 warnings / 0 errors |
| **TypeScript** | `npx tsc --noEmit` | **PASSED** — 0 errors |
| **Unit & Integration Tests** | `npm test` | **PASSED** — **16 test files / 94 tests passed** (including all 17 new worklog, auto-leave, correction & IST midnight boundary tests) |
| **Production Build** | `npm run build` | **PASSED** — Next.js 16.2.10 (Turbopack) compiled all routes cleanly |
| **Playwright E2E** | `tests/e2e/worklog-attendance.spec.ts` | Added coverage for Admin Overview & Work Log dashboards (requires running local app + seeded credentials to execute live browser run) |

---

## 9. Known Limitations & Remaining Tasks

1. **Scheduled Cron Trigger:** `POST /api/system/reconcile` executes automatic leave marking on demand or when invoked by an external scheduler (e.g., cron job triggered after `00:05 IST` / `18:35 UTC`). External cron scheduling in deployment configuration should point to `POST /api/system/reconcile` with `Authorization: Bearer <CRON_SECRET>`.
2. **Playwright Live Run:** Playwright specs in `tests/e2e/worklog-attendance.spec.ts` were compiled/typechecked; execute against a live local server with `SUPER_ADMIN_PASSWORD` configured in `.env.local` if live UI smoke testing is desired before committing.
3. **PostgreSQL Migration Alignment:** Remember to include `Attendance`, `AttendanceAuditLog`, `WorkLogCorrectionRequest`, and updated `WorkLog`/`User` fields when updating Prisma schema in the subsequent PostgreSQL cutover phase.

---

## 10. Final Audit Results (December 5, 2026)

### 10.1 14-Point Verification Checklist

| # | Audit Verification Item | Result | Observed Evidence |
|:-:|:---|:---:|:---|
| 1 | Recent Worklog displays latest worklog for every employee without manual selection | **VERIFIED** | `GET /api/work-logs/recent` aggregates latest `WorkLog` per employee via MongoDB `$group`; `RecentWorkLogsPanel` auto-loads on `/dashboard` and `/dashboard/work-log` (Playwright verified live). |
| 2 | Employee & Admin RBAC rules | **VERIFIED** | `EMPLOYEE` receives `403` on `/api/work-logs/recent`, cross-employee `/api/work-logs`, and `/api/attendance`; `ADMIN` scoped to `EMPLOYEE`; `SUPER_ADMIN` organization-wide. |
| 3 | One employee cannot submit duplicate worklogs for the same IST date | **VERIFIED** | DB unique indexes `{ employee: 1, date: 1 }` and `{ employee: 1, dateKey: 1 }` plus `workLogService.createDailyWorkLog` duplicate check return `409 Conflict`. |
| 4 | Automatic Leave marking runs only after the IST day closes | **VERIFIED** | `attendanceService.markAutomaticLeaveForDate` enforces `isISTDayClosed(dateKey, now)` (`now >= endUtcExclusive` = `18:30:00Z`), returning `{ skipped: true }` if in progress. |
| 5 | Reconciliation handles holidays, Sundays, joiningDate, endDate & approved leave | **VERIFIED** | Verified in `attendanceService.ts` and unit suite (`workLogAttendanceAndCorrection.test.ts`). |
| 6 | Re-running reconciliation produces zero duplicate attendance, audit or notifications | **VERIFIED** | Existing `Attendance` short-circuits before insert; `11000` caught safely; `Notification.dedupeKey` sparse unique index blocks duplicate cron notifications. |
| 7 | Correction approval creates worklog and updates attendance consistently | **VERIFIED** | `correctionRequestService.reviewRequest` creates `WorkLog` (`CORRECTION_REQUEST`), sets `Attendance` to `PRESENT` (`CORRECTION_APPROVAL`), and links `createdWorkLog` inside `runInTransaction`. |
| 8 | Rejection preserves automatic Leave record | **VERIFIED** | Rejection keeps existing `Attendance` untouched (`LEAVE`) and appends `CORRECTION_REJECTED` to `AttendanceAuditLog`. |
| 9 | Requesting employee cannot approve their own correction | **VERIFIED** | `canReviewCorrectionOf` returns `false` when `viewerId === targetEmployeeId`; unit-tested for both `EMPLOYEE` and `ADMIN`. |
| 10 | Activity timestamps and date filters consistently use `Asia/Kolkata` (IST) | **VERIFIED** | `lib/timezone.ts` + `lib/utils.ts` convert UTC DB timestamps to `Asia/Kolkata`; login activity filters use `getISTDayBoundsInUTC`; mobile/modal IST labels verified and updated. |
| 11 | MongoDB transaction support verified in target deployment environment | **VERIFIED** | Live MongoDB topology check (`admin.command({ hello: 1 })`) confirmed Replica Set `atlas-a74d3t-shard-0`, `isWritablePrimary: true`, `logicalSessionTimeoutMinutes: 30` — ACID multi-document transactions supported. |
| 12 | External cron configuration and `CRON_SECRET` documented | **VERIFIED** | Documented below and added `CRON_SECRET` template to `.env.example`. |
| 13 | Weekly off configuration audit | **VERIFIED** | Currently **hardcoded to Sunday** (`isSundayDateKey()` -> `getUTCDay() === 0` in `lib/timezone.ts` & `WorkLogCalendar.tsx`). Configurable weekly-offs in `AppSettings` remain a future enhancement. |
| 14 | Playwright tests executed against running local app with seeded test accounts | **VERIFIED** | Executed against `npm run start` (`http://localhost:3000`) authenticated with `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` across `Mobile-390` and `Tablet-768` (`6/6 passed` in 15.3s). |

### 10.2 Defects Found & Fixed During Final Audit

1. **IST Indicator Consistency (`app/dashboard/login-activity/page.tsx`):** Added missing `IST` timezone label to the Mobile Stream timestamp (`line 686`), Desktop Stream `Login Timestamp (IST)` column header (`line 707`), and Employee History modal timestamp (`line 861`).
2. **Environment Template Coverage (`.env.example`):** Added documented `CRON_SECRET` configuration variable for the external reconciliation cron endpoint.
3. **Playwright Strict-Mode Selector (`tests/e2e/worklog-attendance.spec.ts`):** Updated ambiguous `getByText(/Worklog Correction Requests/i)` selector to exact heading role match `getByRole("heading", { name: "Worklog Correction Requests" })`.

### 10.3 External Cron & Deployment Configuration Requirements

1. **Required Environment Variable:**
   - Set `CRON_SECRET` (minimum 32-byte random hex string) in deployment environment variables and local `.env.local`. (Currently **MISSING** in local `.env.local`.)
2. **External Scheduler Configuration:**
   - Configure an external scheduler (e.g., GitHub Actions cron, Cloudflare Worker cron, or platform scheduler) to run **daily after IST midnight** (recommended: **`18:35 UTC` / `00:05 IST`**, e.g. cron expression `35 18 * * *`):
     - **Method & URL:** `POST https://<your-domain>/api/system/reconcile`
     - **Headers:** `Authorization: Bearer <CRON_SECRET>`
     - **Body (optional):** `{}` (defaults automatically to `getISTYesterdayDateKey()`, i.e., the IST calendar day that just closed at `00:00 IST`).
3. **Weekly-Off Policy Note:**
   - Sundays are automatically excluded via `isSundayDateKey`. If Saturday or custom rotating weekly offs are needed later, add a configurable `weeklyOffDays: number[]` setting to `models/AppSettings.ts`.

### 10.4 Regression & E2E Test Execution Results

| Suite / Gate | Command | Scope & Outcome |
| :--- | :--- | :--- |
| **ESLint** | `npm run lint` | **Passed** — 0 warnings / 0 errors |
| **TypeScript** | `npx tsc --noEmit` | **Passed** — 0 errors |
| **Unit & Integration Tests** | `npm test` | **Passed** — **16 test files / 94 tests passed** (Vitest v5.1.1) |
| **Production Build** | `npm run build` | **Passed** — Next.js 16.2.10 (Turbopack) compiled all routes |
| **Playwright E2E** | `npx playwright test tests/e2e/worklog-attendance.spec.ts --project=Mobile-390 --project=Tablet-768` | **Passed** — **6 / 6 tests passed** in 15.3s against live `npm run start` server |

