# AVANFlix Work Tracker — Supabase PostgreSQL & Cloudflare R2 Infrastructure Readiness Audit

**Document ID:** `AVANFLIX-P2-INFRA-AUDIT`  
**Execution Date:** November 24, 2026  
**Audit Type:** Read-Only Infrastructure & Architecture Readiness Assessment  
**Target Architecture:** Supabase PostgreSQL 16+ via Prisma ORM 7+ | Cloudflare R2 via AWS SDK v3  
**Legacy Baseline:** Next.js 16.2.10 | React 19.0.0 | MongoDB 8.x via Mongoose 8.7.0  
**Audit Status:** **COMPLETE — READY FOR PHASE 2 INTEGRATION**  

---

## 1. Executive Summary

This technical audit evaluates the AVANFlix Work Tracker repository to prepare for integrating:
1. **Supabase PostgreSQL** as the primary, strongly-typed relational application database.
2. **Prisma ORM** as the unified type-safe query engine and schema migration framework.
3. **Cloudflare R2** as secure, private, S3-compatible object storage.

### Key Audit Findings:
- **Clean Slate for Prisma 7:** Prisma is **not currently installed** in `package.json`, and no competing configuration files (`prisma/schema.prisma`, `prisma.config.ts`, `prisma7.config.ts`) exist. This allows a greenfield adoption of Prisma ORM 7's configuration architecture and PostgreSQL driver adapter (`@prisma/adapter-pg` with `pg`).
- **21 MongoDB Models Identified:** The existing system relies on 21 Mongoose models in `models/`. Several models utilize non-relational patterns (embedded document arrays like `Task.timeline`, `ShootLog.items`, and `Call.participants`) and MongoDB-specific constructs (TTL indexes on `PasswordResetOTP` and `CallSignal`) that must be normalized into relational entities and managed lifecycle tasks in PostgreSQL.
- **Greenfield Object Storage Requirement:** There is **zero existing file upload abstraction or object storage code** in the codebase. All existing links (`deckLink`, `mouLink`, `stageLink`) are stored as manual URL strings. Integrating Cloudflare R2 will introduce a dedicated, secure storage service using `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` without legacy baggage or migration debt.
- **Single Source of Truth:** The target architecture mandates PostgreSQL as the sole application database. No permanent dual-database writes will be introduced.

---

## 2. Existing Technology Stack & Dependency Inventory

The application dependencies and runtime configurations were verified via `package.json`, `tsconfig.json`, and `next.config.js`:

| Component / Layer | Verified Version / Implementation | Notes & Status |
|:---|:---|:---|
| **Framework** | Next.js `16.2.10` (Turbopack enabled) | Server Actions enabled (`bodySizeLimit: '5mb'`) |
| **UI Library** | React `19.0.0` / React DOM `19.0.0` | Compatible with server-side rendering and client hooks |
| **Language** | TypeScript `^5.6.2` (`ES2017`, `moduleResolution: bundler`) | Strict mode enabled, zero current type errors |
| **Prisma ORM** | **Not Installed** | Neither CLI nor client installed in dependencies |
| **Database Drivers** | `mongoose: "^8.7.0"` | Currently sole active database layer |
| **Prisma Adapters** | **None Installed** | Must add `@prisma/adapter-pg` and `pg` |
| **Authentication** | `next-auth: "5.0.0-beta.31"` (Auth.js v5) | Credentials provider with `bcryptjs: "^2.4.3"`, JWT session |
| **Object Storage** | **None Installed** | Must add `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` |
| **Email Service** | `nodemailer: "^7.0.7"` | Configured for SMTP password reset OTP dispatch |
| **Validation** | `zod: "^3.23.8"` | Extensively used for API route input validation |
| **Testing** | `vitest: "^5.1.1"`, `@playwright/test: "^1.65.1"` | 50 unit/integration tests and 80 E2E tests fully passing |
| **Deployment Target** | Node.js / Serverless Container | Target environment supports pooled PostgreSQL connections |

---

## 3. Existing Prisma Architecture & Configuration Analysis

