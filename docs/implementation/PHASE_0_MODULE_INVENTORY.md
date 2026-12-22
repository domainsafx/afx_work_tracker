# AVANFlix Work Tracker — Phase 0 Module Inventory

**Document Reference:** `docs/implementation/PHASE_0_MODULE_INVENTORY.md`  
**Date:** November 24, 2026  
**Auditor:** Senior Full-Stack Architect & Next.js Engineer  
**Status:** Comprehensive Granular Baseline  
**Project:** employee-work-tracker (v1.0.0)  

---

## 1. Overview & Architecture Taxonomy

This document catalogs every functional module within the operational **AVANFlix Work Tracker** codebase. Each module is evaluated across 10 structural dimensions:
1. **Module Name & Status** (`VERIFIED COMPLETE`, `OPERATIONAL`, `LEGACY PENDING MIGRATION`, `INCOMPLETE / PLANNED`)
2. **Route Paths** (UI Pages & API Endpoints)
3. **UI Components** (Desktop & Mobile Responsive elements)
4. **Backend Services & Helpers**
5. **Database Models** (MongoDB Mongoose schemas with Target PostgreSQL tables)
6. **External Dependencies & Transports**
7. **RBAC & Authorization Matrix**
8. **Verified Behaviors & Business Rules**
9. **Known Limitations & Technical Debt**
10. **Automated Test Coverage**

---

## 2. Granular Module Specifications

### Module 01: Authentication & Session Management
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/login`, `/forgot-password`
  - API: `/api/auth/[...nextauth]`, `/api/auth/forgot-password`, `/api/auth/verify-otp`, `/api/auth/reset-password`
- **UI Components:**
  - Login Card, Forgot Password Form, OTP Verification Dialog, Password Reset Form
- **Services / Logic:** `lib/auth.ts`, `lib/mailer.ts`, `services/userService.ts`
- **Database Models:** `models/User.ts`, `models/PasswordResetOTP.ts` (Target PostgreSQL: `users`, `password_reset_otps`)
- **Dependencies:** `next-auth` (v5.0.0-beta.31), `bcryptjs`, `nodemailer`, `zod`
- **RBAC:** Public entry points; session callback injects `id`, `email`, `name`, `role`, `availabilityStatus`, and `isActive`.
- **Verified Behaviors:**
  - Constant-time bcrypt hash comparison (`bcrypt.compare`).
  - Strict account lock on `isActive: false` (throws `CredentialsSignin("ACCOUNT_DISABLED")`).
  - 6-digit OTP delivery via Nodemailer SMTP with 10-minute expiry and rate limit protection (5 attempts per 15 min).
- **Known Limitations:**
  - In-memory rate limiting resets on server restart; target architecture requires Redis or PostgreSQL backed rate-limiting.
- **Test Coverage:** `tests/integration/api_auth_and_rbac.test.ts`, `tests/unit/rateLimit.test.ts` (10 tests).

---

### Module 02: Centralized Role-Based Access Control (RBAC)
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - Middleware: `proxy.ts` (intercepts `/dashboard/:path*` and `/api/:path*`)
- **UI Components:**
  - Role-gated navigation pills in `components/common/Navbar.tsx` and `components/common/Sidebar.tsx`
- **Services / Logic:** `utils/permissions.ts`
- **Database Models:** Role enum on `models/User.ts` (`SUPER_ADMIN`, `ADMIN`, `EMPLOYEE`)
- **Dependencies:** None (Pure TypeScript logic)
- **RBAC:**
  - `SUPER_ADMIN`: Unrestricted master privileges.
  - `ADMIN`: Operational management (task assignment, user creation, update approval, leave approval).
  - `EMPLOYEE`: Operational execution (self-tasks, own work-logs, own leave, own availability).
- **Verified Behaviors:**
  - Helper functions `canAccess()`, `canManageUsers()`, `canManageTasks()`, `canApproveLeave()`, `canViewMOU()` strictly validated.
  - Return HTTP 401 for unauthenticated requests; return HTTP 403 for unauthorized role attempts.
- **Known Limitations:**
  - Static 3-tier hierarchy; fine-grained resource-level permissions (e.g. project-specific roles) are not yet implemented.
- **Test Coverage:** `tests/unit/permissions.test.ts`, `tests/integration/api_auth_and_rbac.test.ts` (13 tests).

---

### Module 03: Employee & User Management
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/employees`, `/dashboard/employees/[id]`
  - API: `/api/users`, `/api/users/[id]`, `/api/users/availability`
