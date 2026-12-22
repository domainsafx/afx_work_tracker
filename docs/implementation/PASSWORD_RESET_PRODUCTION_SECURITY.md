# Password Reset Production Security Configuration

This note records the settings required for the password reset routes to use shared rate limits and trustworthy client IPs.

## Shared rate limiting

Set these values in the Work Tracker environment file, outside the repository:

```dotenv
UPSTASH_REDIS_REST_URL=https://<database>.upstash.io
UPSTASH_REDIS_REST_TOKEN=<server-side-token>
REQUIRE_SHARED_RATE_LIMIT=true
```

Keep the URL and token private. When both are present, each rate-limit check runs one atomic Redis Lua script. If either value is missing, Upstash errors, the response is malformed, or a request times out, the password reset route fails closed with HTTP 503. A reached limit returns HTTP 429. Do not set `REQUIRE_SHARED_RATE_LIMIT=false` for multi-worker or multi-instance deployments; the in-memory limiter is local to one process and resets when that process restarts.

The current route limits are:

| Endpoint | Per IP | Per normalized email |
| --- | --- | --- |
| `POST /api/auth/forgot-password` | 5 per 60 seconds | 3 per 5 minutes |
| `POST /api/auth/verify-otp` | 10 per 60 seconds | 15 per 5 minutes |
| `POST /api/auth/reset-password` | 10 per 60 seconds | 10 per 5 minutes |

## Client IP behind Nginx

For direct visitor traffic through the repository's Nginx reverse proxy, set:

```dotenv
TRUST_PROXY=true
TRUST_CLOUDFLARE=false
```

Keep Next.js bound to loopback (`127.0.0.1:4000`) so clients cannot send trusted proxy headers directly to the application. Nginx must overwrite `X-Real-IP` and `X-Forwarded-For` with its verified `$remote_addr`. The checked-in vhost template now does this for both API and general traffic.

## Client IP behind Cloudflare

The current Nginx vhost does not configure Cloudflare's real-IP module. If Cloudflare proxies requests to this origin, Nginx `$remote_addr` is normally a Cloudflare edge address. Choose one of these configurations before enabling rate limits:

1. Set `TRUST_CLOUDFLARE=true` only when the origin's inbound ports 80 and 443 are firewalled to Cloudflare's published IPv4 and IPv6 ranges (or protected by Authenticated Origin Pulls). The application then validates and uses `CF-Connecting-IP`.
2. Configure Nginx's real-IP module with Cloudflare's current published ranges, `real_ip_header CF-Connecting-IP`, and `real_ip_recursive on`. Keep `TRUST_PROXY=true` and `TRUST_CLOUDFLARE=false`; Nginx will set `X-Real-IP` to the restored visitor address.

If the origin remains directly reachable while `TRUST_CLOUDFLARE=true`, a client can forge `CF-Connecting-IP` and bypass per-IP limits. Keep the Cloudflare ranges updated if using Nginx real-IP configuration. The application validates IPv4 and IPv6 values and ignores proxy headers unless the matching trust setting is enabled.

Do not trust `X-Forwarded-For` from direct clients. If the app is accessed directly or proxy trust is disabled, it intentionally uses the loopback fallback address.

## Transactional outbox behavior

`POST /api/auth/forgot-password` rate-limits and inserts a generic `REQUEST` job. It does not look up the account, create an OTP, perform bcrypt work, or connect to SMTP. All syntactically valid active, inactive, and unknown addresses receive HTTP 202 with the same response body. A database queue failure returns a generic HTTP 503 for every account state. The handler waits only for the short transaction that allocates a per-email sequence, cancels older queued work, invalidates any previously issued OTP for that address, and inserts the request.

The separately supervised worker checks account eligibility, then transactionally writes the bcrypt OTP hash in `PENDING` state and converts the request into an `OTP_DELIVERY` job with the encrypted code. SMTP runs after that transaction commits. The worker rechecks the request cursor, issuance ID, pending state, expiry, and lease immediately before SMTP. A successful SMTP acknowledgement changes the matching OTP to `DELIVERED`, starts its 10-minute validity window, and deletes the encrypted payload in the same database transaction. Verification accepts only `DELIVERED` OTPs. Pending, missing, expired, incorrect, and exhausted OTPs all return the same HTTP 400 body and headers with `OTP_NOT_VERIFIED`; pending and terminal paths perform dummy bcrypt work and pending verification does not consume an attempt. Incorrect delivered OTPs still consume an attempt. Existing OTP rows are migrated as `DELIVERED`, with nullable `issuanceId`, so valid pre-migration codes remain usable.