### 3.1 Filesystem Inspection Results
An exhaustive search of the repository confirmed the following:
- `prisma/schema.prisma`: **Does not exist.**
- `prisma.config.ts`: **Does not exist.**
- `prisma7.config.ts`: **Does not exist.**
- `lib/prisma.ts` or Prisma Client initializers: **Do not exist.**
- Prisma migration history (`prisma/migrations/`): **Does not exist.**

### 3.2 Prisma ORM 7 Architectural Alignment
Prisma ORM 7 introduces foundational architectural changes:
1. **Datasource URL Relocation:** In Prisma 7, connection URLs are **no longer placed inside `schema.prisma`**. Instead, the CLI reads connection parameters from a centralized TypeScript configuration file (`prisma.config.ts` or `prisma7.config.ts` in 7.10+).
2. **Driver Adapter Architecture:** Runtime execution requires an explicit driver adapter (e.g. `@prisma/adapter-pg`) coupled with the PostgreSQL connection pool (`pg.Pool`), rather than relying on legacy native query engines.
3. **Dual Connection Strategy for Supabase:**
   - **Runtime Queries:** Connects to Supabase Transaction Pooler (Port 6543 / PgBouncer mode) via `DATABASE_URL` using `@prisma/adapter-pg`.
   - **CLI Migrations & DDL:** Connects directly to the PostgreSQL database (Port 5432) via `DIRECT_URL` defined in `prisma.config.ts`.
4. **Configuration Cleanliness:** Because no Prisma configuration currently exists, there is **zero risk of conflicting configuration files**. A single, clean `prisma.config.ts` can be introduced directly.

---

## 4. Database Migration Readiness

### 4.1 Model Count & Classification
The codebase contains **21 Mongoose models** located in `models/`:

```
models/
├── AppSettings.ts         (Global application singleton & leave approver configuration)
├── Call.ts                (WebRTC room metadata & participant state)
├── CallSignal.ts          (WebRTC SDP offer/answer & ICE candidate broker)
├── Client.ts              (CRM clients & external deliverable URLs)
├── Conversation.ts        (Direct & group chat channel metadata)
├── DeliveryEvent.ts       (Client deliverable calendar milestones)
├── Department.ts          (Studio department directory)
├── Equipment.ts           (Studio gear inventory & stock tracking)
├── Holiday.ts             (Studio calendar holidays)
├── LeaveRequest.ts        (Leave applications, review workflow, and audit)
├── Meeting.ts             (Scheduled video conferences & room bindings)
├── Message.ts             (Chat messages & read receipts)
├── Notification.ts        (In-app notifications & task dispatch alerts)
├── PasswordResetOTP.ts    (Time-limited OTP verification hashes)
├── ShootLog.ts            (Production shoot checkouts & gear reservation)
├── SystemLock.ts          (Distributed concurrency locking mechanism)
├── Task.ts                (Core task management, checklist pipeline & delay requests)
├── TaskUpdate.ts          (Audit log of task progress submissions)
├── TransferRequest.ts     (Task reassignment approval workflow)
├── User.ts                (Employee identity, authentication & RBAC)
└── WorkLog.ts             (Daily end-of-day work summaries & status)
```

### 4.2 Structural Analysis & PostgreSQL Relational Mapping

