# AVANFlix Work Tracker — Phase 3.0
# Hostinger Infrastructure Requirements & Cloudflare R2 Readiness

**Document ID:** `AVANFLIX-P3-0-HOSTINGER-INFRA`  
**Audit Date:** December 7, 2026  
**Target Stack:** Hostinger VPS + Ubuntu LTS / Debian + Self-Hosted PostgreSQL 16/17 + pgAdmin (Secured) + Next.js (`next start`) + Cloudflare R2

---

## 1. Deployment Topology Recommendation

```mermaid
flowchart LR
    Users["Employees & Admins (Browser / Mobile)"] -->|HTTPS 443| Cloudflare["Cloudflare DNS / Proxy (Optional WAF)"]
    Cloudflare -->|HTTPS 443| Nginx["Nginx Reverse Proxy on Hostinger VPS"]
    Nginx -->|"http://127.0.0.1:3000 (SSE buffering OFF)"| NextApp["Next.js 16 Production Server (PM2 / systemd, Single Instance Initially)"]
    NextApp -->|"localhost 127.0.0.1:5432 (PrismaPg)"| PG["Self-Hosted PostgreSQL 16/17"]
    Cron["Linux cron / systemd timer"] -->|"POST 127.0.0.1:3000/api/system/reconcile"| NextApp
    Admin["Admin SSH Client"] -->|"SSH Tunnel (ssh -L 5050:127.0.0.1:5050)"| PgAdmin["pgAdmin 4 (Bound to 127.0.0.1 ONLY)"]
    PgAdmin -->|"127.0.0.1:5432"| PG
    Users <-->|"Presigned PUT/GET (Direct)"| R2["Cloudflare R2 Private Bucket"]
    PGDump["Daily pg_dump + WAL Archive"] --> R2Backup["Encrypted Off-Site Backup Bucket"]
```

---

## 2. Hostinger VPS Operating System & Software Requirements

| Component | Recommended Specification | Rationale & Repository Alignment |
|:---|:---|:---|
| **Operating System** | **Ubuntu 24.04 LTS** (or Ubuntu 22.04 LTS / Debian 12 Bookworm) | Long-term security patches, native PGDG PostgreSQL repository support, mature `systemd` and `ufw` firewall tooling. |
| **Node.js Runtime** | **Node.js 22.x LTS** (minimum `>=20.18 LTS`) | Note: Dev workspace runs `v26.5.0`; production should pin an active LTS (`22.x` via NodeSource or `nvm`) compatible with Next.js `16.2.10`, Prisma `7.10.1`, and `pg@8.23.1`. |
| **PostgreSQL Version** | **PostgreSQL 16 or 17** (17 preferred for performance/VACUUM) | Fully compatible with Prisma ORM `7.10.1` and `@prisma/adapter-pg`. Note: `prisma/schema.prisma` uses standard types (`UUID`, `ENUM`, `TEXT[]`, `JSONB`, `TIMESTAMP`) without proprietary extensions. |
| **Process Manager** | **PM2** (with `pm2-logrotate` & startup script) OR **systemd unit** | **CRITICAL:** Because `services/callEvents.ts` uses an in-process Node `EventEmitter` for SSE (`/api/calls/events`), run **1 Node.js worker process (`instances: 1`, `exec_mode: 'fork'`)** until SSE / rate-limiting are moved to Redis or PostgreSQL `LISTEN/NOTIFY`. |
| **Reverse Proxy** | **Nginx** with Let's Encrypt TLS (`certbot`) | Terminates TLS on 443, forwards `X-Forwarded-For` / `X-Real-IP` (`TRUST_PROXY="true"` in `lib/rateLimit.ts`), sets `proxy_buffering off;` and long `proxy_read_timeout` for SSE (`/api/calls/events`). |
| **Database Admin** | **pgAdmin 4** (Docker or Python wheel) bound strictly to `127.0.0.1` | Never expose pgAdmin directly to public `0.0.0.0:5050` or HTTP without SSH tunneling or VPN/Zero-Trust protection. |

---

## 3. Compute, Memory & Storage Sizing

### 3.1 Minimum vs. Recommended Hostinger VPS Tier
*Assumes Next.js + PostgreSQL + Nginx + pgAdmin co-located on a single Hostinger KVM VPS (typical studio size ~10–150 active staff, moderate WebRTC signaling polling and chat traffic).*

