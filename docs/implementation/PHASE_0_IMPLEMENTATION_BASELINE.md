# AVANFlix Work Tracker — Phase 0 Implementation Baseline

**Document Reference:** `docs/implementation/PHASE_0_IMPLEMENTATION_BASELINE.md`  
**Date:** November 24, 2026  
**Auditor:** Senior Full-Stack Architect & Engineering Lead  
**Status:** Approved Master Baseline & Phased Implementation Roadmap  
**Project:** employee-work-tracker (v1.0.0)  

---

## 1. Executive Summary & Baseline Declaration

This document constitutes the authoritative **Implementation Baseline** for the AVANFlix Work Tracker project. It synthesizes all findings from the Phase 0 Repository Audit, Module Inventory, Architecture Gap Analysis, Technical Risk Register, and Mobile Readiness Audit.

### Master Directives
1. **No Application Rebuilding:** Existing, working functionality must be preserved. Code refactoring must be incremental and strictly justified.
2. **PostgreSQL as Sole Target Database:** PostgreSQL 16+ via Prisma ORM is the definitive, permanent destination database. MongoDB is retained solely as a legacy data source during the transition and rollback window.
3. **Cloudflare R2 as Target Storage:** Cloudflare R2 object storage replaces external third-party drive links for candidate onboarding documents, contracts, and media deliverables.
4. **Zero Horizontal Scrolling:** Strict vertical-only scrolling across all devices (320px–768px+) is established and verified as a permanent quality standard.
5. **Phase Sequencing:** Phase 1 Mobile Ergonomics & Polish is the immediate implementation priority. PostgreSQL migration and Onboarding module implementation will proceed sequentially thereafter.

---

## 2. Verified Technical Stack Baseline

| Technology Layer | Operational Baseline | Target State (Post-Phased Execution) |
| :--- | :--- | :--- |
| **Framework** | Next.js 16.2.10 (App Router, Turbopack) | Next.js 16.2.x (Unchanged) |
| **UI Library** | React 19.0.0 & React DOM 19.0.0 | React 19.0.x (Unchanged) |
| **Language** | TypeScript 5.7.2 (`strict: true`) | TypeScript 5.7.x (Unchanged) |
| **Styling** | Tailwind CSS 3.4.17 + PostCSS | Tailwind CSS 3.4.x (Mobile touch enhancements) |
| **Primary Database** | MongoDB 8.x via Mongoose 8.7.0 | PostgreSQL 16+ via Prisma ORM v6.x |
| **Authentication** | Auth.js v5 (NextAuth v5.0.0-beta.31) | Auth.js v5 with PostgreSQL/Prisma session |
| **Document Storage** | External Drive URLs | Cloudflare R2 Object Storage (S3 API) |
| **Automated Testing** | Vitest 5.1.1 (50/50 tests passing) | Vitest + Expanded Prisma integration suites |
| **End-to-End Testing**| Playwright 1.49.1 (144/144 viewports pass) | Playwright Mobile & E2E Regression suites |

---

## 3. Verified Metrics & Health Indicators

### 3.1 Verification Commands Output Summary
- **Lint Check (`npm run lint`):** PASS (Exit code 0, 0 warnings, 0 errors).
- **TypeScript Typecheck (`npx tsc --noEmit`):** PASS (Exit code 0, 0 type errors).
- **Unit & Integration Suite (`npm test`):** PASS (13 test files, 50 tests passed, 0 failed, 8.66s duration).
- **Production Build (`npm run build`):** PASS (Compiled in 18.1s, static pages generated in 1.2s, 80 routes compiled).
- **Mobile Responsiveness Suite:** PASS (144 / 144 checks passed across 8 viewport widths: 320px–768px).

### 3.2 Route Inventory Overview (80 Routes Total)
- **Public & Auth Pages (4):** `/login`, `/forgot-password`, `/download`, `/_not-found`.
- **Protected Dashboard Pages (15):** `/dashboard`, `/dashboard/tasks`, `/dashboard/tasks/[id]`, `/dashboard/transfers`, `/dashboard/work-log`, `/dashboard/reports`, `/dashboard/employees`, `/dashboard/employees/[id]`, `/dashboard/leave`, `/dashboard/holidays`, `/dashboard/clients`, `/dashboard/deliveries`, `/dashboard/shoots`, `/dashboard/messages`, `/dashboard/calls/[roomId]`, `/dashboard/meetings`, `/dashboard/notifications`, `/dashboard/profile`.
- **API Handlers (61):** Authentication (4), Users (3), Departments (1), Stats (1), Tasks & Stages (6), Transfers (3), Work Logs (3), Leave (5), Holidays (2), Clients & Deliveries (4), Equipment & Shoots (5), Messaging (5), Calls & Signaling (8), Meetings (5), Notifications (1), Reconciliation (1).

---

## 4. Phased Implementation Roadmap

