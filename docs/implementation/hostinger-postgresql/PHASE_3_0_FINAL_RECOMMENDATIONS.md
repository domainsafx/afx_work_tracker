# AVANFlix Work Tracker — Phase 3.0
# Final Recommendations & Phased Execution Roadmap

**Document ID:** `AVANFLIX-P3-0-FINAL-RECOMMENDATIONS`  
**Audit Date:** December 7, 2026  
**Status:** **AUDIT COMPLETE — AWAITING PROJECT OWNER HOSTINGER SPECS & GO-AHEAD**

---

## 1. Strategic Architecture Summary

Moving from Supabase PostgreSQL to **Self-Hosted PostgreSQL on Hostinger VPS** with **Prisma 7.10.1 (`@prisma/adapter-pg`)**, **pgAdmin**, and **Cloudflare R2** is a strong architectural fit for AVANFlix Work Tracker:

- **Better Connection Economics:** A persistent Node.js server (`next start` on PM2/systemd) talking to `127.0.0.1:5432` eliminates serverless cold-start connection storms, avoids Supabase PgBouncer `DIRECT_URL` split complexity, and keeps `CallEvents` SSE working in-process without serverless timeout limits.
- **Zero Vendor Lock-in:** The existing `migration.sql` uses 100% standard PostgreSQL types and constraints (`UUID`, `ENUM`, `TEXT[]`, `JSONB`), and `lib/storage.ts` / `app/api/work-logs/attachments/route.ts` talk directly to Cloudflare R2 via S3 APIs with zero Supabase dependency.
- **Crucial Prerequisites Identified:** The existing Phase 2.4 schema (`prisma/schema.prisma`) **cannot** be applied directly—it must first be updated for the newly shipped Worklog, Automatic Leave, and Correction Request module (`Attendance`, `AttendanceAuditLog`, `WorkLogCorrectionRequest`, `WorkLog` updates, `User.endDate`, `Notification.dedupeKey` & enum types), plus fix `TaskTimelineEntry.authorId` nullability and missing partial unique indexes.

---

## 2. Recommended Implementation Phases

### Phase 3.1: Hostinger VPS & PostgreSQL Provisioning (Blocked on Owner Specs)
1. Provision Ubuntu 24.04 LTS + Node.js 22 LTS + PostgreSQL 16/17 (`timezone = 'UTC'`, `scram-sha-256`, `listen_addresses = 'localhost'`).
2. Create isolated database (`avanflix_work_tracker`) and least-privilege roles (`avanflix_migrator`, `avanflix_app`).
3. Configure Nginx reverse proxy (HTTPS TLS, SSE `proxy_buffering off`, strict `X-Forwarded-For`), `ufw` firewall (block `5432` and `5050`), and SSH-tunneled pgAdmin.
4. Set up automated daily encrypted `pg_dump` + WAL archiving to a separate Cloudflare R2 backup bucket.

### Phase 3.2: Prisma 7 Schema, SQL & Infrastructure Alignment
1. Update `prisma/schema.prisma`:
   - Add `Attendance`, `AttendanceAuditLog`, `WorkLogCorrectionRequest`, `WorkLogActivity`, `WorkLogCorrectionActivity`, `WorkLogCorrectionTask`, and new enums (`AttendanceStatus`, `AttendanceSource`, `AttendanceAuditAction`, `CorrectionRequestStatus`, `WorkLogSource`).
   - Add `User.endDate`, `WorkLog.{dateKey, source, correctionRequestId, lastUpdatedAt}`, `Notification.dedupeKey`, and the 4 new `NotificationType` values.
   - Make `TaskTimelineEntry.authorId` nullable (`onDelete: SetNull`) to support `"System"` overdue-task entries.
   - Convert `LoginActivity.userId` to nullable (`onDelete: SetNull`) for audit retention.
   - Standardize `@db.Timestamptz(3)` where appropriate and document UTC storage + IST `dateKey` rules.