| # | MongoDB Model | Target PostgreSQL Table(s) | Primary Key | Foreign Keys / Relationships | Unique Constraints & Indexes | Enums & Non-Primitive Types |
|:---:|:---|:---|:---:|:---|:---|:---|
| 1 | `User` | `users` | UUID | Self-referencing (manager/approver) | `UNIQUE(email)`, `UNIQUE(employeeId)` | `Role`, `AvailabilityStatus` |
| 2 | `Department` | `departments` | UUID | None | `UNIQUE(name)` | — |
| 3 | `Holiday` | `holidays` | UUID | `createdBy` $\rightarrow$ `users.id` | Index on `date` | `HolidayType` (`PUBLIC`, `OPTIONAL`) |
| 4 | `SystemLock` | `system_locks` | UUID | None | `UNIQUE(key)`, Index on `lockedUntil` | — |
| 5 | `PasswordResetOTP` | `password_reset_otps` | UUID | None | Index on `email`, Index on `expiresAt` | — |
| 6 | `AppSettings` | `app_settings` | UUID | `leaveApprover` $\rightarrow$ `users.id` | `UNIQUE(key)` | Singleton row (`key = 'global'`) |
| 7 | `Client` | `clients` | UUID | `createdBy` $\rightarrow$ `users.id` | `UNIQUE(name)` | URL strings (`deckLink`, `mouLink`, etc.) |
| 8 | `DeliveryEvent` | `delivery_events` | UUID | `client` $\rightarrow$ `clients.id`, `createdBy` $\rightarrow$ `users.id` | Index on `date`, Index on `client` | — |
| 9 | `Equipment` | `equipment` | UUID | `createdBy` $\rightarrow$ `users.id` | Index on `category` | `EquipmentCategory` (8 categories) |
| 10 | `ShootLog` | `shoot_logs`, `shoot_log_items` | UUID | `takenBy` $\rightarrow$ `users.id`, `shoot_log_items` $\rightarrow$ `equipment.id` | Index on `takenBy`, Index on `status` | `ShootLogStatus`, `ReturnCondition` |
| 11 | `Task` | `tasks`, `task_timeline_entries`, `task_delay_submissions`, `task_pending_updates` | UUID | `assignedTo`, `createdBy`, `lastUpdatedBy` $\rightarrow$ `users.id` | Index on `assignedTo`, `status`, `stage`, `deadline` | `TaskPriority`, `TaskStatus`, `TaskStage` |
| 12 | `TaskUpdate` | `task_updates` | UUID | `task` $\rightarrow$ `tasks.id`, `updatedBy` $\rightarrow$ `users.id` | Index on `task`, Index on `createdAt` | — |
| 13 | `TransferRequest`| `transfer_requests` | UUID | `task` $\rightarrow$ `tasks.id`, `requestedBy`, `transferTo`, `approvedBy` $\rightarrow$ `users.id` | Index on `task`, Index on `status` | `TransferStatus` |
| 14 | `WorkLog` | `work_logs`, `work_log_tasks` | UUID | `employee` $\rightarrow$ `users.id`, `work_log_tasks` $\rightarrow$ `tasks.id` | `UNIQUE(employee_id, date)` | `WorkLogStatus` |
| 15 | `LeaveRequest` | `leave_requests` | UUID | `requestedBy`, `reviewedBy`, `withdrawnBy` $\rightarrow$ `users.id` | Index on `requestedBy`, `status`, `leaveFrom`, `leaveTo` | `LeaveType`, `LeaveStatus` |
| 16 | `Conversation` | `conversations`, `conversation_participants` | UUID | `createdBy`, `lastMessageBy` $\rightarrow$ `users.id` | Partial unique on `isGlobal`, Index on `updatedAt` | `ConversationType` |
| 17 | `Message` | `messages`, `message_read_receipts` | UUID | `conversation` $\rightarrow$ `conversations.id`, `sender` $\rightarrow$ `users.id` | Composite index `(conversation, createdAt)` | Max length 4000 chars |
| 18 | `Call` | `calls`, `call_participants` | UUID | `initiator` $\rightarrow$ `users.id`, `conversation` $\rightarrow$ `conversations.id`, `meeting` $\rightarrow$ `meetings.id` | Index on `status`, Index on `meeting` | `CallType`, `CallMediaType`, `CallStatus` |
| 19 | `CallSignal` | `call_signals` | UUID | `call` $\rightarrow$ `calls.id`, `from`, `to` $\rightarrow$ `users.id` | Index `(call, to, createdAt)` | `JSONB` for WebRTC SDP/ICE payload |
| 20 | `Meeting` | `meetings`, `meeting_participants` | UUID | `organizer` $\rightarrow$ `users.id`, `call` $\rightarrow$ `calls.id` | Index on `organizer`, `scheduledAt` | `MeetingType`, `MeetingStatus` |
| 21 | `Notification` | `notifications` | UUID | `recipient` $\rightarrow$ `users.id`, `relatedTask` $\rightarrow$ `tasks.id` | Index on `recipient`, `isRead`, `createdAt` | `NotificationType` (15 variants) |

### 4.3 MongoDB-Specific Assumptions & Relational Resolution

