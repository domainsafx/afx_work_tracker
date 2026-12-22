# AVANFlix Work Tracker — Phase 0 Technical Risk Register

**Document Reference:** `docs/implementation/PHASE_0_TECHNICAL_RISK_REGISTER.md`  
**Date:** November 24, 2026  
**Auditor:** Senior Application Security Engineer & Systems Architect  
**Status:** Active Technical Risk Assessment  
**Project:** employee-work-tracker (v1.0.0)  

---

## 1. Risk Evaluation Methodology

This risk register evaluates architectural, operational, security, and migration risks associated with the AVANFlix Work Tracker project.

Each risk is scored using a 5×5 Risk Matrix:
- **Severity / Impact (1–5):** 1 (Negligible) to 5 (Catastrophic)
- **Likelihood (1–5):** 1 (Rare) to 5 (Almost Certain)
- **Risk Score = Impact × Likelihood** (Low: 1–6, Medium: 8–12, High: 15–16, Critical: 20–25)

---

## 2. Technical Risk Matrix

```
     Impact ->
L    [ 1 ]       [ 2 ]       [ 3 ]       [ 4 ]       [ 5 ]
i  5 |           |           | TR-07     |           | 
k  4 |           |           | TR-06     | TR-03     | 
e  3 |           | TR-09     | TR-04     | TR-02     | TR-01 (CRITICAL)
l  2 |           | TR-10     | TR-08     | TR-05     | 
i  1 |           |           |           |           | 
h    -----------------------------------------------------
```

---

## 3. Granular Risk Entries

### Risk TR-01: Data Corruption or Loss during MongoDB to PostgreSQL Migration
- **Category:** Data Integrity & Migration
- **Severity:** 5 (Catastrophic) | **Likelihood:** 3 (Possible) | **Risk Score:** 15 (`CRITICAL`)
- **Description:** During the ETL extraction and loading of 21 collections into PostgreSQL relational tables, schema mismatches, type coercions (e.g., date strings vs timestamps), or dropped connections could result in orphaned records or lost historical work logs.
- **Trigger:** Running migration script without strict foreign-key dependency ordering or omitting rollback transactions.
- **Mitigation Strategy:**
  1. Full pre-migration MongoDB dump with cryptographic SHA-256 hash verification.
  2. Implement an idempotent two-phase migration script running within PostgreSQL `BEGIN ... COMMIT` transactions.
  3. Execute automated reconciliation scripts comparing document counts, field sums, and relationship foreign keys post-migration.
  4. Enforce a 14-day read-only MongoDB archive period prior to final decommissioning.
- **Contingency Plan:** Instant DNS switchback to MongoDB cluster if reconciliation detects data discrepancies > 0.001%.

---

### Risk TR-02: Foreign Key Violations during ObjectId-to-UUID Conversion
- **Category:** Relational Schema Architecture
- **Severity:** 4 (High) | **Likelihood:** 3 (Possible) | **Risk Score:** 12 (`HIGH`)
- **Description:** MongoDB allows documents with orphaned `ObjectId` references (e.g. `Task.assignedTo` referencing a deleted user, or `WorkLog.userId` referencing a deactivated account). PostgreSQL strictly enforces `FOREIGN KEY` constraints, which will cause ETL script abortion.
- **Trigger:** Executing `INSERT` statements with legacy dangling references.
- **Mitigation Strategy:**
  1. Author a pre-migration data cleansing script in MongoDB to identify and sanitize dangling ObjectIds.
  2. Implement fallback dummy records (e.g., `archived_user_system`) for orphaned audit records that must be retained for compliance.
  3. Maintain a persistent key-value mapping table (`legacy_mongo_id` VARCHAR(24) -> `postgres_uuid` UUID).
- **Contingency Plan:** Script automatically re-maps orphaned records to an "Unknown / Archived" relational entity rather than halting the migration.

---

### Risk TR-03: Cloudflare R2 Upload Failures & Presigned URL Timeouts
- **Category:** Infrastructure & Cloud Storage
- **Severity:** 4 (High) | **Likelihood:** 4 (Likely) | **Risk Score:** 16 (`HIGH`)
- **Description:** Onboarding candidates uploading multi-megabyte high-resolution scanned documents (Govt ID, academic portfolios) over mobile cellular connections may experience HTTP 403 (expired presigned URL) or upload timeouts.
- **Trigger:** Large file size (>10MB) combined with high network latency or brief presigned URL expiry (e.g. <5 minutes).
- **Mitigation Strategy:**
  1. Set presigned PUT URL expiration to 30 minutes with client-side chunked upload retries.
  2. Enforce strict client-side image compression (JPEG/WebP max 1920px width) prior to direct S3 transmission.
  3. Validate MIME type and file size headers on the signing endpoint before issuing presigned URLs.