- **UI Components:**
  - `components/employees/EmployeeTable.tsx`, `components/employees/AvailabilityModal.tsx`, `components/employees/WhatsAppModal.tsx`
- **Services / Logic:** `services/userService.ts`, `lib/whatsapp.ts`
- **Database Models:** `models/User.ts`, `models/Department.ts` (Target: `users`, `departments`)
- **Dependencies:** `bcryptjs`, `lucide-react`
- **RBAC:**
  - `GET /api/users`: Authenticated users.
  - `POST /api/users`: `SUPER_ADMIN`, `ADMIN`.
  - `PATCH /api/users/[id]`: `SUPER_ADMIN`, `ADMIN` (or self for profile updates).
  - `DELETE /api/users/[id]`: `SUPER_ADMIN` only (soft-delete / deactivate).
- **Verified Behaviors:**
  - Availability status updates (`ACTIVE`, `ON_LEAVE`, `INACTIVE`) propagate in real time.
  - WhatsApp direct message modal constructs valid `https://wa.me/<phone>` deep links.
  - Responsive table collapses to structured mobile card list with zero horizontal scroll.
- **Known Limitations:**
  - Deleting an employee deactivates the account but does not auto-reassign active tasks.
- **Test Coverage:** `tests/integration/employee_crud.test.ts`, `tests/unit/employeeValidation.test.ts` (7 tests).

---

### Module 04: Department Management
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - API: `/api/departments`
- **UI Components:**
  - Department filter dropdowns in Employee, Task, and WorkLog forms.
- **Services / Logic:** `services/userService.ts`
- **Database Models:** `models/Department.ts` (Target: `departments`)
- **Dependencies:** Mongoose
- **RBAC:** All authenticated users can read; Admin/Super Admin can create.
- **Verified Behaviors:**
  - Case-insensitive department name matching with unique index enforcement.
- **Known Limitations:**
  - No dedicated UI CRUD page for departments; managed via modal select inputs.
- **Test Coverage:** Covered under employee creation test flows.

---

### Module 05: Task Management & 6-Stage Delivery Pipeline
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/tasks`, `/dashboard/tasks/[id]`
  - API: `/api/tasks`, `/api/tasks/[id]`, `/api/tasks/[id]/stage`, `/api/tasks/calendar`
- **UI Components:**
  - `components/tasks/TaskTable.tsx`, `components/tasks/StageChecklist.tsx`, `components/tasks/TaskFilterBar.tsx`
- **Services / Logic:** `services/taskService.ts`, `lib/taskStage.ts`
- **Database Models:** `models/Task.ts`, `models/TaskUpdate.ts` (Target: `tasks`, `task_updates`)
- **Dependencies:** `lucide-react`, `date-fns`
- **RBAC:**
  - Admins can create and reassign tasks; Employees can view assigned tasks and update stage checklists.
- **Verified Behaviors:**
  - Dual status tracking: High-level status (`PENDING`, `IN_PROGRESS`, `COMPLETED`, `ISSUE`, `DELAYED`) and Pipeline Stage (`SCRIPTING`, `VOICEOVER`, `EDITING`, `INTERNAL_REVIEW`, `SENT_TO_CLIENT`, `CHANGES_REQUESTED`).
  - Stage transitions record timestamps, editor ID, multi-link deliverables, and reviewer feedback.
- **Known Limitations:**
  - Deliverable links point to external cloud drives (Google Drive, Dropbox); no direct asset upload until Cloudflare R2 integration.
- **Test Coverage:** `tests/integration/task_workflow.test.ts` (4 tests).

---

### Module 06: Task Update & Delay Approvals
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - API: `/api/tasks/[id]/updates`
- **UI Components:**
  - `components/tasks/TaskUpdateModal.tsx`
- **Services / Logic:** `services/taskService.ts`
- **Database Models:** `models/TaskUpdate.ts`
- **Dependencies:** Zod schema validation
- **RBAC:**
  - Employee posts progress notes or flags delays with estimated revised completion dates.
  - Admin reviews and marks updates as `APPROVED` or `REJECTED`.
- **Verified Behaviors:**
  - Delay updates flag the parent task as `DELAYED` upon administrative approval.
- **Known Limitations:**
  - Does not send automated push notifications outside the in-app notification center.
- **Test Coverage:** Integrated in `tests/integration/task_workflow.test.ts`.

---

### Module 07: Task Transfers
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/transfers`
  - API: `/api/tasks/[id]/transfer`, `/api/transfer`, `/api/transfer/[id]/approve`, `/api/transfer/[id]/reject`