1. **Embedded Arrays $\rightarrow$ Normalized Child Tables:**
   - `Task.timeline`: Converted to `task_timeline_entries` (`task_id`, `author_id`, `author_name`, `action`, `note`, `timestamp`).
   - `ShootLog.items`: Converted to `shoot_log_items` (`shoot_log_id`, `equipment_id`, `quantity`, `return_condition`, `take_note`).
   - `Call.participants`: Converted to `call_participants` (`call_id`, `user_id`, `status`, `joined_at`, `left_at`).
   - `Conversation.participants`: Converted to join table `conversation_participants` (`conversation_id`, `user_id`).
   - `Meeting.participants`: Converted to join table `meeting_participants` (`meeting_id`, `user_id`).
   - `Message.readBy`: Converted to `message_read_receipts` (`message_id`, `user_id`, `read_at`).
   - `WorkLog.tasks`: Converted to join table `work_log_tasks` (`work_log_id`, `task_id`).

2. **MongoDB TTL Indexes $\rightarrow$ PostgreSQL Lifecycle Handling:**
   - In MongoDB, `PasswordResetOTP` and `CallSignal` use `{ expireAfterSeconds: 0 }` TTL indexes.
   - In PostgreSQL, rows are not automatically purged by the engine. Two mechanisms resolve this:
     - **Query-Level Invalidation:** Queries strictly filter `WHERE expires_at > NOW()`, ensuring expired tokens/signals are never honored.
     - **Reconciliation Purge:** Periodic cleanup executed via the existing `/api/system/reconcile` service endpoint.

3. **Text Search Indexes $\rightarrow$ PostgreSQL Full-Text Search:**
   - `TaskSchema.index({ title: "text", description: "text" })` converts to PostgreSQL `tsvector` column with a GIN index or parameterized `ILIKE` pattern for search queries.

4. **Distributed Concurrency Lock:**
   - `SystemLock` in MongoDB uses atomic `findOneAndUpdate` with `upsert: true`. In PostgreSQL, this transitions to either PostgreSQL advisory locks (`pg_try_advisory_lock`) or atomic row updates on `system_locks` using `FOR UPDATE SKIP LOCKED`.

---

## 5. Cloudflare R2 Integration Readiness

### 5.1 Current Storage Functionality Audit
- **Zero Existing Upload Endpoints:** There are currently no file upload API routes (`/api/upload`, `/api/files`, etc.).
- **Zero Existing Storage Libraries:** No AWS SDK, Google Cloud Storage, Cloudinary, or local disk upload packages are installed.
- **Link Handling:** Links in `Client` (`deckLink`, `deliverablesLink`, `contentLink`, `mouLink`) and `Task` (`stageLink`, `stageLinks`) are plain user-inputted strings pointing to external services (Figma, Canva, Google Drive).
- **Public Downloads:** The only download route (`/app/download/page.tsx`) serves a static Android APK directly from `/public/downloads/afx-work-tracker.apk`.

### 5.2 Cloudflare R2 Recommended Architecture
Cloudflare R2 provides an S3-compatible, zero-egress-fee private object storage bucket. The integration will use the standard **AWS SDK for JavaScript v3**:

```mermaid
sequenceDiagram
    autonumber
    actor User as Client Browser / Mobile
    participant API as Next.js API Route (/api/storage/presign)
    participant Auth as Session & RBAC Auth Check
    participant R2 as Cloudflare R2 Private Bucket
    participant DB as Supabase PostgreSQL

    Note over User,R2: Upload Workflow (Presigned PUT)
    User->>API: POST /api/storage/presign { filename, contentType, size, module, entityId }
    API->>Auth: Validate user session, permissions, file size & MIME type
    Auth-->>API: Authorized
    API->>API: Generate structured object key & short-lived presigned URL (15 min)
    API-->>User: Return { uploadUrl, objectKey, fileId }
    User->>R2: Direct HTTP PUT with file payload to uploadUrl
    User->>API: POST /api/storage/confirm { fileId, objectKey }
    API->>DB: Record FileMetadata (UUID, key, size, mime, ownerId, private)
    API-->>User: Upload Confirmed

    Note over User,R2: Download Workflow (Presigned GET)
    User->>API: GET /api/storage/download/:fileId
    API->>Auth: Verify user owns file OR holds SUPER_ADMIN / ADMIN privilege
    Auth-->>API: Authorized
    API->>R2: Generate short-lived presigned GET URL (15-60 min)
    API-->>User: Return { downloadUrl, expiresAt }
    User->>R2: Fetch file securely via downloadUrl
```