Requests for one normalized email receive a monotonically increasing sequence under a cursor-row lock. A newer request cancels older pending/processing jobs and invalidates the previous OTP; the worker's later cleanup is scoped to that job's issuance ID. The worker repeats the latest-sequence check before OTP persistence and immediately before SMTP. Issuance IDs and lease tokens guard every worker write so an expired worker cannot replace or clean up a newer OTP. A lease-expired job can be reclaimed by another worker. Retries use bounded exponential backoff with jitter and reuse the same encrypted OTP. Exhausted retries and repeated worker crashes dead-letter the job, delete the ciphertext, and invalidate only that job's matching pending OTP.

The frontend shows a neutral message for every unsuccessful verification: “If you recently requested a code, it may still be arriving; otherwise check the code or request another.” It does not poll or retry automatically. This does not make network timing constant: database row/cache state, rate-limit history, load, and scheduling can still vary. No arbitrary sleep is used.

Delivery is at least once. If the SMTP server accepted a message but its final acknowledgement was lost, the worker can send the same code again. This avoids generating a second code for retries. A newer request can cancel an older job while an SMTP exchange is already in flight; the old email cannot be recalled, but its matching pending OTP is deleted and cannot verify. SMTP cannot provide a transaction spanning the database and remote mail server.

## Outbox encryption keys

The worker requires `OTP_OUTBOX_ACTIVE_KEY_VERSION` and a corresponding `OTP_OUTBOX_ENCRYPTION_KEY_<version>` environment variable containing a canonical base64 encoding of exactly 32 random bytes. AES-256-GCM uses a fresh 12-byte IV, a 16-byte authentication tag, and associated data binding the ciphertext to the outbox ID, normalized email, and issuance ID. Store all versions outside the repository in the worker's secret manager or protected process environment.

For rotation, deploy the new versioned key to the worker, set it as active, and retain all old keys needed by pending ciphertext. Remove an old key only after no queued or processing job references it. Missing or invalid active-key configuration stops worker startup. A decryption or authentication failure is dead-lettered without logging payloads or cryptographic details. Ciphertext, IV, tag, and key-version fields are nulled on delivery, cancellation, or dead-lettering.

## Worker supervision and health

The worker has its own opt-in PM2 configuration at `ecosystem.password-reset-worker.config.cjs`; it is not part of the Next.js app's PM2 configuration and has not been started in production. Run it as a separate process only after the migration and worker secrets have been deployed and reviewed. It needs `DATABASE_URL`, SMTP settings, and the active plus retained outbox encryption keys. It writes a database heartbeat every polling cycle.

Run `npm run worker:password-reset:health` from the application host to check the heartbeat and inspect aggregate pending, processing, dead-letter, and oldest-pending counts. The command exits unhealthy if the heartbeat is older than 60 seconds, the oldest pending job is older than two minutes, or a processing lease has expired. Alert when any job enters `DEAD`. Do not include email addresses, OTP values, SMTP responses, ciphertext, or keys in logs or alert labels.

## PostgreSQL migration and test-database safety

The migration sequence is the existing initial PostgreSQL schema, then `20261216000000_unique_password_reset_otp_email`, then `20261217000000_password_reset_transactional_outbox`. The earlier unique-email migration remains in place and runs first. It now has an executable preflight guard before dropping the old index: duplicate normalized emails or non-normalized legacy addresses stop the migration with an error. Resolve those rows, rerun the read-only checks, and retry; do not drop the uniqueness constraint as a workaround. The new migration backfills existing rows as `DELIVERED`, then sets the default for new OTP rows to `PENDING`; it also adds nullable `issuanceId`, cursor/outbox/heartbeat tables, and indexes. No production migration was applied for this implementation.

### Rollback implications

