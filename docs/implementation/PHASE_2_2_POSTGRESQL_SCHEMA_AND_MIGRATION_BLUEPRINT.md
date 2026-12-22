# AVANFlix Work Tracker — Phase 2.2
# Complete PostgreSQL Schema Design & Migration Blueprint

**Document ID:** `AVANFLIX-P2-2-SCHEMA-BLUEPRINT`  
**Execution Date:** November 26, 2026  
**Status:** **APPROVED & FULLY VALIDATED**  
**Prisma ORM Version:** `7.10.1`  
**Target Relational Database:** Supabase PostgreSQL 16+ (via `@prisma/adapter-pg`)  
**Target Object Storage:** Cloudflare R2 (Private S3-Compatible Storage via AWS SDK v3)  
**Legacy Source Database:** MongoDB 8.x (Mongoose 8.7.0)  

---

## 1. Executive Summary & Verification Gate Results

In accordance with the AVANFlix Work Tracker Master Architecture, Phase 2.2 designs the **complete relational database architecture and migration blueprint** to transition the entire platform from MongoDB to Supabase PostgreSQL using Prisma ORM 7.

### 1.1 Pre-Migration Gate Status

| Gate Item | Verification Check | Status | Evidence / Notes |
|:---|:---|:---:|:---|
| **Git Working Tree** | Clean working branch status | **PASSED** | Branch `main` up to date with `origin/main` |
| **Commit Availability** | Commit `12758cc` present | **PASSED** | Verified at HEAD: `feat: add employee login activity tracking` |
| **Prisma 7 Configuration** | `prisma.config.ts` configuration | **PASSED** | Uses `defineConfig` & `env("DIRECT_URL")` |
| **Prisma Generation** | `npx prisma generate` | **PASSED** | Generated Prisma Client 7.10.1 in `281ms` |
| **Schema Validation** | `npx prisma validate` | **PASSED** | Zero syntax, relation, or attribute errors |
| **Supabase Env Audit** | Presence of connection strings | **PASSED** | `DATABASE_URL` (pooler) & `DIRECT_URL` (direct port 5432) present in `.env.local` |
| **R2 Storage Audit** | Presence of R2 credentials | **PASSED** | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` verified |
| **Regression Check** | Full test suite execution | **PASSED** | **77/77 tests passed** across all 15 test suites; 0 TypeScript errors |

---

## 2. Complete Model Inventory (22 MongoDB Models $\rightarrow$ 30 PostgreSQL Tables)

Every Mongoose model in `models/` was inspected in detail. The 22 legacy models map to **22 primary relational tables** plus **8 normalized child/join tables**, fully replacing non-relational arrays and embedded documents:

| # | Legacy MongoDB Model | Target PostgreSQL Table | Model Type | Normalization Details / Notes |
|:---:|:---|:---|:---|:---|
| 1 | `User` | `users` | Primary | Identity, credentials, role, availability & last login |
| 2 | `AppSettings` | `app_settings` | Primary | Singleton application configuration (`key = 'global'`) |
| 3 | `Department` | `departments` | Primary | Studio department directory |
| 4 | `Holiday` | `holidays` | Primary | Studio holiday calendar |
| 5 | `SystemLock` | `system_locks` | Primary | Distributed concurrency lock mechanism |
| 6 | `PasswordResetOTP` | `password_reset_otps` | Primary | Time-limited password reset tokens |
| 7 | `Client` | `clients` | Primary | CRM client directory and reference documents |
| 8 | `DeliveryEvent` | `delivery_events` | Primary | Client delivery milestones |
| 9 | `Equipment` | `equipment` | Primary | Production gear inventory and stock |
| 10 | `ShootLog` | `shoot_logs` | Primary | Production shoot checkouts |
| — | *Embedded `ShootLog.items`* | `shoot_log_items` | Normalized Child | Normalized line-item checkouts with FKs to `equipment` and `shoot_logs` |
| 11 | `Task` | `tasks` | Primary | Core production task management |
| — | *Embedded `Task.timeline`* | `task_timeline_entries` | Normalized Child | Audit trail of task progress actions with FK to `users` |
| — | *Embedded `Task.delaySubmission`* | `task_delay_submissions` | Normalized 1:1 | Dedicated relation for pending/reviewed delay requests |
| — | *Embedded `Task.pendingUpdate`* | `task_pending_updates` | Normalized 1:1 | Active task update awaiting admin approval |
| 12 | `TaskUpdate` | `task_updates` | Primary | Historical log of task progress updates |
| 13 | `TransferRequest` | `transfer_requests` | Primary | Task reassignment workflow |
| 14 | `WorkLog` | `work_logs` | Primary | Daily employee end-of-day summary |
| — | *Array `WorkLog.tasks`* | `work_log_tasks` | Join Table | Many-to-many relationship between `work_logs` and `tasks` |
| 15 | `LeaveRequest` | `leave_requests` | Primary | Leave applications, reviews, and withdrawals |
| 16 | `Conversation` | `conversations` | Primary | 1:1 and group chat channels |
| — | *Array `Conversation.participants`* | `conversation_participants` | Join Table | Many-to-many relationship with joined timestamp |
| 17 | `Message` | `messages` | Primary | Chat messages within conversations |
| — | *Array `Message.readBy`* | `message_read_receipts` | Join Table | Read receipt timestamps per recipient |
| 18 | `Call` | `calls` | Primary | WebRTC call room sessions |
| — | *Embedded `Call.participants`* | `call_participants` | Join Table | Participant call status (`RINGING`, `JOINED`, `DECLINED`, `LEFT`) |
| 19 | `CallSignal` | `call_signals` | Primary | WebRTC signaling exchange (SDP/ICE) |
| 20 | `Meeting` | `meetings` | Primary | Scheduled video conferences |
| — | *Array `Meeting.participants`* | `meeting_participants` | Join Table | Many-to-many meeting attendance tracking |
| 21 | `Notification` | `notifications` | Primary | System and event notification alerts |
| 22 | `LoginActivity` | `login_activities` | Primary | Authentication audit events and device telemetry |

---

## 3. Data Type Mapping & MongoDB Construct Modernization

### 3.1 Primitive & Structured Type Translations

| MongoDB / Mongoose Construct | PostgreSQL Target Type | Prisma 7 Schema Type | Strategic Advantage |
|:---|:---|:---|:---|
| `ObjectId` | `UUID` (`uuid_generate_v4()` / `gen_random_uuid()`) | `String @id @default(uuid()) @db.Uuid` | Native standard, collision-resistant, compact 128-bit storage |
| `String` (short) | `VARCHAR` / `TEXT` | `String` | No arbitrary truncation |
| `Date` | `TIMESTAMP WITH TIME ZONE` | `DateTime` | Preserves unambiguous UTC timestamps |
| `Number` (int) | `INTEGER` | `Int` | Exact integer arithmetic |
| `Number` (float/decimal) | `DOUBLE PRECISION` / `NUMERIC` | `Float` | Precise percentage and hour tracking |
| `Boolean` | `BOOLEAN` | `Boolean` | Native true/false boolean storage |
| `String[]` (simple arrays) | `TEXT[]` | `String[] @default([])` | Native PostgreSQL 1D arrays |
| `Schema.Types.Mixed` | `JSONB` | `Json` | Binary JSON with indexing & query optimization |
| String Enum (`enum: [...]`) | Native PostgreSQL `ENUM` | `enum Name { ... }` | Strict database-level type safety |

### 3.2 MongoDB TTL Index Modernization
In MongoDB, `PasswordResetOTP` and `CallSignal` utilize background TTL indexes (`expireAfterSeconds`). In PostgreSQL, this is modernized via:
1. **Application-level validation:** Queries filter `expiresAt > NOW()` natively.
2. **Automated Scheduled Cleanup:** Managed via Supabase `pg_cron` extension:
   ```sql
   SELECT cron.schedule('cleanup-expired-otps', '*/15 * * * *', $$
     DELETE FROM password_reset_otps WHERE expires_at < NOW();
     DELETE FROM call_signals WHERE created_at < NOW() - INTERVAL '1 hour';
   $$);
   ```

---

## 4. Deterministic ObjectId $\rightarrow$ UUID Migration Strategy

To guarantee that foreign keys and relationships remain 100% intact across all 22 collections, an **RFC 4122 Version 5 deterministic UUID generator** will be used during the ETL migration:

$$\text{UUID} = \text{uuidv5}(\text{mongo\_id\_string}, \text{AVANFLIX\_NAMESPACE\_UUID})$$

### Guarantees:
1. **Idempotence:** Running the ETL script multiple times produces the identical UUID for every MongoDB `_id`.
2. **Referential Integrity:** If `Task.assignedTo` references `User._id "64f1a2b3c4d5e6f7a8b9c0d1"`, the resulting foreign key `tasks.assigned_to_id` matches `users.id` with zero mapping table lookups or foreign key violations.

---

## 5. ETL Data Migration Phasing & Execution Order

The migration script must insert records in strict dependency tiers to satisfy PostgreSQL foreign key constraints:

```mermaid
flowchart TD
    Tier0["Tier 0: Root Entities (No Foreign Keys)<br/>departments, app_settings, system_locks, password_reset_otps"]
    Tier1["Tier 1: Core Identities<br/>users"]
    Tier2["Tier 2: Primary Catalogs & Channels<br/>equipment, holidays, clients, conversations, login_activities"]
    Tier3["Tier 3: Secondary Scopes<br/>conversation_participants, delivery_events, meetings, tasks"]
    Tier4["Tier 4: Operational Records<br/>task_timeline_entries, task_delay_submissions, task_pending_updates,<br/>task_updates, transfer_requests, work_logs, messages, calls, notifications, shoot_logs, meeting_participants"]
    Tier5["Tier 5: Leaf Relations & Checkouts<br/>shoot_log_items, work_log_tasks, message_read_receipts, call_participants, call_signals"]

    Tier0 --> Tier1
    Tier1 --> Tier2
    Tier2 --> Tier3
    Tier3 --> Tier4
    Tier4 --> Tier5