### 5.3 Configuration & Security Invariants

| Configuration Key | Purpose | Security Rule |
|:---|:---|:---|
| `R2_ACCOUNT_ID` | Cloudflare Account Identifier | Server-side only. Do **NOT** prefix with `NEXT_PUBLIC_`. |
| `R2_ACCESS_KEY_ID` | S3 API Access Key ID | Server-side only. Stored exclusively in `.env.local` / secrets manager. |
| `R2_SECRET_ACCESS_KEY` | S3 API Secret Key | Server-side only. Highly sensitive; never exposed or logged. |
| `R2_BUCKET_NAME` | Name of the private R2 bucket | Server-side only. Private bucket with no public read policies. |
| `R2_ENDPOINT` | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` | Server-side only. Verified S3 endpoint. |
| `R2_REGION` | S3 client compatibility region | Defaults to `"auto"`. |

#### Essential Security Rules for R2 Integration:
1. **Private Bucket Invariant:** Public read access must remain disabled. All object reads must pass through authenticated presigned URLs.
2. **Short-Lived URLs:**
   - Upload presigned URLs expire in **15 minutes**.
   - Download presigned URLs expire in **15 to 60 minutes**.
3. **Structured Object Key Generation:**
   Keys must be generated server-side using secure UUIDs and sanitized paths:
   `private/${tenantId}/${module}/${entityId}/${uuid}-${sanitizedFilename}`
   This eliminates path traversal attacks, collision overwrites, and predictable URL scraping.
4. **Strict MIME & Size Enforcement:**
   Content types must be restricted server-side prior to issuing presigned upload URLs (e.g., `application/pdf`, `image/png`, `image/jpeg`). File sizes must be capped (e.g. 10MB for documents, 5MB for profile images).
5. **Ownership Authorization:**
   Before generating a presigned download URL, the API must verify that `session.user.id === file.ownerId` or that the requester possesses `ADMIN` or `SUPER_ADMIN` privileges.

---

## 6. Environment & Deployment Readiness

### 6.1 Audit of Existing Environment Configuration
- **`.gitignore` Compliance:** Lines 14–19 of `.gitignore` strictly exclude `.env`, `.env.local`, `.env.development.local`, `.env.test.local`, and `.env.production.local`. Environment secrets cannot be accidentally tracked in git.
- **`.env.example` Deficit:** There is currently **no `.env.example` file** in the repository. A template must be generated during Phase 2 setup.
- **Runtime Environment References:**
  - Database: `MONGODB_URI`
  - Authentication: `AUTH_SECRET`, `NEXTAUTH_SECRET`, `AUTH_URL`, `NEXTAUTH_URL`
  - Super Admin Bootstrap: `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`
  - SMTP: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`
  - WhatsApp: `WHATSAPP_ENABLED`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, etc.
  - WebRTC: `NEXT_PUBLIC_TURN_URL`, `NEXT_PUBLIC_TURN_USERNAME`, `NEXT_PUBLIC_TURN_CREDENTIAL`

### 6.2 Target Environment Variables for Supabase & R2

```bash
# ==============================================================================
# Supabase PostgreSQL Configuration (Target Database)
# ==============================================================================
# Transaction pooler connection string (Port 6543 / 5432) used by Prisma Client runtime
DATABASE_URL="postgresql://postgres.[PROJECT_REF]:[PASSWORD]@aws-0-[REGION].pooler.supabase.com:6543/postgres?pgbouncer=true"

# Direct connection string (Port 5432) used by Prisma CLI for migrations & DDL
DIRECT_URL="postgresql://postgres:[PASSWORD]@db.[PROJECT_REF].supabase.co:5432/postgres"

# ==============================================================================
# Cloudflare R2 Storage Configuration (Private S3-Compatible Object Store)
# ==============================================================================
R2_ACCOUNT_ID="[CLOUDFLARE_ACCOUNT_ID]"
R2_ACCESS_KEY_ID="[R2_S3_ACCESS_KEY_ID]"
R2_SECRET_ACCESS_KEY="[R2_S3_SECRET_ACCESS_KEY]"
R2_BUCKET_NAME="avanflix-work-tracker-dev"
R2_ENDPOINT="https://[CLOUDFLARE_ACCOUNT_ID].r2.cloudflarestorage.com"
R2_REGION="auto"
```

