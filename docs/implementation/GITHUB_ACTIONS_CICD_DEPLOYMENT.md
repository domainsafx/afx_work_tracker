# AVANFlix Work Tracker — GitHub Actions CI/CD & Hostinger Deployment Guide

**Document ID:** `AVANFLIX-CICD-HOSTINGER`  
**Repository:** `https://github.com/domainsafx/afx_work_tracker` (`main`)  
**Production URL:** `https://work-tracker.avanflix.com`  
**VPS Target:** Hostinger Ubuntu VPS (`127.0.0.1:4000`, PM2 `avanflix-work-tracker`, PostgreSQL 15 `avanflix_work_tracker`)

---

## 1. Deployment Architecture Overview

```text
Push to `main` (or manual workflow_dispatch on `refs/heads/main`)
   │
   ▼
GitHub Actions (`verify` job — Ubuntu, Node 22 LTS)
   ├─ npm ci
   ├─ npx prisma validate && npx prisma generate
   ├─ npm run lint && npx tsc --noEmit
   ├─ npm test && npm run build
   └─ Fails fast here if anything breaks (production untouched)
   │
   ▼ (only if `verify` passes AND github.ref == 'refs/heads/main')
GitHub Actions (`deploy` job — concurrency-locked)
   ├─ Transfers clean source via rsync/SSH (pinned VPS_HOST_KEY, excludes .git, node_modules, .next, .env*, keys)
   └─ Unique staging target: /opt/avanflix-work-tracker/staging/<sha>-<run_id>-<run_attempt>
   │   (NEVER rsyncs --delete over `/opt/avanflix-work-tracker/releases/<sha>`)
   ▼
Hostinger VPS (`deploy/production-deploy.sh <commit-sha> <staging-dir>`)
   ├─ Validates commit SHA & canonical direct-child staging path, THEN arms `CLEANUP_STAGING_DIR` EXIT trap, verifies required files & mandatory `flock` lock
   ├─ Verifies /etc/avanflix/work-tracker.env is a regular non-symlink file owned by `root:avanflix_deploy` with mode `0640` (read-only; never modifies permissions)
   ├─ Parses env strictly in Node (rejects unterminated quotes, malformed names, duplicate keys, & malformed URLs/secrets) & validates DB roles/names BEFORE npm/Prisma/promotion:
   │     ├─ DATABASE_URL -> username `avanflix_app`, database `avanflix_work_tracker`
   │     └─ DIRECT_URL   -> username `avanflix_migrator`, database `avanflix_work_tracker`
   ├─ Promotes staging atomically (`mv -T`) -> `/opt/avanflix-work-tracker/releases/<commit-sha>`
   │     └─ Detects existing dirs AND dangling symlinks (`-e || -L`); NEVER overwrites existing entry (reuses only verified complete dir, or fails on symlink/incomplete dir)
   ├─ For new release: `npm ci` (zero exported production secrets) -> scoped subshell (`npx prisma generate` -> `npm run build` + `.next/BUILD_ID` check)
   ├─ Runs scoped `npx prisma migrate deploy` (fail-closed BEFORE changing `current` or PM2)
   ├─ Validates real rollback target (`current` resolved dir or legacy `/opt/avanflix-work-tracker/release`) BEFORE changing `current` or PM2
   ├─ Atomically swaps `/opt/avanflix-work-tracker/current` -> `releases/<commit-sha>`
   ├─ Controlled restart of ONLY PM2 process `avanflix-work-tracker` (port 4000, `fork` mode, brief ~1–3s restart window — NOT zero-downtime)
   ├─ Verifies local HTTP 200 on `127.0.0.1:4000/login` & `/api/auth/providers`
   │     └─ On failure: restores previous symlink, restarts PM2 with `"$PREV_TARGET"` (preserving legacy `release/` fallback), and exits non-zero
   └─ Runs `pm2 save` & prunes older releases (retains at least last 5 successful releases; preserves `/opt/avanflix-work-tracker/release`)
```

