# Module-Wise Functional Audit

**Audit Date:** December 24, 2026  
**Scope:** Live `app/api/**` (63 routes), `services/**` (20 modules), `lib/**`

---

## 1. Operational Modules Matrix

| Module | Service / Core Files | API Routes | Current Status | Verified Gaps / Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Authentication & Sessions** | `lib/auth.ts`, `auth.config.ts`, `proxy.ts` | `/api/auth/[...nextauth]` | Operational (Prisma) | `events.signIn` reads raw `cf-connecting-ip` / `x-forwarded-for` directly instead of `getClientKey()`. |
| **Password Reset & OTP** | `lib/passwordResetOutbox.ts`, `lib/passwordResetCrypto.ts`, `lib/mailer.ts` | `/api/auth/forgot-password`, `/verify-otp`, `/reset-password` | Hardened | Uses `checkRateLimit()`, outbox sequencing, AES-256-GCM, and lock-loss SMTP abort; 23 PG integration tests await live `TEST_DATABASE_URL` execution. |
| **Users & RBAC** | `services/userService.ts`, `utils/permissions.ts` | `/api/users`, `/api/users/[id]`, `/api/users/availability` | Operational (Prisma) | `POST /api/users` uses process-local `rateLimit()` and unguarded `req.json()`. |
| **Tasks, Updates & Transfers** | `services/taskService.ts`, `services/transferService.ts` | `/api/tasks/**`, `/api/transfer/**` | Operational (Prisma) | `POST /api/tasks` uses process-local `rateLimit()` and unguarded `req.json()`. |
| **Daily Worklogs & Attachments** | `services/workLogServices.ts`, `lib/storage.ts` | `/api/work-logs/**` | Operational (Prisma) | `app/api/work-logs/attachments/route.ts` re-implements R2 SigV4 signing instead of calling `lib/storage.ts`. |
| **Attendance & Auto-Leave** | `services/attendanceService.ts`, `services/reconciliationService.ts` | `/api/attendance`, `/api/system/reconcile` | Operational (Prisma) | Protected by `CRON_SECRET` / `SUPER_ADMIN`, distributed lock lease renewal + in-transaction assertions. |
| **Worklog Corrections** | `services/correctionRequestService.ts` | `/api/work-logs/corrections/**` | Operational (Prisma) | Transactional approval + audit log preserved. |
| **Leaves & Holidays** | `services/leaveService.ts`, `services/holidayService.ts` | `/api/leave/**`, `/api/holidays/**` | Operational (Prisma) | Unguarded `req.json()` in `POST /api/leave`, `PUT /api/leave/approver`, `POST /api/holidays`. |
| **Departments & Settings** | `services/settingsService.ts` | `/api/departments`, `/api/dashboard/stats` | Operational (Prisma) | Unguarded `req.json()` in `POST /api/departments`. |
| **Clients & Deliveries** | `services/clientService.ts`, `services/deliveryEventService.ts` | `/api/clients/**` | Operational (Prisma) | Unguarded `req.json()` in client/delivery write routes. |
| **Equipment & Shoot Logs** | `services/equipmentService.ts`, `services/shootLogService.ts` | `/api/equipment/**`, `/api/shoots/**` | Operational (Prisma) | Uses `FOR UPDATE` + distributed lock (`shootLogLockLoss.test.ts` verified). |
| **Chat & Conversations** | `services/chatService.ts` | `/api/chat/**` | Operational (Prisma) | `POST /api/chat/conversations/[id]/messages` uses process-local `rateLimit()` and unguarded `req.json()`. |
| **Calls & WebRTC Signaling** | `services/callService.ts`, `services/callEvents.ts` | `/api/calls/**` | Operational (Prisma) | `POST /api/calls` uses process-local `rateLimit()`; `/api/calls/events` SSE broadcasts `call_state` globally; `callEvents` is single-process only. |
| **Meetings** | `services/meetingService.ts` | `/api/meetings/**` | Operational (Prisma) | Unguarded `req.json()` in meeting create/update routes. |
| **Login Activity & Notifications** | `services/loginActivityService.ts`, `services/notificationService.ts` | `/api/login-activity`, `/api/notifications` | Operational (Prisma) | Uses `DISTINCT ON` SQL in `loginActivityService`; `signIn` event IP trust needs alignment. |