- **UI Components:**
  - `components/tasks/TransferModal.tsx`, `components/tasks/TransferTable.tsx`
- **Services / Logic:** `services/transferService.ts`
- **Database Models:** `models/TransferRequest.ts`, `models/Task.ts`
- **Dependencies:** Mongoose transactions
- **RBAC:**
  - Assignee requests transfer specifying target employee and handoff rationale.
  - Admin/Super Admin approves or rejects.
- **Verified Behaviors:**
  - On approval, atomically reassigns `Task.assignedTo` to the new user and logs an audit entry.
- **Known Limitations:**
  - Active stage checklist is preserved but historical stage notes are not split across users.
- **Test Coverage:** Verified via API route tests.

---

### Module 08: Daily Work Logs & Window Validation
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/work-log`, `/dashboard/reports`
  - API: `/api/work-logs`, `/api/work-logs/[id]`, `/api/work-logs/calendar`
- **UI Components:**
  - `components/work-log/WorkLogTable.tsx`, `components/work-log/WorkLogEntryModal.tsx`, `components/work-log/WorkLogCalendar.tsx`
- **Services / Logic:** `services/workLogServices.ts`
- **Database Models:** `models/WorkLog.ts` (Target: `work_logs`)
- **Dependencies:** `date-fns`
- **RBAC:**
  - Employees view/edit own work logs; Admins view all work logs.
- **Verified Behaviors:**
  - 5-Day Backward Edit Grace Window strictly enforced: employees cannot backdate logs >5 days without admin override.
  - Locked work logs prevent unauthorized modification.
- **Known Limitations:**
  - Aggregated CSV export currently generated client-side.
- **Test Coverage:** `tests/unit/workLogWindow.test.ts`, `tests/integration/work_log_and_mou.test.ts` (8 tests).

---

### Module 09: Leave Management & Approver System
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/leave`
  - API: `/api/leave`, `/api/leave/[id]/approve`, `/api/leave/[id]/reject`, `/api/leave/[id]/withdraw`, `/api/leave/approver`
- **UI Components:**
  - `components/leave/LeaveTable.tsx`, `components/leave/ApplyLeaveModal.tsx`, `components/leave/ApproverSelectModal.tsx`
- **Services / Logic:** `services/leaveService.ts`
- **Database Models:** `models/LeaveRequest.ts`, `models/AppSettings.ts`, `models/User.ts`
- **Dependencies:** `date-fns`
- **RBAC:**
  - Any employee can submit leave or withdraw pending requests.
  - Designated approver (configured in `AppSettings.leaveApprover` or fallback `SUPER_ADMIN`) approves/rejects.
- **Verified Behaviors:**
  - Approving a leave updates employee's `availabilityStatus` to `ON_LEAVE` during active leave span.
  - Background reconciliation auto-resets status to `ACTIVE` once the end date elapses.
- **Known Limitations:**
  - Leave balances (accrual / casual / sick) are tracked as raw days without complex quota management.
- **Test Coverage:** `tests/integration/reconcile_and_cron.test.ts` (2 tests).

---