```mermaid
flowchart LR
    P0["Phase 0: Baseline & Audit (DONE)"] --> P1["Phase 1: Mobile UI Polish & Ergonomics"]
    P1 --> P2["Phase 2: Database & Storage Infrastructure"]
    P2 --> P3["Phase 3: Employee Onboarding Module"]
    P3 --> P4["Phase 4: Data Migration & Go-Live"]
```

### Phase 0: Complete Repository Audit & Alignment (`COMPLETED`)
- Audit codebase, dependencies, route inventory, security posture, and mobile compliance.
- Publish complete alignment documents in `docs/implementation/`.
- Establish verified baseline metrics (ESLint, TSC, Vitest 50/50, Build 80 routes).

### Phase 1: Mobile Responsiveness Polish & Ergonomics (`NEXT PRIORITY`)
- **Objective:** Enhance mobile touch interactions, navigation speed, and ergonomics without altering desktop UI.
- **Tasks:**
  1. Add persistent Mobile Bottom Navigation Bar (`components/common/MobileBottomNav.tsx`) for primary routes.
  2. Implement minimum 44px × 44px touch targets across all mobile buttons, tabs, and filter chips.
  3. Refactor mobile dialogs to bottom-sheet style (`h-[92dvh] sm:h-auto`) to optimize form entry on small screens.
  4. Validate keyboard focus visibility and prevent virtual keyboard overlap.
  5. Run and verify Playwright mobile regression suite.

### Phase 2: PostgreSQL & Cloudflare R2 Infrastructure Setup (`PENDING`)
- **Objective:** Provision target infrastructure without disrupting existing MongoDB operations.
- **Tasks:**
  1. Author target `prisma/schema.prisma` covering all 21 existing models + 6 onboarding models.
  2. Setup Prisma Client and database connection pooling.
  3. Integrate Cloudflare R2 SDK (`@aws-sdk/client-s3`) and author presigned URL service (`lib/r2.ts`).
  4. Implement dual-read or parallel staging testing.

### Phase 3: Employee Recruitment & Onboarding Module (`PENDING`)
- **Objective:** Implement full candidate lifecycle and digital contract signing.
- **Tasks:**
  1. Super Admin candidate creation form (`/dashboard/candidates/new`).
  2. Public responsive onboarding portal (`/onboard/[token]`).
  3. Step-by-step wizard: Personal -> Bank/Tax -> Document Uploads -> Digital Signature.
  4. Candidate verification and 1-click conversion to active Employee user.

### Phase 4: Production Data Migration & Cutover (`PENDING`)
- **Objective:** Safely migrate all historical production data from MongoDB to PostgreSQL.
- **Tasks:**
  1. Execute ETL migration script with SHA-256 data validation and foreign key resolution.
  2. Run data reconciliation check to ensure 100% record parity.
  3. Swap Auth.js and service layer connections to PostgreSQL.
  4. Maintain MongoDB read-only fallback for 14-day rollback window.
  5. Complete decommissioning of MongoDB cluster.

---

## 5. Phase 1 Scope & Expected File Changes

| File Path | Nature of Change | Purpose |
| :--- | :--- | :--- |
| `components/common/MobileBottomNav.tsx` | New Component | Mobile thumb navigation bar for primary dashboard routes |
| `components/common/Navbar.tsx` | Enhancement | Optimize mobile top bar spacing and drawer trigger |
| `components/common/Sidebar.tsx` | Verification | Ensure desktop sidebar remains untouched |
| `app/dashboard/layout.tsx` | Enhancement | Integrate `MobileBottomNav` with conditional responsive padding (`pb-16 md:pb-0`) |
| `components/ui/dialog.tsx` | Enhancement | Mobile sheet transform (`h-[92dvh]`) on screens `<640px` |
| `components/tasks/TaskTable.tsx` | Enhancement | Enforce 44px touch targets on mobile card action buttons |
| `components/work-log/WorkLogTable.tsx` | Enhancement | Touch target sizing on mobile edit/delete buttons |
| `components/employees/EmployeeTable.tsx`| Enhancement | Touch target sizing on mobile WhatsApp & call action pills |
| `tests/e2e/mobile-ergonomics.spec.ts` | New Test File | Playwright test verifying touch target sizes and bottom bar visibility |

---

## 6. Phase 0 Completion & Sign-off Gates

To initiate Phase 1, the following gates have been successfully achieved:
- [x] All 80 Next.js routes compile cleanly in `next build`.
- [x] All 50 unit and integration tests pass in `vitest run`.
- [x] 0 ESLint errors and 0 TypeScript compilation errors.
- [x] Zero horizontal overflow verified across 144 mobile viewport checks.
- [x] Approved architecture documents published under `docs/implementation/`.
- [x] MongoDB identified as legacy source; PostgreSQL confirmed as sole destination.

**Status: Phase 0 is officially COMPLETE.** We await user authorization to commence Phase 1 Mobile Responsiveness Polish.
