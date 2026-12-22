# AVANFlix Work Tracker — Phase 0 Architecture Gap Analysis

**Document Reference:** `docs/implementation/PHASE_0_ARCHITECTURE_GAP_ANALYSIS.md`  
**Date:** November 24, 2026  
**Auditor:** Senior Software Architect & HRMS Solution Architect  
**Status:** Approved Target vs. Current Codebase Gap Analysis  
**Project:** employee-work-tracker (v1.0.0)  

---

## 1. Executive Summary

This document contrasts the **Current Operational State** of the AVANFlix Work Tracker codebase against the **Approved Target Architecture**.

### The Strategic Pillars of Target Architecture
1. **Single Source of Truth Database:** PostgreSQL 16+ via Prisma ORM is the sole target database. MongoDB is strictly a legacy source to be decommissioned post-migration. Dual-database topologies are explicitly rejected.
2. **First-Party Document & Asset Storage:** Cloudflare R2 object storage (S3-compatible) replaces disparate third-party external links for onboarding contracts, NDAs, identity documents, and media deliverables.
3. **End-to-End Onboarding Lifecycle:** A fully integrated recruitment and employee onboarding workflow bridging candidate creation, document verification, stipend calculation, digital signature, and automated employee provisioning.
4. **Mobile-First Responsiveness:** Zero-horizontal-scrolling UI across all viewport widths (320px–768px), touch-optimized controls, and streamlined mobile navigation.

---

## 2. Comprehensive Architectural Gap Matrix

| Architecture Dimension | Current Codebase State | Approved Target Architecture | Gap Severity | Primary Technical Challenge |
| :--- | :--- | :--- | :--- | :--- |
| **Primary Database** | MongoDB 8.x (Mongoose 8.7.0) | PostgreSQL 16+ (Prisma ORM v6.x) | `CRITICAL` | ObjectIds to UUID conversion; relational foreign keys & ACID transactions |
| **Document Storage** | External Drive URLs (Google Drive / Vimeo) | Cloudflare R2 (S3 API + Presigned URLs) | `HIGH` | Bucket provisioning; secure presigned upload/download pipelines |
| **Recruitment & Onboarding**| 0% Code (Documented in Phase 0 architecture) | Complete Candidate Lifecycle & Document Signing | `HIGH` | Candidate portal; salary math; digital contract generation |
| **Mobile Responsiveness** | Zero-overflow achieved; desktop navigation | Bottom mobile navigation bar; enhanced touch targets (>=44px) | `MEDIUM` | Mobile UX refinement without breaking desktop layout |
| **Authentication Adapter** | Auth.js v5 with custom Mongoose lookup | Auth.js v5 with Prisma PostgreSQL adapter | `MEDIUM` | Session token schema alignment; password hash preservation |
| **Concurrency Locking** | MongoDB `SystemLock` collection with TTL | PostgreSQL Row-Level Locking (`FOR UPDATE`) / Redis | `MEDIUM` | Migrating equipment reservation locking logic |
| **Real-Time Signaling** | Short-polling MongoDB `CallSignal` collection | HTTP Streaming / Server-Sent Events / WebSockets | `LOW` | Polling overhead reduction for WebRTC & chat |

---

## 3. Detailed Dimension Analysis

### 3.1 Database: MongoDB to PostgreSQL via Prisma ORM

#### Current State
- The application relies on 21 Mongoose models located in `models/*.ts`.
- Relationships are maintained loosely using `mongoose.Schema.Types.ObjectId` references (`ref: "User"`, `ref: "Task"`).
- Query patterns utilize Mongoose `populate()`, `.lean()`, and manual `.toObject()` mutations.
- Concurrency control utilizes atomic `$inc`, `$set`, and an explicit `SystemLock` model for equipment and reconciliation.

#### Target Architecture
- PostgreSQL is the sole, permanent database engine.
- Prisma ORM (`prisma/schema.prisma`) provides type-safe relational mappings, strict foreign key constraints (`ON DELETE CASCADE` / `ON DELETE RESTRICT`), and automated migrations (`npx prisma migrate deploy`).
- Primary keys transition from 24-character hexadecimal `ObjectId` strings to standard RFC 4122 `UUID v4` strings.
- 21 models translate to 21 relational tables with explicit foreign key relations, unique composite indexes, and enum types.

#### Migration Path & Interoperability
1. **Schema Definition:** Generate complete `schema.prisma` mapping all 21 models + 6 new Onboarding models.
2. **ETL Scripting:** Author idempotent extraction and loading scripts in `scripts/migrate-mongo-to-postgres.ts`.
3. **ID Mapping Table:** Maintain an in-memory or staging table mapping legacy MongoDB `_id` to PostgreSQL `id` (UUID).
4. **Service Layer Swap:** Refactor `services/*.ts` to call Prisma Client methods (`prisma.user.findUnique`, `prisma.task.update`) instead of Mongoose models.

---

### 3.2 Storage: External Drive Links to Cloudflare R2

#### Current State
- Users paste external web URLs (Google Drive folders, Dropbox links, YouTube unlisted URLs) into input fields for task deliverables, client MOU documents, and equipment manuals.
- No direct binary file upload exists in the application.