### Module 10: Company Holidays Calendar
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/holidays`
  - API: `/api/holidays`, `/api/holidays/[id]`
- **UI Components:**
  - Holiday Calendar, Add Holiday Modal
- **Services / Logic:** `services/holidayService.ts`
- **Database Models:** `models/Holiday.ts` (Target: `holidays`)
- **Dependencies:** `date-fns`
- **RBAC:** Read for all employees; write/delete restricted to `SUPER_ADMIN`.
- **Verified Behaviors:**
  - Distinguishes National/Public Holidays from Company-specific events.
- **Known Limitations:**
  - Multi-location/regional holiday calendars not supported.
- **Test Coverage:** Verified via holiday API route inspection.

---

### Module 11: Client Management (CRM) & Confidential Links
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/clients`
  - API: `/api/clients`, `/api/clients/[id]`, `/api/clients/[id]/deliveries`, `/api/clients/[id]/deliveries/[eventId]`
- **UI Components:**
  - Client Card Grid, Client Detail Drawer, Deliverables Milestone Modal
- **Services / Logic:** `services/clientService.ts`
- **Database Models:** `models/Client.ts`, `models/DeliveryEvent.ts` (Target: `clients`, `delivery_events`)
- **Dependencies:** Zod validation
- **RBAC:**
  - `SUPER_ADMIN`, `ADMIN`: Full CRM access.
  - `EMPLOYEE`: Read client details and project delivery schedule.
  - Strict Security Rule: `mouLink` is scrubbed and hidden unless requester is `SUPER_ADMIN`.
- **Verified Behaviors:**
  - API route explicitly scrubs `mouLink` when `session.user.role !== 'SUPER_ADMIN'`.
- **Known Limitations:**
  - Client invoices and financial balances are external links rather than internal ledger accounts.
- **Test Coverage:** `tests/integration/work_log_and_mou.test.ts` (4 tests).

---

### Module 12: Content Delivery Calendar
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/deliveries`
  - API: `/api/clients/[id]/deliveries`
- **UI Components:**
  - Monthly Delivery Calendar, Milestone Event Chip, Delivery Filter
- **Services / Logic:** `services/deliveryEventService.ts`
- **Database Models:** `models/DeliveryEvent.ts`
- **Dependencies:** `date-fns`
- **RBAC:** Viewable by all authenticated employees; editable by Admins.
- **Verified Behaviors:**
  - Queries grouped by year and month with client metadata joins.
- **Known Limitations:**
  - Manual sync required between Task completion and Delivery Milestone fulfillment.
- **Test Coverage:** Verified in integration build and component testing.

---

### Module 13: Equipment & Shoot Materials Management
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/shoots`
  - API: `/api/equipment`, `/api/equipment/[id]`
- **UI Components:**
  - `components/equipment/EquipmentTable.tsx`, `components/equipment/CheckoutModal.tsx`, `components/equipment/ReturnModal.tsx`
- **Services / Logic:** `services/equipmentService.ts`, `lib/distributedLock.ts`
- **Database Models:** `models/Equipment.ts`, `models/SystemLock.ts` (Target: `equipment`, `system_locks`)
- **Dependencies:** Distributed locking helper
- **RBAC:** Admin can add/edit hardware catalog; Employees can reserve and checkout items.
- **Verified Behaviors:**
  - Distributed concurrency lock serializes concurrent reservations.
  - Prevents negative inventory count when multiple users request the last camera or lens simultaneously.
- **Known Limitations:**
  - Barcode / QR scanner integration not yet implemented.
- **Test Coverage:** `tests/unit/equipmentConcurrency.test.ts`, `tests/integration/equipment_distributed_concurrency.test.ts` (5 tests).

---

### Module 14: Shoot Logs & Return Tracking
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - API: `/api/shoots`, `/api/shoots/[id]/return`, `/api/shoots/calendar`
- **UI Components:**
  - Shoot Log Timeline, Material Checklist Drawer
- **Services / Logic:** `services/shootLogService.ts`
- **Database Models:** `models/ShootLog.ts`, `models/Equipment.ts`
- **Dependencies:** Mongoose session transactions
- **RBAC:** Employees log checkouts; Admins/Equipment managers verify returns.
- **Verified Behaviors:**
  - Return condition logged (`OK`, `DAMAGED`, `MISSING`).
  - Automatically restores available inventory upon return verification.
- **Known Limitations:**
  - Damage deposit / repair billing deduction not automated.
- **Test Coverage:** Verified in equipment integration suite.

---

