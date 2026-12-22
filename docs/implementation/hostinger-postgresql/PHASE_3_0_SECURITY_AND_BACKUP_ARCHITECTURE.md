# AVANFlix Work Tracker — Phase 3.0
# Security & Backup Architecture (Self-Hosted Hostinger PostgreSQL + R2)

**Document ID:** `AVANFLIX-P3-0-SECURITY-BACKUP`  
**Audit Date:** December 7, 2026

---

## 1. PostgreSQL Access Control & Least-Privilege Roles

Never configure `DATABASE_URL` with the PostgreSQL `postgres` superuser in production runtime. Use **three distinct roles**:

| Role | Purpose | Privileges | Network Scope |
|:---|:---|:---|:---|
| **`postgres` (Superuser)** | OS emergency administration & initial DB/role provisioning only | Full cluster superuser | Local Unix peer socket (`sudo -u postgres psql`) only; password login disabled remotely |
| **`avanflix_migrator`** | Schema migrations (`npx prisma migrate deploy` via `DIRECT_URL`) and DDL updates | Owner of `avanflix_work_tracker` database & `public` schema (`CREATE`, `ALTER`, `DROP` DDL) | `127.0.0.1/32` (`scram-sha-256`) |
| **`avanflix_app`** | Next.js application runtime (`DATABASE_URL`) | `CONNECT`, `USAGE` on schema `public`, `SELECT, INSERT, UPDATE, DELETE` on application tables, `USAGE, SELECT` on sequences. **ZERO `CREATE`/`DROP`/`ALTER`/superuser privileges.** | `127.0.0.1/32` (or private VLAN `/32` + SSL) |
| **`avanflix_readonly` (Optional)** | Support inspection / pgAdmin read-only auditing | `SELECT` only on non-secret columns or operational views | Local SSH tunnel / VPN only |

---

## 2. Network, Firewall, SSL/TLS & pgAdmin Hardening

### 2.1 Firewall (`ufw` + Hostinger Cloud Firewall)
- **Publicly Open Ports:** `22` (SSH — key-only auth, `PasswordAuthentication no`, optional custom port + Fail2ban), `80` (HTTP -> 301 HTTPS redirect), `443` (HTTPS via Nginx).
- **Strictly Closed Ports (Blocked Publicly):** `5432` (PostgreSQL), `5050` (pgAdmin), `3000` (Next.js internal Node port).

### 2.2 PostgreSQL `postgresql.conf` & `pg_hba.conf`
- **Co-located Same-VPS (Preferred):**
  - `listen_addresses = 'localhost'`
  - `password_encryption = scram-sha-256`
  - `timezone = 'UTC'` (mandatory so Prisma `TIMESTAMP(3)` / `TIMESTAMPTZ` behavior stays deterministic!)
  - `pg_hba.conf`: reject `trust` auth on TCP; require `scram-sha-256` for `127.0.0.1/32` and `::1/128`.
- **If Split-VPS / Remote Connection Required:**
  - `ssl = on`, valid TLS certificate + key (`0600` owned by `postgres`).
  - `hostssl all avanflix_app <APP_VPC_OR_STATIC_IP>/32 scram-sha-256`.
  - Application `DATABASE_URL` must enforce `?sslmode=verify-full` (or `?sslmode=require`) and pass `ssl` CA verification in `lib/prisma.ts`.

### 2.3 Securing pgAdmin
- Bind pgAdmin exclusively to `127.0.0.1:5050` (`PGADMIN_LISTEN_ADDRESS=127.0.0.1`).
- Connect exclusively via **SSH Local Port Forwarding**:
  `ssh -N -L 5050:127.0.0.1:5050 deploy@<vps-ip>` -> browse `http://127.0.0.1:5050`.
- Enforce strong pgAdmin master account passwords + 2FA/TOTP if supported, and use `avanflix_readonly` for day-to-day browsing to avoid accidental manual edits.

---

## 3. Application Secrets, Auth & Code Security Findings

1. **Zero `NEXT_PUBLIC_*` Credential Leakage Verified:**
   - Only `NEXT_PUBLIC_TURN_URL`, `NEXT_PUBLIC_TURN_USERNAME`, `NEXT_PUBLIC_TURN_CREDENTIAL` exist as `NEXT_PUBLIC_*` (browser WebRTC ICE servers in `hooks/useWebRTCCall.ts`). Zero database, R2, SMTP, WhatsApp, `CRON_SECRET`, or `AUTH_SECRET` values are exposed to client bundles.
2. **Code Finding to Remediate (`scripts/seed-super-admin.ts:23-24,55-56`):**
   - Currently prints `MONGODB_URI` and plaintext `SUPER_ADMIN_PASSWORD` to stdout! When rewriting `seed-super-admin.ts` for Prisma, remove all secret logging.