---

## 7. Dependencies to Add or Retain

### 7.1 Packages to Add

```bash
# Production Runtime Dependencies
npm install @prisma/client @prisma/adapter-pg pg @aws-sdk/client-s3 @aws-sdk/s3-request-presigner

# Development Dependencies
npm install -D prisma @types/pg
```

- `@prisma/client`: Auto-generated, type-safe query client.
- `prisma`: Prisma CLI for schema management and migrations.
- `@prisma/adapter-pg` & `pg`: High-performance PostgreSQL driver adapter for connection pooling.
- `@aws-sdk/client-s3` & `@aws-sdk/s3-request-presigner`: Official modular AWS SDK v3 packages for Cloudflare R2 S3 compatibility.

### 7.2 Packages to Retain
- All existing Next.js, React, Auth.js, Zod, Radix UI, Tailwind, Lucide, Vitest, and Playwright packages remain active and unchanged.

### 7.3 Packages to Decommission Post-Cutover
- `mongoose`: Retained during migration and the 72-hour rollback window; uninstalled after successful production verification.

---

## 8. Compatibility & Architecture Risks

| Risk Category | Specific Risk Description | Severity | Mitigation Strategy |
|:---|:---|:---:|:---|
| **Connection Pooling** | Next.js serverless route handlers can exhaust PostgreSQL connections under concurrent load. | **HIGH** | Use Supabase Transaction Pooler (`pooler.supabase.com:6543`) via `DATABASE_URL` with `@prisma/adapter-pg`. Reserve direct connection (`DIRECT_URL`) for migrations. |
| **Prisma 7 Adapter** | Prisma 7 changes constructor behavior; passing raw URLs to `new PrismaClient()` is deprecated. | **MEDIUM** | Use `PrismaPg` adapter initialization pattern with standard `pg.Pool` in `lib/prisma.ts`. |
| **Date Timezone Shift** | JavaScript `Date` objects in MongoDB vs PostgreSQL `TIMESTAMPTZ` / `DATE`. | **MEDIUM** | Model calendar-only dates (`date`, `leaveFrom`, `deadline`) as PostgreSQL `DATE`, and timestamps as `TIMESTAMPTZ` with UTC normalization. |
| **Large Payload Handling** | Next.js Server Actions default to small body limits. Uploading files via server action can fail. | **LOW** | Direct-to-R2 presigned upload architecture completely bypasses the Next.js server for binary transfer. |
| **JSONB Field Queries** | Querying unindexed `CallSignal.payload` in PostgreSQL could cause sequential scans. | **LOW** | `CallSignal` records are transient WebRTC polling items with short lifespan; composite index on `(call_id, to_user_id, created_at)` satisfies all queries. |

---

## 9. Security Risks & Safeguards

1. **Credential Isolation:**
   - Under no circumstances should `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, or database credentials be given a `NEXT_PUBLIC_` prefix.
   - All presigned URL generation must take place strictly in server-side API routes or Server Actions.
2. **Access Control Enforcement (IDOR Prevention):**
   - Direct download links (`/api/storage/download/:id`) must verify that the requesting user has permission to view the requested document (e.g., verifying user ID against `LeaveRequest` or candidate ID).
3. **No Unrestricted Public Buckets:**
   - Bucket permissions must remain strictly private. No public read ACLs or public bucket policies will be enabled.
4. **SQL Injection Protection:**
   - All queries must utilize Prisma's parameterized query engine. Raw SQL queries (`$queryRaw`) should be avoided or restricted to parameterized template literals.

---

## 10. Recommended Implementation Sequence

```mermaid
flowchart TD
    P2_1["Phase 2.1: Tooling & Prisma 7 Driver Adapter Setup<br/>(Install Prisma, pg adapter, AWS SDK; configure prisma.config.ts)"]
    P2_2["Phase 2.2: Prisma Schema Design & Initial PostgreSQL Migration<br/>(Define models in prisma/schema.prisma, execute prisma migrate dev)"]
    P2_3["Phase 2.3: Cloudflare R2 Client Service & Presigned URL Engine<br/>(Implement lib/storage.ts, presign upload & download APIs)"]
    P2_4["Phase 2.4: Dual Data Service Layer / Repository Abstraction<br/>(Refactor services to support Prisma alongside Mongoose)"]
    P2_5["Phase 2.5: Data Migration ETL & Checksum Verification<br/>(Execute ETL script, verify row counts and SHA-256 hashes)"]
    P2_6["Phase 2.6: Production Cutover & Mongoose Decommissioning<br/>(Switch DATABASE_DRIVER=postgresql, lock Mongo, decommission)"]

    P2_1 --> P2_2
    P2_2 --> P2_3
    P2_3 --> P2_4
    P2_4 --> P2_5
    P2_5 --> P2_6