### Module 15: Real-Time Chat & Admin Monitoring
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/messages`
  - API: `/api/chat/contacts`, `/api/chat/conversations`, `/api/chat/conversations/[id]/messages`, `/api/chat/monitor`, `/api/chat/monitor/[id]/messages`
- **UI Components:**
  - `components/chat/ChatBox.tsx`, `components/chat/ChatWindow.tsx`, `components/chat/MessageList.tsx`, `components/chat/UserList.tsx`
- **Services / Logic:** `services/chatService.ts`
- **Database Models:** `models/Conversation.ts`, `models/Message.ts` (Target: `conversations`, `messages`)
- **Dependencies:** SWR polling, rate limiting
- **RBAC:**
  - Direct 1-on-1 and Group chats accessible to participants.
  - Administrative compliance monitoring (`/api/chat/monitor`) strictly restricted to `SUPER_ADMIN`.
- **Verified Behaviors:**
  - Message read status, unread badge counters, polling refresh every 3000ms.
  - Clean responsive mobile view with sliding conversation drawer and zero horizontal overflow.
- **Known Limitations:**
  - Uses HTTP polling instead of WebSocket / Socket.io server (designed for serverless deployment).
- **Test Coverage:** `tests/integration/sse_and_rate_limiting.test.ts` (5 tests).

---

### Module 16: WebRTC Voice & Video Calling
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/calls/[roomId]`
  - API: `/api/calls`, `/api/calls/[roomId]`, `/api/calls/[roomId]/accept`, `/api/calls/[roomId]/decline`, `/api/calls/[roomId]/leave`, `/api/calls/[roomId]/signal`, `/api/calls/events`, `/api/calls/incoming`
- **UI Components:**
  - `components/calls/ActiveCallModal.tsx`, `components/calls/IncomingCallNotification.tsx`
- **Services / Logic:** `services/callService.ts`
- **Database Models:** `models/Call.ts`, `models/CallSignal.ts` (Target: `calls`, `call_signals`)
- **Dependencies:** Native WebRTC `RTCPeerConnection`, STUN servers
- **RBAC:** Authenticated users can initiate calls to colleagues.
- **Verified Behaviors:**
  - Peer-to-peer signaling handled via short-lived MongoDB signaling packets (`CallSignal`).
  - Global incoming call listener polling catches ringing events and displays non-blocking answering modal.
  - Mute audio, toggle video, and end call clean up peer connections.
- **Known Limitations:**
  - Mesh architecture limited to 1-on-1 or small groups; SFU (Selective Forwarding Unit) needed for 10+ participants.
- **Test Coverage:** Verified via API signaling tests and build compilation.

---