- **Contingency Plan:** Provide fallback multi-part upload endpoint routed through Next.js server action if direct browser-to-R2 upload fails.

---

### Risk TR-04: Candidate PII Leakage & Data Privacy Violation
- **Category:** Application Security & Compliance
- **Severity:** 3 (Moderate) | **Likelihood:** 3 (Possible) | **Risk Score:** 9 (`MEDIUM`)
- **Description:** Recruitment onboarding captures sensitive Personally Identifiable Information (PII) including Bank Account Numbers, IFSC codes, PAN numbers, and Govt ID scans. Unauthorized viewing by non-authorized employees or unauthenticated token guessing poses legal and reputational liability.
- **Trigger:** Weak token entropy, missing RBAC checks on onboarding review endpoints, or public R2 bucket configuration.
- **Mitigation Strategy:**
  1. Onboarding invitation tokens must use cryptographically secure random bytes (`crypto.randomBytes(32).toString('hex')`) with a 72-hour TTL.
  2. Ensure Cloudflare R2 buckets are 100% private with no public read permissions.
  3. Gate candidate review endpoints strictly to `SUPER_ADMIN` role.
  4. Encrypt sensitive financial fields at rest using AES-256-GCM.
- **Contingency Plan:** Automated security alerts on 5 consecutive invalid token attempts; immediate token revocation mechanism.

---

### Risk TR-05: Equipment Concurrency Race Conditions on Hardware Reservation
- **Category:** Data Concurrency & Business Logic
- **Severity:** 4 (High) | **Likelihood:** 2 (Unlikely) | **Risk Score:** 8 (`MEDIUM`)
- **Description:** Multiple crew members simultaneously reserving the last remaining camera body or drone for an upcoming production shoot could lead to negative inventory counts or double booking.
- **Trigger:** Simultaneous checkout API requests arriving within the same database transaction window.
- **Mitigation Strategy:**
  1. Maintain the verified distributed locking mechanism (`lib/distributedLock.ts`) currently serialized via `SystemLock`.
  2. In PostgreSQL, enforce row-level locking: `SELECT available_count FROM equipment WHERE id = $1 FOR UPDATE`.
  3. Wrap the decrement and checkout log creation in an atomic database transaction.
- **Contingency Plan:** If inventory drops below 0 due to concurrency bug, system automatically cancels the second reservation and returns HTTP 409 Conflict.

---

### Risk TR-06: WebRTC Signaling Latency & Connection Failures
- **Category:** Network & Real-Time Communications
- **Severity:** 3 (Moderate) | **Likelihood:** 4 (Likely) | **Risk Score:** 12 (`HIGH`)
- **Description:** WebRTC peer connection establishment relies on polling `CallSignal` records in the database. Network latency or high concurrent call volume can cause SDP offer/answer packet drops, resulting in call setup failure.
- **Trigger:** High server load or peer connection behind strict symmetric NAT / enterprise firewalls.
- **Mitigation Strategy:**
  1. Configure secondary public Google STUN servers and evaluate TURN relay server provisioning (e.g. Coturn or Twilio Network Traversal).
  2. Implement client-side ICE candidate retry loops with 10-second timeout fallbacks.
  3. Ensure call signals are indexed on `roomId` and automatically purged via TTL index upon call termination.
- **Contingency Plan:** Allow fallback to scheduled external meeting link (Google Meet / Zoom) if direct WebRTC connection fails after 3 attempts.

---

### Risk TR-07: Mobile Keyboard Viewport Resizing & UI Distortion
- **Category:** User Interface & Mobile UX
- **Severity:** 3 (Moderate) | **Likelihood:** 5 (Almost Certain) | **Risk Score:** 15 (`HIGH`)
- **Description:** On mobile devices (iOS Safari and Android Chrome), focusing an input field opens the virtual keyboard, causing the visual viewport height (`100vh`) to collapse, potentially pushing modal submit buttons off-screen or creating layout overflow.
- **Trigger:** User opening forms or modals on small mobile screens.
- **Mitigation Strategy:**
  1. Utilize dynamic viewport units (`dvh` instead of `vh`) across all modal containers (`h-[100dvh]`, `max-h-[100dvh]`).
  2. Apply `overscroll-behavior: contain` and `position: fixed` to dialog overlays.
  3. Ensure form submission buttons remain pinned at the bottom or are placed within scrollable card bodies.