#### Target Architecture
- Cloudflare R2 object storage configured with S3-compatible `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`.
- Private bucket for confidential employee documents (Govt ID, Aadhar/PAN, Academic certificates, Signed Offer Letters).
- Presigned PUT URLs generated by API route (`/api/onboarding/upload-url`) allow direct client-to-R2 upload with content-type and size limits (max 10MB per document).
- Presigned GET URLs generated on-demand with 15-minute expiration for secure authorized document viewing.

---

### 3.3 Employee Recruitment & Onboarding Module

#### Current State
- No onboarding code exists in `app/`, `components/`, or `services/`.
- Employee creation is limited to direct administrative user creation in `/dashboard/employees` (`name`, `email`, `role`, `department`, `designation`, `password`).

#### Target Architecture Requirements
1. **Candidate Initiation:** Super Admin enters candidate profile (`firstName`, `lastName`, `email`, `phone`, `designation`, `department`, `employmentType`, `annualCTC` or `monthlyStipend`, `joiningDate`).
2. **Onboarding Token & Wizard:** System sends email with a unique 32-character onboarding token (`/onboard/[token]`).
3. **Public Step-by-Step Portal:**
   - Step 1: Personal Details & Emergency Contact.
   - Step 2: Bank Account & Tax Details (IFSC, Account Number, PAN).
   - Step 3: Document Uploads (Govt Photo ID, Academic Certificates).
   - Step 4: Digital Contract & NDA Review with Signature Pad canvas.
4. **Administrative Verification:** Super Admin reviews submitted packet, approves or requests revision.
5. **Account Provisioning:** Upon final approval, candidate status shifts to `CONVERTED`, creating an active `User` account with generated temporary credentials and welcome email.

---

### 3.4 Mobile Responsiveness & Zero Horizontal Overflow

#### Current State
- **Audit Verification:** 144 / 144 mobile overflow tests passed across 8 viewports (320px–768px).
- Tables collapse to responsive cards using CSS grid and conditional visibility.
- Horizontal scroll is completely eliminated on all 19 dashboard pages and public portals.

#### Target Phase 1 Enhancements
- While zero horizontal overflow is verified, mobile user ergonomics require refinement:
  - **Touch Targets:** Ensure all buttons, icon triggers, and form fields achieve minimum 44px × 44px clickable area (WCAG 2.5.5).
  - **Mobile Bottom Navigation Bar:** Quick navigation pills at screen bottom for thumb access to Tasks, Messages, Work Log, and Profile.
  - **Mobile Dialog Viewports:** Full-screen modal sheets (`h-[100dvh]`) on viewports `<640px` to prevent nested scrolling conflicts.

---

## 4. Architectural Readiness Assessment

```mermaid
flowchart TD
    subgraph CurrentCodebase["Current Codebase (Verified Baseline)"]
        Mongo["MongoDB 8.x + Mongoose"]
        AuthM["Auth.js v5 (Mongoose Session)"]
        ExtStorage["External Drive URLs"]
        ZeroScroll["Zero Horizontal Scroll (100% Pass)"]
        StandardCRUD["Standard 19 Modules CRUD"]
    end

    subgraph TargetArchitecture["Approved Target Architecture"]
        Postgres["PostgreSQL 16+ via Prisma ORM"]
        AuthP["Auth.js v5 (Prisma Adapter)"]
        R2["Cloudflare R2 Object Storage"]
        MobileTouch["Phase 1 Mobile Touch & Bottom Nav"]
        Onboarding["Phase 3 Onboarding Lifecycle"]
    end

    Mongo -->|Phase 2 & 4 Migration| Postgres
    AuthM -->|Phase 2 Adapter Swap| AuthP
    ExtStorage -->|Phase 3 R2 SDK| R2
    ZeroScroll -->|Phase 1 UI Polish| MobileTouch
    StandardCRUD -->|Phase 3 Integration| Onboarding
```

---

## 5. Decision Gates & Implementation Prerequisites

Before transitioning between subsequent project phases, the following prerequisite gates must be satisfied:

1. **Phase 0 (Current):** Complete repository audit, module inventory, gap analysis, and risk register approved by stakeholder.
2. **Phase 1 (Next):** Complete Mobile Responsiveness Polish:
   - Touch targets >= 44px across all forms and tables.
   - Mobile bottom navigation bar for quick access.
   - Full-screen mobile dialog optimization.
   - Zero horizontal overflow regression test suite re-verified.
3. **Phase 2:** Database & Storage Infrastructure:
   - Provision PostgreSQL database instance.
   - Configure Prisma schema and generate client.
   - Configure Cloudflare R2 bucket and credentials.
4. **Phase 3:** Onboarding Module Development:
   - Implement candidate models, public wizard, signature canvas, and document uploads.
5. **Phase 4:** Production Data Migration:
   - Execute MongoDB to PostgreSQL ETL pipeline.
   - Verify 100% data integrity and parity.
   - Switch DNS and decommission legacy MongoDB instance.