Prefer rolling back application code while leaving these additive schema changes in place; do not automatically run a down migration. Stop the outbox worker before any rollback that removes its tables. If a schema rollback is explicitly approved, first quiesce password-reset requests and delivery, take and verify a database backup, and inventory pending/processing jobs. Pending codes cannot be delivered after their encrypted outbox payloads are removed, so cancel those jobs, delete only their matching `PENDING` OTP rows, and require users to request a new code after recovery. Preserve delivered OTP rows so codes that were already acknowledged remain usable by a compatible application version. Drop only the new outbox/cursor/heartbeat objects and the two added OTP columns/type in dependency order; retain the earlier unique-email migration and its index. Removing cursor rows also removes request-sequence history, so the worker must not be reactivated against a partially rolled-back schema. Review and test any down migration on a disposable clone before approval.

PostgreSQL integration tests read only `TEST_DATABASE_URL`; there is no fallback to `DATABASE_URL`. Loopback hosts are allowed by default. A remote disposable database requires an exact hostname in `TEST_DATABASE_HOST_ALLOWLIST`. Before the first test write, the suite checks `current_database()` and `current_user` against the URL and confirms the required migrated tables exist. Production and Community OTT identifiers and runtime/migration roles are rejected. Keep this test target disposable and isolated.

## Deployment configuration checklist

Complete and review each item on the intended production host before activating the worker:

- Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` from the production secret store. Keep `REQUIRE_SHARED_RATE_LIMIT=true`; missing or failed shared storage must return HTTP 503.
- Set `TRUST_PROXY=true` only when Next.js is reachable through the controlled Nginx proxy and remains bound to loopback. Set `TRUST_CLOUDFLARE=true` only when origin ingress is restricted to Cloudflare or protected by Authenticated Origin Pulls.
- Verify Nginx overwrites `X-Real-IP` and `X-Forwarded-For` from a trusted source. If Cloudflare is used, either configure and maintain current Cloudflare real-IP ranges in Nginx, or protect the origin before trusting `CF-Connecting-IP`.
- Verify Cloudflare cannot bypass the origin protection by reaching ports 80/443 directly. Production Nginx and firewall were not changed or checked as part of this code implementation.
- Review the unique-email migration's duplicate check and the outbox migration ordering on a disposable clone first. Apply migrations through the approved release path; this work did not run a production migration.
- Provision a separate worker process from the opt-in PM2 config with its own resource limit, restart policy, environment, health check, and alerting. Do not add the worker to the web process list until operations approve activation.
- Provision `OTP_OUTBOX_ACTIVE_KEY_VERSION` and the matching versioned key, plus all keys required by in-flight jobs. Keep them out of source control and deployment logs.

Production Upstash, Cloudflare, Nginx, firewall, SMTP, database migration state, and worker supervision settings remain unverified because live infrastructure was not accessed or changed.

## Outbox retention (manual, opt-in)

The retention library applies these terminal-row ages using database time: `DELIVERED` and `CANCELLED` rows become eligible after 30 days; `DEAD` rows after 90 days. `PENDING` and `PROCESSING` rows are never selected. A row with an unexpired lease is excluded even if its status is terminal, and an outbox row associated with an unexpired OTP is retained. The retention task never deletes OTP rows.

Run `npm run maintenance:password-reset-outbox-retention -- --dry-run` to preview counts; dry-run is also the default when no flag is supplied. A reviewed, explicit `--apply` deletes at most 100 jobs per invocation. It locks each email cursor before locking/deleting eligible terminal jobs, matching request sequencing lock order. It deletes a cursor only in the same transaction after all that email's outbox rows have been removed and no OTP row remains. That allows sequence numbering to restart only when there is no job history or OTP that depends on the cursor. If the cursor is missing or locked, it skips that email. Output contains counts only, never addresses or OTP data.

This command is not scheduled and is not part of the worker loop. Do not activate it in production without operations review. Once a terminal row is pruned, its history cannot be recovered except from a database backup; users can request a fresh reset after cleanup. The function is batched, so repeat reviewed invocations to continue a backlog. Existing orphan cursor rows with no associated outbox job are conservatively retained because their age cannot be established from the current schema.