| Resource | Minimum Viable (Dev/Small Team <30 users) | Recommended Production (Single VPS) | Sizing Justification |
|:---|:---|:---|:---|
| **vCPU** | 2 vCPU | **4 vCPU** | `next build` (Turbopack runs parallel workers; local build used 11 workers), bcrypt hashing (`bcryptjs`), concurrent SSE + API + Postgres queries. |
| **RAM** | 4 GB RAM | **8 GB RAM** | Next.js production server (~400–800 MB), PostgreSQL `shared_buffers` (2 GB) + `work_mem`/OS page cache (2–3 GB), `next build` spikes (1.5–2 GB; avoid OOM during zero-downtime builds or build in CI), Nginx + pgAdmin (~400 MB). |
| **Storage** | 40 GB NVMe SSD | **80–160 GB NVMe SSD** | OS + Node modules (~5 GB), PostgreSQL database + WAL + indexes (~2–10 GB over 1–3 yrs since binary attachments live in Cloudflare R2!), local compressed `pg_dump` staging (5–15 GB), logs. |
| **Swap** | 2 GB swapfile | **2–4 GB swapfile** | Safety cushion against transient memory spikes (`next build` / `pg_dump`). |

### 3.2 Disk Growth Estimation (PostgreSQL Only — Files Offloaded to R2)
- Text/relational rows (`tasks`, `work_logs`, `messages`, `login_activities`, `notifications`, `attendance_audit_logs`, `task_updates`) average **~0.5–2 KB/row** including B-tree/GIN indexes.
- At ~50–100 active employees: ~5,000–15,000 new rows/week (`call_signals` excluded if pruned hourly) $\approx$ **10–30 MB/month** (~0.4 GB/year) plus `pg_wal` + `pg_stat` overhead. Even with 10x growth, database storage remains comfortably under **5–10 GB/year** because large media/documents go directly to **Cloudflare R2**.

---

## 4. PostgreSQL Configuration, Pooling & Network Architecture

