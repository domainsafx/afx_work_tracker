# AVANFlix Work Tracker — Phase 3.3
# Complete Mongoose Dependency Inventory & Prisma Replacement Tracker

**Document ID:** `AVANFLIX-P3-3-DEPENDENCY-INVENTORY`  
**Audit Date:** December 11, 2026  
**Baseline Commit:** `8e11768` (`main`)

---

## 1. Active Runtime Mongoose / MongoDB Inventory

### 1.1 Auth, Infrastructure & Scripts (`4` files)

| File | Current Dependency | Prisma 7 Replacement | Status |
|:---|:---|:---|:---:|
| `lib/auth.ts` | `connectDB()`, `User.findOne({ email }).select("+passwordHash")`, `recordLoginActivity` | `prisma.user.findUnique({ where: { email: email.toLowerCase() } })` | **Migrated** |
| `lib/distributedLock.ts` | `connectDB()`, `SystemLock` (`findOne`, `findOneAndUpdate`, `create`, `updateOne`) | `prisma.$queryRaw` / `$executeRaw` atomic UPSERT on `system_locks` + memory fallback | **Migrated** |
| `scripts/seed-super-admin.ts` | `mongoose.connect`, `User` model + plaintext env debug logs | `getPrismaClient().user.findUnique` / `.create` + removed credential logging | **Migrated** |
| `lib/db.ts` & `models/*.ts` | `mongoose.connect` singleton & 25 Mongoose schemas | **Retained temporarily per Step 8** for Phase 3.4 MongoDB->PostgreSQL ETL | Retained (Inactive at Runtime) |

### 1.2 Service Layer Modules (`19` DB-dependent services; `1` pure in-memory `callEvents.ts`)

| Service File | Priority | Models Replaced | Key Mongo Constructs Replaced |
|:---|:---:|:---|:---|
| `services/userService.ts` | 1–2 | `User` | `$regex`, `countDocuments`, `getNextEmployeeId`, `findByIdAndUpdate` — **Migrated** |
| `services/taskService.ts` | 3 | `Task`, `TaskUpdate`, `User` | `include`, `TaskTimelineEntry`, `TaskPendingUpdate`, `TaskDelaySubmission`, `$transaction` — **Migrated** |
| `services/transferService.ts` | 3 | `TransferRequest`, `Task` | `include: { task }`, `$transaction` — **Migrated** |
| `services/leaveService.ts` | 4 | `LeaveRequest`, `User` | FIFO ordering, `$lte`/`$gte` overlap checks, `$transaction` availability sync — **Migrated** |
| `services/workLogServices.ts` | 4 | `WorkLog`, `Attendance`, `AttendanceAuditLog`, `LeaveRequest`, `Holiday`, `User` | `SELECT DISTINCT ON` `$queryRaw`, `work_log_activities`/`work_log_tasks`, `$transaction` — **Migrated** |
| `services/attendanceService.ts` | 4 | `Attendance`, `AttendanceAuditLog`, `User`, `WorkLog`, `LeaveRequest`, `Holiday`, `WorkLogCorrectionRequest` | `groupBy`, `P2002` catch, `$transaction`, `actorId: null` system audits — **Migrated** |
| `services/correctionRequestService.ts` | 5 | `WorkLogCorrectionRequest`, `WorkLog`, `Attendance`, `AttendanceAuditLog`, `LeaveRequest`, `Holiday`, `User` | Native `prisma.$transaction`, normalized tasks/activities, `P2002` partial unique — **Migrated** |
| `services/loginActivityService.ts` | 6 | `LoginActivity`, `User` | 3s dedup, SQL `DISTINCT ON` + `groupBy` summary, `$transaction` — **Migrated** |
| `services/notificationService.ts` | 7 | `Notification`, `User` | `dedupeKey` `P2002` handling, WhatsApp user lookup — **Migrated** |
| `services/clientService.ts` | 8 | `Client` | Standard Prisma CRUD (`clients`) — **Migrated** |
| `services/deliveryEventService.ts` | 8 | `DeliveryEvent` | Standard Prisma CRUD + date range filters — **Migrated** |
| `services/holidayService.ts` | 8 | `Holiday` | Standard Prisma CRUD + date range filters — **Migrated** |
| `services/settingsService.ts` | 8 | `AppSettings` | `findUnique`/`upsert` on `key = 'global'` — **Migrated** |
| `services/equipmentService.ts` | 8 | `Equipment`, `ShootLog` | `prisma.shootLogItem.groupBy` — **Migrated** |
| `services/shootLogService.ts` | 9 | `ShootLog`, `Equipment` | `prisma.$transaction` + `SELECT ... FOR UPDATE` on `equipment` + `shoot_log_items` — **Migrated** |
| `services/chatService.ts` | 10 | `Conversation`, `Message`, `User` | 1:1 relation filter, join tables, `$executeRaw ON CONFLICT DO NOTHING`, `message.groupBy` — **Migrated** |
| `services/callService.ts` | 11 | `Call`, `CallSignal`, `User` | Normalized `call_participants`, `CallSignal` `JSONB` — **Migrated** |
| `services/meetingService.ts` | 12 | `Meeting`, `Call` | `meeting_participants` join table, `call` relation — **Migrated** |
| `services/reconciliationService.ts` | 13 | `User`, `Task`, `Attendance`, `WorkLog` | `$transaction` overdue tasks (`authorId: null`), leave sync, expired OTP/CallSignal pruning — **Migrated** |

### 1.3 Direct API Route Database Consumers (`9` route files)

| Route File | Direct Mongoose Usage | Target Replacement |
|:---|:---|:---|
| `app/api/auth/forgot-password/route.ts` | `User`, `PasswordResetOTP` | `prisma.user`, `prisma.passwordResetOTP` (`$transaction`) — **Migrated** |
| `app/api/auth/verify-otp/route.ts` | `PasswordResetOTP` | `prisma.passwordResetOTP` — **Migrated** |
| `app/api/auth/reset-password/route.ts` | `User`, `PasswordResetOTP` | `prisma.user`, `prisma.passwordResetOTP` (`$transaction`) — **Migrated** |
| `app/api/departments/route.ts` | `Department` | `prisma.department` — **Migrated** |
| `app/api/calls/[roomId]/route.ts` | `User.find` | `prisma.user.findMany` — **Migrated** |
| `app/api/calls/incoming/route.ts` | `User.find` | `prisma.user.findMany` — **Migrated** |
| `app/api/chat/conversations/route.ts` | `User.find` | `prisma.user.findMany` — **Migrated** |
| `app/api/chat/monitor/route.ts` | `User.find` | `prisma.user.findMany` — **Migrated** |
| `app/api/work-logs/attachments/route.ts` | `WorkLogCorrectionRequest.findOne` | `prisma.workLogCorrectionRequest.findFirst` — **Migrated** |