2. Generate clean baseline migration SQL and manually verify custom PostgreSQL DDL statements:
   - Partial unique index on `conversations("isGlobal") WHERE "isGlobal" = true`.
   - Partial unique index on `work_log_correction_requests("employeeId", "dateKey") WHERE "status" = 'PENDING'`.
   - Partial unique index on `calls("meetingId") WHERE "status" <> 'ENDED' AND "meetingId" IS NOT NULL`.
   - `CHECK` constraints (`totalQuantity >= 1`, `completionPercent BETWEEN 0 AND 100`).
3. Clean up `prisma.config.ts` and `lib/prisma.ts` (remove Supabase error messages, cache `_prismaPgPool` unconditionally, add optional `PG_SSL` support, standardize `R2_ENDPOINT`).

### Phase 3.3: Data Access Layer (DAL), Auth & Cron Refactoring
1. Rewrite all **20 services**, **11 direct Mongoose API routes**, `lib/auth.ts`, `lib/distributedLock.ts`, and `scripts/seed-super-admin.ts` to use Prisma 7 (`prisma.*` + `prisma.$transaction`).
2. Preserve `_id` JSON DTO backward compatibility (`_id: row.id`) or update client hooks cleanly in lockstep so zero frontend regressions occur.
3. Implement SQL replacements for Mongo aggregations (`DISTINCT ON` for recent worklogs & login summary, `groupBy` for equipment checkout & correction stats, `NOT EXISTS` for unread counts) and `FOR UPDATE` locking on shoot checkouts.
4. Add OTP / `CallSignal` expiry pruning to `/api/system/reconcile` or scheduled Hostinger `cron`.
5. Pass full `npm run lint`, `npx tsc --noEmit`, `npm test` (adapting unit/integration suites from Mongoose mocks/Mongo to Prisma test DB), `npm run build`, and Playwright E2E suite.

### Phase 3.4: Dry-Run ETL & Verification
1. Build idempotent deterministic UUID v5 ETL script (`scripts/migrate-mongo-to-postgres.ts`) covering all 25 collections $\rightarrow$ 37+ tables.
2. Execute full dry-run migration from MongoDB snapshot into Hostinger PostgreSQL staging DB.
3. Run automated parity checker (row counts, child array totals, FK integrity, checksum sampling).

### Phase 3.5: Maintenance-Window Cutover & Post-Cutover Monitoring
1. Perform IST off-hours `503` write-freeze, final incremental delta ETL, full parity check, rotate `AUTH_SECRET`, and switch runtime to Hostinger PostgreSQL.
2. Configure Linux `crontab` for daily `00:05 IST` `/api/system/reconcile` (`CRON_SECRET`) and `02:30 IST` encrypted backups.
3. Verify monthly restore drill and keep MongoDB Atlas frozen read-only for 14–30 days before decommissioning.

---

## 3. Exact Information Required from Project Owner Before Starting Phase 3.1

Please confirm the following Hostinger server and architectural details:

1. **VPS Plan** (e.g., KVM 1 / KVM 2 / KVM 4 / KVM 8).
2. **CPU Cores** (`vCPU` count).
3. **Total RAM** (in GB).
4. **SSD / NVMe Total Capacity & Current Available Free Disk Space**.
5. **Operating System & Version** (e.g., Ubuntu 24.04 LTS, Debian 12).
6. **PostgreSQL Status:** Is PostgreSQL already installed on Hostinger (if so, exact version `psql --version`), or should Phase 3.1 install PostgreSQL 17 fresh?
7. **Application Hosting Location:** Will the Next.js application also run on this **same Hostinger VPS** (recommended), on a separate Hostinger VPS, or on Vercel?
8. **Production Domain & Cloudflare Setup:** Target production HTTPS domain (for `AUTH_URL`, Let's Encrypt, and R2 CORS policy) and whether Cloudflare DNS proxy is enabled.
9. **Backup Preference:** Confirm creating a separate private Cloudflare R2 bucket for automated encrypted PostgreSQL dumps and WAL archives.
10. **Deployment Authorization:** Confirm approval to proceed with Phase 3.1 / 3.2 implementation after reviewing these Phase 3.0 reports.