### Strict Production & Co-Tenancy Protections
- **Immutable Release Directories & Hardened Staging Cleanup:** Every GitHub Actions run rsyncs only into a run-unique staging folder (`/opt/avanflix-work-tracker/staging/<sha>-<run_id>-<run_attempt>`). An `EXIT` cleanup trap deletes **only** `CLEANUP_STAGING_DIR`, which starts empty and is populated strictly after confirming the path is a real non-symlink direct child matching `<sha>-<run_id>-<run_attempt>` inside canonical `/opt/avanflix-work-tracker/staging` and is not `/opt/avanflix-work-tracker/release`, `/opt/avanflix-work-tracker/releases`, or `/opt/avanflix-work-tracker/current`. Invalid paths delete nothing.
- **Safe Retry Behavior & Dangling Symlink / Failed-Build Recovery:** Re-running a failed deploy job or re-dispatching the same commit SHA never corrupts a live release directory. Checking `[[ -e "$RELEASE_DIR" || -L "$RELEASE_DIR" ]]` catches both existing directories and dangling symlinks: symlinks are rejected explicitly, complete verified directories (required source files, `.next/BUILD_ID`, `node_modules/.bin/next`, `generated/prisma`) are safely reused, and incomplete directories clean up staging and fail with an explicit error without overwriting. If `npm ci`, `prisma generate`, or `npm run build` fails **after** staging was promoted to `/opt/avanflix-work-tracker/releases/<sha>`, `/opt/avanflix-work-tracker/current` and `avanflix-work-tracker` stay untouched on the previous release; recover by verifying `readlink -f /opt/avanflix-work-tracker/current` does not point to `<sha>`, deleting only the incomplete `/opt/avanflix-work-tracker/releases/<sha>` directory (`rm -rf`), and re-running the workflow (or pushing a fix commit).
- **Mandatory Lock & Rollback-Target Gate:** `flock` is required (`/opt/avanflix-work-tracker/.deploy.lock` fails cleanly if `flock` is missing or another deploy is active), and `KEEP_RELEASES` is validated as an integer `>= 5` before modifying anything or pruning. Before altering `/opt/avanflix-work-tracker/current` or PM2, the script verifies a real rollback target (`current` resolving to a valid release—or valid legacy `/opt/avanflix-work-tracker/release`—containing `package.json`, `.next/BUILD_ID`, `ecosystem.config.cjs`, and executable `node_modules/.bin/next`); if neither exists, deployment stops before modifying live state.
- **Community OTT Isolation:** The workflow and deploy script never run `docker` commands, never touch Community OTT containers/volumes/Nginx sites, never alter PostgreSQL cluster settings, and target **only** `avanflix_work_tracker` and PM2 app `avanflix-work-tracker`.
- **No Unintended DB Mutations:** Only `npx prisma migrate deploy` runs during deploys, strictly **after** `npm run build` succeeds. `prisma migrate reset`, `prisma db push`, and `scripts/seed-super-admin.ts` are **never** executed automatically.
- **Controlled Restart (Not Zero-Downtime):** Because `services/callEvents.ts` and `lib/rateLimit.ts` hold in-memory state, PM2 runs with `instances: 1` (`exec_mode: "fork"`). Activation performs a clean, controlled restart of **only** `avanflix-work-tracker` (~1–3 seconds downtime during process replacement) to ensure PM2 updates `pm_cwd` cleanly; automatic rollback restarts PM2 directly from `"$PREV_TARGET"`.
- **Production Secret Isolation & Read-Only Permission Verification:** `/etc/avanflix/work-tracker.env` stays outside Git and release directories. `deploy/production-deploy.sh` verifies it is a regular non-symlink readable file owned by `root:avanflix_deploy` with mode `0640` via `stat` **without** running `chown` or `chmod` automatically, parses values strictly in memory via a single Node.js parser (rejecting unterminated quotes, malformed variable names, duplicate keys, and malformed required secrets/URLs without shell `eval`/`source` or credential logging), and exports **zero** production secrets during `npm ci`. Validated environment variables are exported strictly inside ephemeral subshells (`run_with_prod_env`) for `npx prisma generate`, `npm run build`, and `npx prisma migrate deploy`, while PM2 reads `/etc/avanflix/work-tracker.env` via `AVANFLIX_ENV_FILE`. In [`ecosystem.config.cjs`](file:///d:/AVANFlix/Tracking_software/work_tracker_2_updated/work_tracker_2/ecosystem.config.cjs), external env vars are spread first, then `NODE_ENV="production"`, `PORT="4000"`, and `HOSTNAME="127.0.0.1"` are enforced.

---

## 2. GitHub Repository Secrets

Configure all **5** repository secrets under **GitHub Repository $\rightarrow$ Settings $\rightarrow$ Secrets and variables $\rightarrow$ Actions**:

| Secret Name | Required | Example / Format | Notes |
|:---|:---:|:---|:---|
| `VPS_HOST` | Yes | `203.0.113.10` or VPS hostname | Hostinger Ubuntu VPS IP or DNS |
| `VPS_PORT` | No *(defaults `22`)* | `22` | Set if SSH uses a custom port |
| `VPS_USER` | Yes | `avanflix_deploy` | Dedicated non-root deploy user on Ubuntu VPS |
| `VPS_SSH_KEY` | Yes | Private OpenSSH key (`-----BEGIN OPENSSH PRIVATE KEY-----`) | Dedicated keypair used only for GitHub Actions CI/CD |
| `VPS_HOST_KEY` | **Yes (Mandatory)** | Output of `ssh-keyscan -t ed25519 <VPS_HOST>` | Verified once out-of-band and pinned in `~/.ssh/known_hosts`; deployment enforces `StrictHostKeyChecking=yes` with zero unverified keyscan fallback |

> [!CAUTION]
> **Never** put database passwords (`DATABASE_URL`, `DIRECT_URL`), `AUTH_SECRET`, `R2_*`, `CRON_SECRET`, or `SUPER_ADMIN_PASSWORD` into GitHub Secrets—they stay exclusively in `/etc/avanflix/work-tracker.env` on the VPS.

---

## 3. Dedicated SSH Deployment User & Key Setup (Hostinger VPS)

Run these commands once on the Hostinger Ubuntu VPS as a sudo-enabled administrator:

### 3.1 Create Dedicated Deploy User & Directories
```bash
sudo adduser --disabled-password --gecos "AVANFlix CI/CD Deployer" avanflix_deploy

sudo mkdir -p /opt/avanflix-work-tracker/releases /opt/avanflix-work-tracker/staging
sudo chown -R avanflix_deploy:avanflix_deploy /opt/avanflix-work-tracker

sudo chown root:avanflix_deploy /etc/avanflix/work-tracker.env
sudo chmod 640 /etc/avanflix/work-tracker.env
```

*(If `avanflix-work-tracker` previously ran under `root` or another OS user, stop and delete **only** `avanflix-work-tracker` under that user right before first CI/CD cutover so `avanflix_deploy` owns the isolated PM2 daemon without disturbing other users' Community OTT processes.)*

### 3.2 Configure Dedicated SSH Keypair & Host Key Pinning
Generate a dedicated Ed25519 keypair from a trusted admin host:
```bash
ssh-keygen -t ed25519 -C "github-actions-avanflix-work-tracker" -f ./avanflix_deploy_ed25519 -N ""
```
1. Append `./avanflix_deploy_ed25519.pub` to `/home/avanflix_deploy/.ssh/authorized_keys` (`0700` `.ssh` dir, `0600` `authorized_keys`, owned by `avanflix_deploy:avanflix_deploy`).
2. Save `./avanflix_deploy_ed25519` into GitHub Secret `VPS_SSH_KEY`, then delete the temporary private key file locally.
3. Verify the VPS's SSH host fingerprint directly on the VPS (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) and match it against `ssh-keyscan -t ed25519 <VPS_HOST>`, then save that verified `known_hosts` line in GitHub Secret `VPS_HOST_KEY`.

### 3.3 Confirm Node.js 22 LTS & Tooling for `avanflix_deploy`
```bash
sudo -u avanflix_deploy bash -lc 'node -v && npm -v && pm2 -v && rsync --version | head -n1 && curl --version | head -n1'
```

---

## 4. First Deployment Procedure (Transition from `/opt/avanflix-work-tracker/release`)

1. Confirm `/etc/avanflix/work-tracker.env` (`0640 root:avanflix_deploy`) sets:
   - `DATABASE_URL` with user `avanflix_app` and database `avanflix_work_tracker`
   - `DIRECT_URL` with user `avanflix_migrator` and database `avanflix_work_tracker`
   - No `MONGODB_URI`, no Supabase URLs
   - Valid `AUTH_SECRET`/`NEXTAUTH_SECRET`, `AUTH_URL=https://work-tracker.avanflix.com`, `TRUST_PROXY=true`, `AUTH_TRUST_HOST=true`, `CRON_SECRET`, `R2_*`, `SMTP_*`
2. Leave the existing `/opt/avanflix-work-tracker/release` folder completely untouched on disk.
3. Push the approved commit to `main` (note: manual `workflow_dispatch` also only deploys when `github.ref == 'refs/heads/main'`).
4. Monitor GitHub Actions:
   - `verify`: `npm ci`, `prisma validate`, `prisma generate`, `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run build`.
   - `deploy`: `rsync` into unique staging `/opt/avanflix-work-tracker/staging/<sha>-<run>-<attempt>`, then remote `production-deploy.sh`.
5. Configure PM2 startup persistence once under `avanflix_deploy`:
   ```bash
   sudo -u avanflix_deploy bash -lc 'pm2 startup systemd -u avanflix_deploy --hp /home/avanflix_deploy'
   # Execute the printed `sudo env PATH=...` command, then:
   sudo -u avanflix_deploy bash -lc 'pm2 save'
   ```
6. Retain `/opt/avanflix-work-tracker/release` until `https://work-tracker.avanflix.com` has run cleanly across a stabilization window before retiring it manually.

---

## 5. Database Migration Behavior
- **`npx prisma migrate deploy` Only:** Runs after `npm run build` and `.next/BUILD_ID` succeed, using `DIRECT_URL` (`avanflix_migrator`).
- **Fail-Closed Before Activation:** Any migration error aborts deployment before modifying `/opt/avanflix-work-tracker/current` or restarting PM2.
- **No Auto-Seeding or Destructive Operations:** `prisma migrate reset`, `prisma db push`, and `scripts/seed-super-admin.ts` never run automatically in CI/CD.
- **Forward-Compatible Schema Discipline:** Because rollbacks never run automatic down-migrations, schema changes merged to `main` should remain backward-compatible with the prior release whenever rolling code back cleanly.

---

## 6. Verification & Rollback Process

### 6.1 Post-Deploy Verification Commands (VPS)
```bash
readlink -f /opt/avanflix-work-tracker/current
sudo -u avanflix_deploy pm2 status avanflix-work-tracker
sudo -u avanflix_deploy pm2 logs avanflix-work-tracker --lines 30 --nostream
curl -I http://127.0.0.1:4000/login
curl -fsS https://work-tracker.avanflix.com/api/auth/providers | head -c 200
```

### 6.2 Automatic Rollback
If `pm2 start` or local health checks (`127.0.0.1:4000/login` & `/api/auth/providers`) fail within ~40s, `production-deploy.sh` restores `/opt/avanflix-work-tracker/current` to the prior release (or removes `current` and restores `/opt/avanflix-work-tracker/release`), runs a controlled restart of **only** `avanflix-work-tracker`, verifies HTTP `200`, and fails the workflow cleanly without reverting PostgreSQL migrations.

### 6.3 Manual Rollback to Any Retained Release
```bash
ls -1dt /opt/avanflix-work-tracker/releases/*/
TARGET="/opt/avanflix-work-tracker/releases/<previous-commit-sha>"
ln -sfn "$TARGET" /opt/avanflix-work-tracker/current.tmp && mv -Tf /opt/avanflix-work-tracker/current.tmp /opt/avanflix-work-tracker/current
sudo -u avanflix_deploy bash -lc "pm2 delete avanflix-work-tracker; PM2_APP_CWD='$TARGET' AVANFLIX_ENV_FILE=/etc/avanflix/work-tracker.env pm2 start '$TARGET/ecosystem.config.cjs' --only avanflix-work-tracker && pm2 save"
curl -I http://127.0.0.1:4000/login
```

---

## 7. Troubleshooting

| Symptom | Likely Cause | Resolution |
|:---|:---|:---|
| `Existing release .../releases/<sha> is incomplete or unverified` (or symlink error) | `npm ci`, `prisma generate`, or `npm run build` failed after staging promotion to `releases/<sha>` (before `.next/BUILD_ID`), or a symlink exists at `releases/<sha>` | Verify `readlink -f /opt/avanflix-work-tracker/current` does NOT point to `/opt/avanflix-work-tracker/releases/<sha>`, remove only the incomplete directory (`rm -rf /opt/avanflix-work-tracker/releases/<sha>`), and re-run the workflow or push a fix commit. Live traffic stays on the previous release. |
| `Invalid environment file: NUL bytes are not permitted` | Binary or `\0` byte corruption inside `/etc/avanflix/work-tracker.env` | Inspect and recreate `/etc/avanflix/work-tracker.env` cleanly as UTF-8 text without committing it. |
| `Invalid KEEP_RELEASES` | `KEEP_RELEASES` overridden to non-integer or `< 5` | Ensure `KEEP_RELEASES` is unset (defaults to `5`) or an integer `>= 5`. |
| `Invalid ownership` / `Invalid permissions` on `/etc/avanflix/work-tracker.env` | Ownership/mode does not match `root:avanflix_deploy` and `0640` (`production-deploy.sh` never auto-modifies permissions) | Run `sudo chown root:avanflix_deploy /etc/avanflix/work-tracker.env && sudo chmod 640 /etc/avanflix/work-tracker.env`. |
| `No valid previous deployment found` before activation | Neither a valid `current` symlink target nor valid `/opt/avanflix-work-tracker/release` (`package.json` + `.next/BUILD_ID`) exists | Verify `/opt/avanflix-work-tracker/release` or `current` target is intact before cutting over; script stops rather than deploying without a rollback target. |
| `Unterminated quoted value` / `Malformed environment entry` | Syntax error or unclosed quote inside `/etc/avanflix/work-tracker.env` | Fix the unclosed quote or missing `=` in `/etc/avanflix/work-tracker.env` without committing it to Git. |
| `Invalid DATABASE_URL` / `Invalid DIRECT_URL` before `npm ci` | Wrong role, wrong DB name, empty password, or Supabase string in `/etc/avanflix/work-tracker.env` | Verify `DATABASE_URL` uses `avanflix_app` + `avanflix_work_tracker`, and `DIRECT_URL` uses `avanflix_migrator` + `avanflix_work_tracker`. |
| `flock is mandatory` / `Another deployment is currently in progress` | Missing `util-linux` `flock` or concurrent deployment lock held | Install `util-linux` on Ubuntu (`flock`) or wait for the active deploy to release `/opt/avanflix-work-tracker/.deploy.lock`. |
| `Host key verification failed` in GitHub Actions `deploy` job | `VPS_HOST_KEY` missing or mismatched | Update `VPS_HOST_KEY` from the verified VPS host public key (`/etc/ssh/ssh_host_ed25519_key.pub`). |
| `Permission denied` reading `/etc/avanflix/work-tracker.env` | File permissions exclude `avanflix_deploy` | Run `sudo chown root:avanflix_deploy /etc/avanflix/work-tracker.env && sudo chmod 640 /etc/avanflix/work-tracker.env`. |
| `EADDRINUSE: address already in use :::4000` | Legacy `avanflix-work-tracker` PM2 process running under another OS user | Stop/delete **only** `avanflix-work-tracker` under the legacy user and re-run the workflow. |
| `deploy` job skipped on `workflow_dispatch` | Manual workflow dispatched from a non-`main` branch | Dispatch specifically on branch `main` (`github.ref == 'refs/heads/main'`). |