- **Contingency Plan:** Tested and verified via Playwright mobile emulation across 8 viewports.

---

### Risk TR-08: Auth.js v5 Session Invalidation during Adapter Transition
- **Category:** Security & Authentication
- **Severity:** 3 (Moderate) | **Likelihood:** 2 (Unlikely) | **Risk Score:** 6 (`MEDIUM`)
- **Description:** Transitioning from custom Mongoose credentials authorization to Prisma adapter could invalidate active JWT sessions, logging out active users or causing password verification failures.
- **Trigger:** Mismatched password hash salting or token payload claims during library refactor.
- **Mitigation Strategy:**
  1. Retain standard JWT session strategy (`strategy: "jwt"`) without switching to database sessions.
  2. Preserve exact `bcrypt.compare` algorithm and salt rounds (10 rounds).
  3. Verify token claims (`id`, `email`, `role`, `availabilityStatus`) remain byte-for-byte identical in `callbacks.jwt` and `callbacks.session`.
- **Contingency Plan:** Comprehensive unit test suite (`tests/unit/permissions.test.ts`, `tests/integration/api_auth_and_rbac.test.ts`) verifies session integrity before deployment.

---

### Risk TR-09: In-Memory Rate Limiter Reset on Serverless Cold Starts
- **Category:** Application Security & Availability
- **Severity:** 2 (Minor) | **Likelihood:** 3 (Possible) | **Risk Score:** 6 (`MEDIUM`)
- **Description:** The current rate limiter (`lib/rateLimit.ts`) stores IP request counts in memory (`Map<string, number[]>`). In serverless environments, cold starts or multi-instance routing reset the memory map, weakening brute-force protection.
- **Trigger:** Distributed attack hitting multiple serverless instances.
- **Mitigation Strategy:**
  1. Current limits are sufficient for standard single-instance or small cluster production.
  2. For enterprise scale, migrate rate limiting state to Upstash Redis or PostgreSQL unlogged tables with atomic increments.
- **Contingency Plan:** Cloudflare Web Application Firewall (WAF) rule sets upstream rate limits on `/api/auth/*`.

---

### Risk TR-10: Stale Distributed Locks on Unhandled Process Termination
- **Category:** Operational Stability
- **Severity:** 2 (Minor) | **Likelihood:** 2 (Unlikely) | **Risk Score:** 4 (`LOW`)
- **Description:** If a server process crashes while executing an equipment checkout or system reconciliation, the lock in `SystemLock` could remain acquired, blocking future operations.
- **Trigger:** Node.js process `SIGKILL` or memory overflow during locked critical section.
- **Mitigation Strategy:**
  1. All locks are issued with an explicit 60-second TTL timestamp (`expiresAt`).
  2. `lib/distributedLock.ts` automatically ignores locks where `Date.now() > lock.expiresAt`.
  3. The reconciliation cron (`/api/system/reconcile`) cleans expired locks periodically.
- **Contingency Plan:** Verified in `tests/integration/equipment_distributed_concurrency.test.ts` (expired locks auto-release cleanly).

---

## 4. Technical Risk Summary & Review Cadence

| Risk ID | Title | Level | Owner | Review Trigger |
| :--- | :--- | :--- | :--- | :--- |
| **TR-01** | Data Loss during MongoDB to Postgres Migration | `CRITICAL` | Lead Architect | Phase 2 Kickoff |
| **TR-02** | Foreign Key Violations on ObjectId to UUID | `HIGH` | Database Engineer | Phase 2 Kickoff |
| **TR-03** | Cloudflare R2 Upload Failures & Timeouts | `HIGH` | Backend Engineer | Phase 3 Kickoff |
| **TR-04** | Candidate PII Leakage & Data Privacy | `MEDIUM` | Security Engineer | Phase 3 Kickoff |
| **TR-05** | Equipment Concurrency Overselling | `MEDIUM` | Full-Stack Engineer | Ongoing |
| **TR-06** | WebRTC Signaling Latency & Drops | `HIGH` | Systems Engineer | Ongoing |
| **TR-07** | Mobile Keyboard Viewport Resizing | `HIGH` | Frontend Architect | Phase 1 Kickoff |
| **TR-08** | Auth.js Session Invalidation | `MEDIUM` | Security Engineer | Phase 2 Kickoff |
| **TR-09** | In-Memory Rate Limiter Serverless Reset | `MEDIUM` | DevOps Engineer | Post-Launch |
| **TR-10** | Stale Distributed Locks | `LOW` | Systems Engineer | Ongoing |

*This register must be reviewed and re-baselined at the commencement of each implementation phase.*