### 4.1 Connection Pooling & Limits
- **Current App Pool ([lib/prisma.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/prisma.ts#L31)):**
  - Configured with `max: process.env.PG_POOL_MAX ? parseInt(..., 10) : 10`, `connectionTimeoutMillis: 10_000`, `idleTimeoutMillis: 30_000`.
  - **Bug to Fix Later:** `globalThis._prismaPgPool` is only saved when `NODE_ENV !== "production"` (line 36). Even though `_prismaClient` is cached globally, saving `_prismaPgPool` unconditionally prevents accidental pool duplication on module reloads.
- **Hostinger Advantage over Serverless:**
  - A long-lived Next.js Node server on Hostinger holds **one persistent connection pool** (`max: 10–20` connections), eliminating serverless connection storms!
  - Set PostgreSQL `max_connections = 100` (leaves generous headroom for runtime `max=20`, pgAdmin ~5–10, `pg_dump`/migration CLI, and superuser reserved slots).
  - **PgBouncer:** *Not required* on a single-VPS deployment with 1–2 PM2 instances. Only introduce PgBouncer if horizontally scaling multiple Next.js containers or adding serverless edge functions.

### 4.2 Private Network vs. Public Port Exposure
- **Same-VPS Deployment (Preferred):**
  - Bind PostgreSQL strictly to `listen_addresses = 'localhost'` (`127.0.0.1`).
  - Block TCP `5432` completely in Hostinger Cloud Firewall and `ufw`.
  - Application connects via `127.0.0.1:5432` (low sub-millisecond latency, zero public attack surface).
- **Split-VPS Deployment (Only if Next.js runs elsewhere, e.g. Vercel or second VPS):**
  - Prefer Hostinger private VLAN/VPC IP over public IP.
  - Enforce SSL/TLS (`ssl = on`, `sslmode=verify-full` or `require`) in PostgreSQL and `pg.Pool`, plus strict `/32` IP allowlisting in both Hostinger Firewall and `pg_hba.conf` (`hostssl ... scram-sha-256`).
- **pgAdmin Exposure Rule:**
  - Bind pgAdmin to `127.0.0.1:5050` (not `0.0.0.0`). Access remotely via SSH port-forwarding (`ssh -L 5050:127.0.0.1:5050 user@vps-ip`) or WireGuard/Tailscale VPN.

### 4.3 Production Process & Scheduled Jobs
- **Scheduled Maintenance (`cron`):** Hostinger VPS replaces external/Vercel/Supabase `pg_cron` cleanly using root/app `crontab`:
  - **Daily IST End-of-Day Reconciliation:** Trigger `POST http://127.0.0.1:3000/api/system/reconcile` with `Authorization: Bearer ${CRON_SECRET}` at **00:05 IST** (`18:35 UTC` prior day) and optionally hourly safety retry (`05 * * * *`). Because `reconcileAll()` is idempotent and lock-protected, retries are safe.
  - **Expired OTP & CallSignal Pruning:** Run every 15 minutes (`*/15 * * * *`) either via a dedicated lightweight API/script or `psql` cleanup query (`DELETE FROM password_reset_otps WHERE "expiresAt" < NOW(); DELETE FROM call_signals WHERE "createdAt" < NOW() - INTERVAL '1 hour';`).

---

## 5. Cloudflare R2 Readiness Audit

An inspection of [lib/storage.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/lib/storage.ts), [app/api/work-logs/attachments/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/work-logs/attachments/route.ts), and all upload call sites confirms:

1. **Zero Supabase Dependency:** Both `lib/storage.ts` (AWS SDK v3 `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`) and `app/api/work-logs/attachments/route.ts` (built-in `node:crypto` AWS SigV4) communicate exclusively with `https://<account>.r2.cloudflarestorage.com` using `R2_*` credentials.
2. **Object Key & Prefix Hygiene:**
   - `lib/storage.ts` enforces allow-listed prefixes (`employees/profiles`, `employees/documents`, `tasks/attachments`, `work-logs/attachments`, `clients/assets`, `meetings/attachments`, `temporary`), UUID prefixes, path-traversal checks (`..`, `\`, leading `/`), and 900s (15 min) presigned URL expiration.
3. **Current Usage & Remaining Link Fields:**
   - Currently **only `WorkLogCorrectionRequest` attachments** perform direct client-to-R2 presigned uploads (`CorrectionRequestModal.tsx` -> `POST /api/work-logs/attachments` -> direct PUT -> saved `attachment.{key, url, filename, contentType, size}`).
   - `Client` (`deckLink`, `deliverablesLink`, `contentLink`, `mouLink`) and `Task` (`stageLink`, `stageLinks`) currently store URL strings, not R2 keys. Future file uploads for those modules can immediately reuse `lib/storage.ts`.
   - **Zero local filesystem binary writes or database `Buffer`/GridFS binary storage** exist anywhere in the repository!

> [!IMPORTANT]
> **R2 Standardization Note:** `.env.local` currently uses `R2_ENDPOINT_URL`, whereas `.env.example` uses `R2_ENDPOINT`. Both `lib/storage.ts` and `attachments/route.ts` support either fallback (`R2_ENDPOINT || R2_ENDPOINT_URL || R2_ACCOUNT_ID`), but Hostinger `.env` should standardize on `R2_ENDPOINT`. Also verify Cloudflare R2 bucket CORS policy allows `PUT` from the final Hostinger domain (`https://worktracker.yourdomain.com`)!

---

## 6. Exact Hostinger Information Required from Project Owner

Before provisioning or applying PostgreSQL schemas in Phase 3.1, the project owner must provide:

1. **Hostinger VPS Plan** (e.g., KVM 1 / KVM 2 / KVM 4 / KVM 8).
2. **CPU Cores** (vCPU count allocated).
3. **RAM** (total GB available).
4. **SSD / NVMe Disk Capacity & Available Free Space**.
5. **Operating System & Version** (e.g., Ubuntu 24.04 LTS, Debian 12, AlmaLinux, etc.).
6. **Current Installed PostgreSQL Version** (if already installed on the VPS, or confirm fresh install permission).
7. **Application Hosting Location:** Will Next.js also run on the **same Hostinger VPS** (recommended), a **separate Hostinger VPS**, or **external cloud hosting (e.g., Vercel)** connecting remotely to Hostinger PostgreSQL?
8. **Domain / SSL Details & Reverse Proxy Setup:** Domain name for `AUTH_URL` and R2 CORS allowlist, and whether Cloudflare DNS proxy sits in front of Hostinger.
9. **Backup Destination Preference:** Dedicated private Cloudflare R2 backup bucket vs. Hostinger VPS snapshots / remote storage.