3. **`CRON_SECRET` Enforcement:**
   - Currently missing from `.env.local`; must be generated with high entropy (`openssl rand -hex 32`) on Hostinger so `/api/system/reconcile` cannot be abused without authentication.
4. **`TRUST_PROXY` & Rate Limiting:**
   - Set `TRUST_PROXY="true"` on Hostinger behind Nginx so `lib/rateLimit.ts` reads `X-Real-IP` / `X-Forwarded-For` rather than collapsing all users into `127.0.0.1`! Configure Nginx to strip/overwrite incoming spoofed `X-Forwarded-For` headers (`proxy_set_header X-Forwarded-For $remote_addr;` or `real_ip` behind Cloudflare).
5. **Cloudflare R2 Private Bucket Security:**
   - Keep Public Access / `r2.dev` subdomain **DISABLED**.
   - Use scoped R2 API Token restricted strictly to the target bucket (`Object Read & Write` only — no Account Admin permissions).
   - Maintain RBAC lookup checks before issuing GET download URLs ([app/api/work-logs/attachments/route.ts](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/app/api/work-logs/attachments/route.ts#L186-L198)) and short 900s presigned TTLs.

---

## 4. Secret Rotation Strategy

| Secret | Rotation Cadence | Impact & Procedure |
|:---|:---|:---|
| `DATABASE_URL` / `DIRECT_URL` passwords | Every 90–180 days (or staff offboarding) | Dual-credential rotation or momentary reload (`ALTER USER avanflix_app WITH PASSWORD ...;`), update `.env`, `pm2 reload`. |
| `AUTH_SECRET` | Every 180 days (and **once at Postgres cutover**) | Invalidates existing JWT cookies cleanly; users re-authenticate seamlessly. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | Every 180 days | Create new scoped R2 API token, update Hostinger `.env`, reload app, revoke old token. Presigned URLs already issued expire naturally within 15m. |
| `CRON_SECRET` | Every 180 days | Update Hostinger `.env` + cron caller script simultaneously. |
| `SMTP_PASSWORD` / `WHATSAPP_ACCESS_TOKEN` | Per provider policy / 180 days | Update `.env` and reload app. |

---

## 5. Automated Backup, WAL Archiving & Restore Testing Strategy

Co-located self-hosted databases **MUST NEVER** store backups solely on the same VPS disk (disk failure or VPS compromise would wipe both primary DB and backups).

### 5.1 Three-Tier Backup Strategy (`3-2-1` Rule)
1. **Daily Logical Dump (`pg_dump` custom format `-Fc`):**
   - Scheduled daily at `02:30 IST` (`21:00 UTC`) via Hostinger cron after `00:05 IST` reconciliation settles:
     `pg_dump -Fc -h 127.0.0.1 -U avanflix_migrator avanflix_work_tracker | age/gpg --encrypt ... > avanflix_YYYYMMDD.dump.gpg`
   - Retain **7 daily**, **4 weekly**, **6 monthly** encrypted dumps.
2. **Off-Site Replication to Cloudflare R2 (Separate Backup Bucket):**
   - Upload encrypted dumps immediately via `aws s3 cp` / `rclone` to a dedicated private R2 bucket (e.g., `avanflix-db-backups`, using **Object Lock / Versioning / Lifecycle expiry** and an append-only upload token if possible).
3. **Continuous WAL Archiving (Point-in-Time Recovery — PITR):**
   - Enable `wal_level = replica`, `archive_mode = on` (using `pgBackRest` or WAL-G shipping compressed encrypted WAL segments every 5 minutes to the backup R2 bucket) for RPO $\le$ 5 minutes.
4. **Cloudflare R2 Attachment Durability:**
   - Enable **R2 Bucket Versioning** and soft-delete retention lifecycle rules on the application media bucket (`work-logs/attachments`, etc.) so accidental deletes remain recoverable.

### 5.2 Audit Log Preservation & Restore Verification
- **Audit Log Immutability:** Restrict `avanflix_app` role or application service layer from ever issuing `DELETE` / `UPDATE` on `attendance_audit_logs`, `task_updates`, and `login_activities`.
- **Mandatory Restore Drill (Monthly / Quarterly):**
  - Spin up a disposable PostgreSQL instance (or staging database `avanflix_restore_test`), decrypt the latest R2 backup, run `pg_restore`, and execute automated verification queries (`COUNT(*)` on `users`, `tasks`, `work_logs`, `attendances`, `attendance_audit_logs`, `messages`). Never trust an untested backup.