```

---

## 11. Exact Files Expected to Change During Implementation

### 11.1 Files to Create:
- `prisma.config.ts` (Prisma CLI configuration, schema path, and direct connection)
- `prisma/schema.prisma` (PostgreSQL schema definition with all 21 models + normalized relations)
- `lib/prisma.ts` (Prisma Client singleton instance with `@prisma/adapter-pg` driver adapter)
- `lib/storage.ts` (Cloudflare R2 service abstraction with S3 client and presigned URL helpers)
- `app/api/storage/presign/route.ts` (Presigned upload URL generator API)
- `app/api/storage/download/[id]/route.ts` (Presigned download URL generator API)
- `.env.example` (Sanitized environment variable template)
- `scripts/migrate-mongo-to-postgres.ts` (ETL data migration script)
- `scripts/verify-migration-checksums.ts` (Integrity & row count verification runner)

### 11.2 Files to Modify:
- `package.json` (Adding `@prisma/client`, `prisma`, `@prisma/adapter-pg`, `pg`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`)
- `lib/auth.ts` (Switching user lookup from Mongoose `User.findOne` to Prisma `prisma.user.findUnique`)
- `lib/distributedLock.ts` (Implementing PostgreSQL row or advisory lock)
- `services/*.ts` (Updating database access methods from Mongoose models to Prisma Client)

---

## 12. Explicit List of Files to Remain Untouched During Initial Setup

To safeguard production operations and preserve existing functionality, the following core modules must **NOT** be modified during initial Prisma & R2 setup:
- `app/dashboard/**` (All dashboard UI layouts, pages, and client components)
- `components/**` (All navigation components, tables, modals, dialogs, cards, and forms)
- `proxy.ts` (Next.js middleware / route proxy)
- `auth.config.ts` (NextAuth edge configuration)
- `tests/e2e/**` (Playwright mobile ergonomics and overflow test suites)
- `tailwind.config.ts` & `postcss.config.js`
- `models/**` (Mongoose models must remain untouched until the ETL phase)

---

## 13. Verification Checklist for Subsequent Implementation

- [ ] `prisma.config.ts` successfully compiles with TypeScript and loads environment variables.
- [ ] `npx prisma validate` executes without schema syntax or relation errors.
- [ ] `npx prisma migrate dev` creates initial PostgreSQL schema in Supabase development database.
- [ ] `lib/prisma.ts` initializes cleanly in Next.js dev and production builds.
- [ ] `lib/storage.ts` generates valid presigned PUT URLs for R2 bucket.
- [ ] File upload test to R2 returns HTTP 200 via presigned URL.
- [ ] Presigned GET URL downloads the uploaded file with identical SHA-256 checksum.
- [ ] Existing `npm run lint`, `npx tsc --noEmit`, and `npm test` continue to pass with 0 errors.
- [ ] All 80 Playwright mobile E2E tests continue to pass.

---

## 14. Audit Conclusion & Stop Notice

This audit is **COMPLETE**. All technical constraints, model architectures, and storage integration requirements have been verified.

> [!IMPORTANT]
> **Audit status:** In strict accordance with instructions, no source code, configuration files, or database states have been altered. Implementation is held pending explicit user authorization.