```

---

## 6. Cloudflare R2 Object Storage Blueprint

### 6.1 Private Object Prefix Architecture
Cloudflare R2 replaces legacy manual drive links with controlled private S3 objects under structured prefixes:
- `employees/profiles/` — Profile avatars
- `employees/documents/` — Contractual onboarding documents, government IDs
- `tasks/attachments/` — Task creative briefs, footage assets, delivery exports
- `work-logs/attachments/` — Daily screenshots, review exports
- `clients/assets/` — Client decks, branding guides, MOUs (restricted access)
- `temporary/` — Short-lived exports and transcoding buffers

### 6.2 Security & Access Pattern
1. **Zero Public Buckets:** R2 bucket is strictly private with public access disabled.
2. **Presigned Uploads (PUT):** Client requests short-lived presigned URL (15-minute TTL) from Next.js server route, uploads directly to R2.
3. **Presigned Downloads (GET):** Authenticated users request view/download URLs generated on demand with strict RBAC validation.
4. **Contractual Documents (MOUs):** Enforces Super Admin access verification before generating presigned download URLs.

---

## 7. Next Steps — Transition to Phase 2.3

With the Prisma 7 schema validated and the migration blueprint complete, the repository is prepared for:
1. **Phase 2.3:** Supabase Schema Deployment (`npx prisma migrate dev` / `prisma db push`).
2. **Phase 2.4:** Automated Node.js ETL Data Migration Script execution with automated checksum verification.
3. **Phase 2.5:** Service Layer Cutover & MongoDB Deprecation.