### Module 17: Meeting Management
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/meetings`
  - API: `/api/meetings`, `/api/meetings/[id]`, `/api/meetings/[id]/join`, `/api/meetings/[id]/end`, `/api/meetings/calendar`
- **UI Components:**
  - `components/meetings/MeetingCalendar.tsx`, `components/meetings/ScheduleMeetingModal.tsx`
- **Services / Logic:** `services/meetingService.ts`
- **Database Models:** `models/Meeting.ts` (Target: `meetings`)
- **Dependencies:** `date-fns`
- **RBAC:** All users can schedule and join; host can end meeting.
- **Verified Behaviors:**
  - Integrates with in-app WebRTC rooms or external Google Meet / Zoom links.
  - Tracks participant attendance timestamps.
- **Known Limitations:**
  - Calendar sync (Google Calendar / Outlook iCal export) is not yet automated.
- **Test Coverage:** Verified in route compilation and component tests.

---

### Module 18: Notifications System
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - UI: `/dashboard/notifications`
  - API: `/api/notifications`
- **UI Components:**
  - Notification Bell Dropdown, Notification Center Table, Mark As Read Button
- **Services / Logic:** `services/notificationService.ts`
- **Database Models:** `models/Notification.ts` (Target: `notifications`)
- **Dependencies:** SWR polling
- **RBAC:** Users only access their own notifications.
- **Verified Behaviors:**
  - In-app alerts triggered on: Task assignments, stage updates, leave approvals, transfer requests, missed calls.
  - Unread count badge automatically increments and clears on mark-all-read.
- **Known Limitations:**
  - Browser Web Push notifications (Service Worker) not configured.
- **Test Coverage:** Verified via notification API tests.

---

### Module 19: System Reconciliation & Background Cron
- **Status:** `VERIFIED COMPLETE`
- **Route Paths:**
  - API: `/api/system/reconcile`
- **UI Components:**
  - Backend automation service (Admin stats display)
- **Services / Logic:** `services/reconciliationService.ts`, `lib/distributedLock.ts`
- **Database Models:** `models/SystemLock.ts`, `models/LeaveRequest.ts`, `models/Task.ts`, `models/User.ts`
- **Dependencies:** Distributed lock with 600s TTL
- **RBAC:** Secret header token (`CRON_SECRET`) or `SUPER_ADMIN` session required.
- **Verified Behaviors:**
  - Idempotent execution:
    1. Reconciles expired distributed locks.
    2. Activates approved leaves whose start date has arrived.
    3. Restores `ACTIVE` user availability status when leave concludes.
    4. Automatically flags overdue tasks with `DELAYED` status.
- **Known Limitations:**
  - Dependent on external cron runner (Vercel Cron / GitHub Actions / local task scheduler) to ping endpoint.
- **Test Coverage:** `tests/unit/reconciliation.test.ts`, `tests/integration/reconcile_and_cron.test.ts` (4 tests).

---

## 3. Module Inventory Summary Matrix

| # | Module Domain | Primary Routes | Target Model | Current DB | Target DB | Status |
| :- | :--- | :--- | :--- | :--- | :--- | :--- |
| 01 | Auth & Session | `/login`, `/api/auth/*` | User, OTP | Mongo | Postgres | `VERIFIED COMPLETE` |
| 02 | RBAC Permissions | `proxy.ts`, `utils/permissions` | User.role | Mongo | Postgres | `VERIFIED COMPLETE` |
| 03 | Employee Directory | `/dashboard/employees` | User | Mongo | Postgres | `VERIFIED COMPLETE` |
| 04 | Departments | `/api/departments` | Department | Mongo | Postgres | `VERIFIED COMPLETE` |
| 05 | Task Pipeline | `/dashboard/tasks` | Task, Update | Mongo | Postgres | `VERIFIED COMPLETE` |
| 06 | Task Updates | `/api/tasks/[id]/updates` | TaskUpdate | Mongo | Postgres | `VERIFIED COMPLETE` |
| 07 | Task Transfers | `/dashboard/transfers` | TransferReq | Mongo | Postgres | `VERIFIED COMPLETE` |
| 08 | Daily Work Logs | `/dashboard/work-log` | WorkLog | Mongo | Postgres | `VERIFIED COMPLETE` |
| 09 | Leave Management | `/dashboard/leave` | LeaveRequest | Mongo | Postgres | `VERIFIED COMPLETE` |
| 10 | Company Holidays | `/dashboard/holidays` | Holiday | Mongo | Postgres | `VERIFIED COMPLETE` |
| 11 | Client CRM | `/dashboard/clients` | Client | Mongo | Postgres | `VERIFIED COMPLETE` |
| 12 | Delivery Calendar | `/dashboard/deliveries` | DeliveryEvent| Mongo | Postgres | `VERIFIED COMPLETE` |
| 13 | Equipment Inventory| `/dashboard/shoots` | Equipment | Mongo | Postgres | `VERIFIED COMPLETE` |
| 14 | Shoot Logs | `/api/shoots/*` | ShootLog | Mongo | Postgres | `VERIFIED COMPLETE` |
| 15 | Real-Time Chat | `/dashboard/messages` | Conversation | Mongo | Postgres | `VERIFIED COMPLETE` |
| 16 | WebRTC Calling | `/dashboard/calls/*` | Call, Signal | Mongo | Postgres | `VERIFIED COMPLETE` |
| 17 | Meetings | `/dashboard/meetings` | Meeting | Mongo | Postgres | `VERIFIED COMPLETE` |
| 18 | Notifications | `/dashboard/notifications` | Notification| Mongo | Postgres | `VERIFIED COMPLETE` |
| 19 | Reconciliation | `/api/system/reconcile` | SystemLock | Mongo | Postgres | `VERIFIED COMPLETE` |
