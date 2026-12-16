#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# AVANFlix Work Tracker — Production Deployment Script (Hostinger Ubuntu VPS)
# Usage: bash production-deploy.sh <commit-sha> <staging-dir>
# ==============================================================================

COMMIT_SHA="${1:-}"
STAGING_DIR="${2:-}"

APP_ROOT="${APP_ROOT:-/opt/avanflix-work-tracker}"
STAGING_ROOT="${APP_ROOT}/staging"
RELEASES_DIR="${APP_ROOT}/releases"
CURRENT_LINK="${APP_ROOT}/current"
LEGACY_RELEASE_DIR="${APP_ROOT}/release"
LOCK_FILE="${APP_ROOT}/.deploy.lock"

ENV_FILE="${ENV_FILE:-/etc/avanflix/work-tracker.env}"
EXPECTED_ENV_OWNER="${EXPECTED_ENV_OWNER:-root:avanflix_deploy}"
EXPECTED_ENV_MODE="${EXPECTED_ENV_MODE:-0640}"

PM2_APP_NAME="avanflix-work-tracker"
HEALTH_LOGIN_URL="http://127.0.0.1:4000/login"
HEALTH_AUTH_URL="http://127.0.0.1:4000/api/auth/providers"
KEEP_RELEASES="${KEEP_RELEASES:-5}"

CLEANUP_STAGING_DIR=""
STAGING_ROOT_CANON=""
RELEASE_DIR=""

REQUIRED_DEPLOY_FILES=(
  "package.json"
  "package-lock.json"
  "next.config.js"
  "tsconfig.json"
  "prisma/schema.prisma"
  "prisma.config.ts"
  "lib/prisma.ts"
  "ecosystem.config.cjs"
  "deploy/production-deploy.sh"
)

# Load NVM for non-interactive SSH deployment sessions.
export NVM_DIR="${HOME}/.nvm"

if [[ ! -s "${NVM_DIR}/nvm.sh" ]]; then
  echo "[deploy ERROR] NVM is not installed for ${USER}."
  exit 1
fi

source "${NVM_DIR}/nvm.sh"

if ! command -v node >/dev/null 2>&1; then
  echo "[deploy ERROR] Node.js is unavailable after loading NVM."
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "[deploy ERROR] npm is unavailable after loading NVM."
  exit 1
fi

if ! command -v pm2 >/dev/null 2>&1; then
  echo "[deploy ERROR] PM2 is unavailable after loading NVM."
  exit 1
fi

log() {
  printf '[deploy %s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"
}

fail() {
  printf '[deploy ERROR] %s\n' "$*" >&2
  exit 1
}

is_protected_path() {
  local candidate="$1"
  local root_canon leg_canon rel_canon cur_canon

  root_canon="$(readlink -f "$APP_ROOT" 2>/dev/null || printf '%s' "$APP_ROOT")"
  leg_canon="$(readlink -f "$LEGACY_RELEASE_DIR" 2>/dev/null || printf '%s' "$LEGACY_RELEASE_DIR")"
  rel_canon="$(readlink -f "$RELEASES_DIR" 2>/dev/null || printf '%s' "$RELEASES_DIR")"
  cur_canon="$(readlink -f "$CURRENT_LINK" 2>/dev/null || printf '%s' "$CURRENT_LINK")"

  [[ -z "$candidate" || "$candidate" == "/" ]] && return 0
  [[ "$candidate" == "$APP_ROOT" || "$candidate" == "$root_canon" ]] && return 0
  [[ "$candidate" == "$LEGACY_RELEASE_DIR" || "$candidate" == "$leg_canon" ]] && return 0
  [[ "$candidate" == "$RELEASES_DIR" || "$candidate" == "$rel_canon" ]] && return 0
  [[ "$candidate" == "$CURRENT_LINK" || "$candidate" == "$cur_canon" ]] && return 0
  [[ "$candidate" == "$STAGING_ROOT" || "$candidate" == "$STAGING_ROOT_CANON" ]] && return 0
  return 1
}

cleanup_staging() {
  local target="${CLEANUP_STAGING_DIR:-}"
  [[ -n "$target" && -n "${STAGING_ROOT_CANON:-}" ]] || return 0
  [[ -d "$target" && ! -L "$target" ]] || return 0
  ! is_protected_path "$target" || return 0
  [[ "$(dirname "$target")" == "$STAGING_ROOT_CANON" ]] || return 0

  rm -rf -- "$target" || true
  CLEANUP_STAGING_DIR=""
}

validate_staging_and_arm_cleanup() {
  if [[ ! "$COMMIT_SHA" =~ ^[0-9a-fA-F]{7,40}$ ]]; then
    fail "Invalid or missing commit SHA argument. Usage: $0 <commit-sha> <staging-dir>"
  fi

  [[ -n "$STAGING_DIR" ]] || fail "Missing staging directory argument. Usage: $0 <commit-sha> <staging-dir>"
  [[ -d "$STAGING_DIR" ]] || fail "Staging directory does not exist: ${STAGING_DIR}"
  [[ ! -L "$STAGING_DIR" ]] || fail "Staging directory must not be a symlink: ${STAGING_DIR}"

  mkdir -p "$STAGING_ROOT" "$RELEASES_DIR"
  STAGING_ROOT_CANON="$(readlink -f "$STAGING_ROOT")"
  local staging_canon staging_base
  staging_canon="$(readlink -f "$STAGING_DIR")"

  if is_protected_path "$staging_canon"; then
    fail "Refusing protected path as staging directory: ${STAGING_DIR}"
  fi

  if [[ "$(dirname "$staging_canon")" != "$STAGING_ROOT_CANON" ]]; then
    fail "Staging directory must be a direct child of ${STAGING_ROOT_CANON}: ${STAGING_DIR}"
  fi

  staging_base="$(basename "$staging_canon")"
  if [[ ! "$staging_base" =~ ^${COMMIT_SHA}-[0-9]+-[0-9]+$ ]]; then
    fail "Staging directory name must match '<commit-sha>-<run_id>-<run_attempt>': ${staging_base}"
  fi

  CLEANUP_STAGING_DIR="$staging_canon"
  trap cleanup_staging EXIT

  local rel_file
  for rel_file in "${REQUIRED_DEPLOY_FILES[@]}"; do
    [[ -f "${CLEANUP_STAGING_DIR}/${rel_file}" ]] || fail "Incomplete staging directory: missing '${rel_file}'."
  done
}

verify_required_tools() {
  local tool
  for tool in node npm pm2 curl flock stat readlink dirname basename; do
    command -v "$tool" >/dev/null 2>&1 || fail "Required command '${tool}' is not available in PATH."
  done
}

validate_keep_releases() {
  if [[ ! "$KEEP_RELEASES" =~ ^[0-9]+$ ]] || [[ "$KEEP_RELEASES" -lt 5 ]]; then
    fail "Invalid KEEP_RELEASES ('${KEEP_RELEASES}'): must be an integer >= 5."
  fi
}

acquire_deploy_lock() {
  exec 9>"$LOCK_FILE"
  flock -n 9 || fail "Another deployment is currently active (${LOCK_FILE})."
}

verify_env_file_permissions() {
  [[ -f "$ENV_FILE" && ! -L "$ENV_FILE" && -r "$ENV_FILE" ]] || \
    fail "External environment file must be a readable regular non-symlink file: ${ENV_FILE}"

  local actual_owner actual_raw_mode actual_mode
  actual_owner="$(stat -c '%U:%G' "$ENV_FILE" 2>/dev/null || fail "Unable to read owner of ${ENV_FILE}")"
  actual_raw_mode="$(stat -c '%a' "$ENV_FILE" 2>/dev/null || fail "Unable to read mode of ${ENV_FILE}")"
  actual_mode="$(printf '%04d' "$((10#${actual_raw_mode}))")"

  if [[ "$actual_owner" != "$EXPECTED_ENV_OWNER" ]]; then
    fail "Invalid ownership on ${ENV_FILE}: expected '${EXPECTED_ENV_OWNER}', found '${actual_owner}'."
  fi

  if [[ "$actual_mode" != "$EXPECTED_ENV_MODE" ]]; then
    fail "Invalid mode on ${ENV_FILE}: expected '${EXPECTED_ENV_MODE}', found '${actual_mode}'."
  fi
}

parse_and_validate_env() {
  local mode="$1"
  local env_path="$2"
  local out_path="${3:-}"

  node - "$mode" "$env_path" "$out_path" <<'NODE_EOF'
const fs = require("fs");

const mode = process.argv[2];
const envPath = process.argv[3];
const outPath = process.argv[4];
const rawBuf = fs.readFileSync(envPath);
if (rawBuf.includes(0)) {
  console.error("Invalid environment file: NUL bytes are not permitted.");
  process.exit(1);
}
const raw = rawBuf.toString("utf8");

function parseEnvStrict(src) {
  const result = {};
  const text = src.replace(/\r\n?/g, "\n");
  const len = text.length;
  let idx = 0;
  let lineNum = 1;

  while (idx < len) {
    while (idx < len && (text[idx] === " " || text[idx] === "\t")) idx++;
    if (idx >= len) break;

    if (text[idx] === "\n") {
      idx++;
      lineNum++;
      continue;
    }

    if (text[idx] === "#") {
      while (idx < len && text[idx] !== "\n") idx++;
      continue;
    }

    const lineStart = idx;
    let eqIdx = -1;
    while (idx < len && text[idx] !== "\n") {
      if (text[idx] === "=" && eqIdx === -1) eqIdx = idx;
      idx++;
    }

    if (eqIdx === -1) {
      throw new Error(`Malformed entry on line ${lineNum}: missing '=' separator.`);
    }

    let key = text.slice(lineStart, eqIdx).trim();
    if (key.startsWith("export ")) {
      key = key.slice(7).trim();
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`Malformed environment variable name on line ${lineNum}.`);
    }
    if (Object.prototype.hasOwnProperty.call(result, key)) {
      throw new Error(`Duplicate environment variable key '${key}' on line ${lineNum}.`);
    }

    let vIdx = eqIdx + 1;
    while (vIdx < len && (text[vIdx] === " " || text[vIdx] === "\t")) vIdx++;

    let value = "";
    if (vIdx >= len || text[vIdx] === "\n") {
      value = "";
      if (vIdx < len && text[vIdx] === "\n") {
        idx = vIdx + 1;
        lineNum++;
      } else {
        idx = len;
      }
    } else if (text[vIdx] === '"' || text[vIdx] === "'" || text[vIdx] === "`") {
      const quote = text[vIdx];
      const openLine = lineNum;
      vIdx++;
      let buf = "";
      let closed = false;

      while (vIdx < len) {
        const ch = text[vIdx];
        if (quote === '"' && ch === "\\") {
          if (vIdx + 1 >= len) {
            throw new Error(`Unterminated escape sequence for '${key}' (opened on line ${openLine}).`);
          }
          const next = text[vIdx + 1];
          if (next === "n") buf += "\n";
          else if (next === "r") buf += "\r";
          else if (next === "t") buf += "\t";
          else if (next === '"' || next === "\\") buf += next;
          else buf += "\\" + next;
          if (next === "\n") lineNum++;
          vIdx += 2;
          continue;
        }
        if (ch === quote) {
          closed = true;
          vIdx++;
          break;
        }
        if (ch === "\n") lineNum++;
        buf += ch;
        vIdx++;
      }

      if (!closed) {
        throw new Error(`Unterminated quoted value for '${key}' (opened on line ${openLine}).`);
      }

      while (vIdx < len && (text[vIdx] === " " || text[vIdx] === "\t")) vIdx++;
      if (vIdx < len && text[vIdx] === "#") {
        while (vIdx < len && text[vIdx] !== "\n") vIdx++;
      } else if (vIdx < len && text[vIdx] !== "\n") {
        throw new Error(`Unexpected trailing text after closing quote for '${key}' on line ${lineNum}.`);
      }

      if (vIdx < len && text[vIdx] === "\n") {
        idx = vIdx + 1;
        lineNum++;
      } else {
        idx = len;
      }
      value = buf;
    } else {
      const valStart = vIdx;
      while (vIdx < len && text[vIdx] !== "\n") vIdx++;
      let rawVal = text.slice(valStart, vIdx);
      const inlineComment = rawVal.match(/\s+#/);
      if (inlineComment && typeof inlineComment.index === "number") {
        rawVal = rawVal.slice(0, inlineComment.index);
      }
      value = rawVal.trim();
      if (vIdx < len && text[vIdx] === "\n") {
        idx = vIdx + 1;
        lineNum++;
      } else {
        idx = len;
      }
    }

    result[key] = value;
  }

  return result;
}

function validatePgUri(varName, rawUri, expectedUser, expectedDb) {
  if (!rawUri || typeof rawUri !== "string") {
    throw new Error(`Missing required variable: ${varName}`);
  }
  if (/[\s\r\n\0]/.test(rawUri)) {
    throw new Error(`Invalid ${varName}: contains whitespace or control characters.`);
  }
  if (/supabase/i.test(rawUri)) {
    throw new Error(`Invalid ${varName}: must target Hostinger PostgreSQL, not Supabase.`);
  }

  let parsed;
  try {
    parsed = new URL(rawUri);
  } catch {
    throw new Error(`Invalid ${varName}: malformed PostgreSQL URI.`);
  }

  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error(`Invalid ${varName}: protocol must be postgresql:// or postgres://.`);
  }
  if (!parsed.hostname) {
    throw new Error(`Invalid ${varName}: missing database hostname.`);
  }
  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error(`Invalid ${varName}: invalid port number.`);
    }
  }

  const actualUser = decodeURIComponent(parsed.username || "");
  const actualDb = decodeURIComponent((parsed.pathname || "").replace(/^\/+/, ""));
  if (actualDb !== expectedDb) {
    throw new Error(`Invalid ${varName}: database must be '${expectedDb}'.`);
  }
  if (actualUser !== expectedUser) {
    throw new Error(`Invalid ${varName}: username must be '${expectedUser}'.`);
  }
  if (!parsed.password) {
    throw new Error(`Invalid ${varName}: password must not be empty.`);
  }
}

function validateSecret(varName, val) {
  if (!val || /[\s\r\n\0]/.test(val) || val.length < 16 || /^generate_with_/i.test(val)) {
    throw new Error(`Missing or invalid required secret '${varName}'.`);
  }
}

function validateHttpUrl(varName, rawUrl) {
  if (!rawUrl || /[\s\r\n\0]/.test(rawUrl)) {
    throw new Error(`Missing or malformed URL variable '${varName}'.`);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL syntax for '${varName}'.`);
  }
  if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || !parsed.hostname) {
    throw new Error(`Invalid URL protocol or host for '${varName}'.`);
  }
}

try {
  const envMap = parseEnvStrict(raw);

  validatePgUri("DATABASE_URL", envMap.DATABASE_URL, "avanflix_app", "avanflix_work_tracker");
  validatePgUri("DIRECT_URL", envMap.DIRECT_URL, "avanflix_migrator", "avanflix_work_tracker");

  if (envMap.MONGODB_URI && envMap.MONGODB_URI.trim() !== "") {
    throw new Error("Refusing deployment: MONGODB_URI must not be set in PostgreSQL production env.");
  }

  const authSecretKey = envMap.AUTH_SECRET ? "AUTH_SECRET" : "NEXTAUTH_SECRET";
  validateSecret(authSecretKey, envMap.AUTH_SECRET || envMap.NEXTAUTH_SECRET);

  const authUrlKey = envMap.AUTH_URL ? "AUTH_URL" : "NEXTAUTH_URL";
  validateHttpUrl(authUrlKey, envMap.AUTH_URL || envMap.NEXTAUTH_URL);

  validateSecret("CRON_SECRET", envMap.CRON_SECRET);

  if (envMap.PORT !== undefined && envMap.PORT !== "") {
    const portNum = Number(envMap.PORT);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error("Invalid PORT in environment file.");
    }
  }
  if (envMap.PG_POOL_MAX !== undefined && envMap.PG_POOL_MAX !== "") {
    const poolMax = Number(envMap.PG_POOL_MAX);
    if (!Number.isInteger(poolMax) || poolMax < 1) {
      throw new Error("Invalid PG_POOL_MAX in environment file.");
    }
  }

  if (mode === "emit") {
    if (!outPath) throw new Error("Missing output file path for emit mode.");
    const chunks = [];
    for (const [k, v] of Object.entries(envMap)) {
      chunks.push(Buffer.from(`${k}=${v}\0`, "utf8"));
    }
    fs.writeFileSync(outPath, Buffer.concat(chunks));
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : "Failed to parse or validate production env.");
  process.exit(1);
}
NODE_EOF
}

run_with_prod_env() {
  (
    local tmp_export
    tmp_export="$(mktemp)"
    chmod 600 "$tmp_export"
    trap 'rm -f -- "$tmp_export"' EXIT

    parse_and_validate_env "emit" "$ENV_FILE" "$tmp_export"

    local entry key val
    while IFS= read -r -d '' entry; do
      key="${entry%%=*}"
      val="${entry#*=}"
      export "${key}=${val}"
    done < "$tmp_export"

    rm -f -- "$tmp_export"
    export ENV_FILE
    "$@"
  )
}

verify_immutable_release() {
  local dir="$1"
  local rel_file
  for rel_file in "${REQUIRED_DEPLOY_FILES[@]}"; do
    [[ -f "${dir}/${rel_file}" ]] || return 1
  done
  [[ -f "${dir}/.next/BUILD_ID" ]] || return 1
  [[ -x "${dir}/node_modules/.bin/next" ]] || return 1
  [[ -d "${dir}/generated/prisma" ]] || return 1
  return 0
}

verify_rollback_target() {
  local dir="$1"
  [[ -n "$dir" && -d "$dir" ]] || return 1
  [[ -f "${dir}/package.json" ]] || return 1
  [[ -f "${dir}/.next/BUILD_ID" ]] || return 1
  [[ -f "${dir}/ecosystem.config.cjs" ]] || return 1
  [[ -x "${dir}/node_modules/.bin/next" ]] || return 1
  return 0
}

switch_symlink() {
  local target_dir="$1"
  local tmp_link="${APP_ROOT}/current.tmp.$$"
  ln -sfn "$target_dir" "$tmp_link"
  mv -Tf "$tmp_link" "$CURRENT_LINK"
}

restart_only_work_tracker() {
  local target_dir="$1"
  local eco="${target_dir}/ecosystem.config.cjs"

  if [[ ! -f "$eco" ]]; then
    eco="${RELEASE_DIR}/ecosystem.config.cjs"
  fi

  if pm2 describe "$PM2_APP_NAME" >/dev/null 2>&1; then
    pm2 delete "$PM2_APP_NAME"
  fi

  PM2_APP_CWD="$target_dir" AVANFLIX_ENV_FILE="$ENV_FILE" \
    pm2 start "$eco" --only "$PM2_APP_NAME"
}

check_local_health() {
  local attempts=20
  local i=1
  local code_login code_auth

  while [[ "$i" -le "$attempts" ]]; do
    code_login="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_LOGIN_URL" || echo "000")"
    code_auth="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_AUTH_URL" || echo "000")"
    if [[ "$code_login" == "200" && "$code_auth" == "200" ]]; then
      return 0
    fi
    sleep 2
    i=$((i + 1))
  done
  return 1
}

rollback_release() {
  local prev_dir="$1"
  local had_symlink="$2"

  log "WARNING: Activation or health check failed. Rolling back release & PM2 (DB migrations are NOT reverted)..."
  if [[ "$had_symlink" == "true" ]]; then
    switch_symlink "$prev_dir"
    restart_only_work_tracker "$prev_dir" || true
  else
    rm -f "$CURRENT_LINK"
    restart_only_work_tracker "$prev_dir" || true
  fi

  if check_local_health; then
    log "Rollback health check PASSED (${HEALTH_LOGIN_URL} & ${HEALTH_AUTH_URL} HTTP 200)."
  else
    log "CRITICAL: Rollback health check failed — inspect 'pm2 logs ${PM2_APP_NAME}' immediately."
  fi
}

prune_old_releases() {
  local active_resolved="$1"
  local prev_resolved="$2"
  local dir
  local kept=0

  validate_keep_releases

  mapfile -t all_releases < <(ls -1dt "${RELEASES_DIR}"/*/ 2>/dev/null || true)
  for dir in "${all_releases[@]}"; do
    dir="${dir%/}"
    if [[ "$kept" -lt "$KEEP_RELEASES" ]] || [[ "$dir" == "$active_resolved" ]] || [[ "$dir" == "$prev_resolved" ]]; then
      kept=$((kept + 1))
      continue
    fi
    log "Removing old release directory: ${dir}"
    rm -rf -- "$dir"
  done
}

main() {
  verify_required_tools
  validate_keep_releases
  validate_staging_and_arm_cleanup
  acquire_deploy_lock
  verify_env_file_permissions

  unset DATABASE_URL DIRECT_URL MONGODB_URI AUTH_SECRET NEXTAUTH_SECRET CRON_SECRET || true
  if ! parse_and_validate_env "validate" "$ENV_FILE"; then
    fail "Environment validation failed for ${ENV_FILE}."
  fi
  log "Verified ${ENV_FILE} ownership/mode (${EXPECTED_ENV_OWNER}, ${EXPECTED_ENV_MODE}) and contents cleanly."

  RELEASE_DIR="${RELEASES_DIR}/${COMMIT_SHA}"
  local reused_release="false"

  if [[ -e "$RELEASE_DIR" || -L "$RELEASE_DIR" ]]; then
    log "Existing entry detected at ${RELEASE_DIR} — never overwriting."
    cleanup_staging

    if [[ -L "$RELEASE_DIR" ]]; then
      fail "Existing entry at ${RELEASE_DIR} is a symlink (possibly dangling) and will not be overwritten."
    fi

    if [[ -d "$RELEASE_DIR" ]] && verify_immutable_release "$RELEASE_DIR"; then
      reused_release="true"
      log "Verified complete immutable release ${RELEASE_DIR} (BUILD_ID=$(cat "${RELEASE_DIR}/.next/BUILD_ID")); reusing safely."
    else
      fail "Existing release ${RELEASE_DIR} is incomplete or unverified and cannot be overwritten."
    fi
  else
    log "Promoting staging atomically -> ${RELEASE_DIR}"
    mv -T "$CLEANUP_STAGING_DIR" "$RELEASE_DIR"
    CLEANUP_STAGING_DIR=""
  fi

  cd "$RELEASE_DIR"

  if [[ "$reused_release" == "false" ]]; then
    log "Installing npm dependencies cleanly (without exported production secrets)..."
    npm ci --no-audit --no-fund

    log "Generating Prisma Client (7.10.1) inside scoped subshell..."
    run_with_prod_env npx prisma generate

    log "Building Next.js production bundle inside scoped subshell..."
    run_with_prod_env npm run build

    [[ -f "${RELEASE_DIR}/.next/BUILD_ID" ]] || fail "Build verification failed: .next/BUILD_ID missing."
    log "Build verified (BUILD_ID=$(cat "${RELEASE_DIR}/.next/BUILD_ID"))."
  fi

  log "Applying pending PostgreSQL migrations ('npx prisma migrate deploy') inside scoped subshell..."
  run_with_prod_env npx prisma migrate deploy

  local prev_target=""
  local had_current_symlink="false"

  if [[ -L "$CURRENT_LINK" ]]; then
    prev_target="$(readlink -f "$CURRENT_LINK" || true)"
    if ! verify_rollback_target "$prev_target"; then
      fail "Current symlink '${CURRENT_LINK}' does not resolve to a valid release directory ('${prev_target:-unresolvable}'). Aborting before activation."
    fi
    had_current_symlink="true"
    log "Validated active rollback target: ${prev_target}"
  elif [[ -e "$CURRENT_LINK" ]]; then
    fail "Expected '${CURRENT_LINK}' to be a symlink, found non-symlink entry. Aborting before activation."
  else
    if ! verify_rollback_target "$LEGACY_RELEASE_DIR"; then
      fail "No valid rollback target found at '${CURRENT_LINK}' or legacy '${LEGACY_RELEASE_DIR}'. Aborting before activation."
    fi
    prev_target="$(readlink -f "$LEGACY_RELEASE_DIR")"
    log "Validated legacy rollback target: ${prev_target}"
  fi

  log "Activating symlink ${CURRENT_LINK} -> ${RELEASE_DIR}"
  switch_symlink "$RELEASE_DIR"

  log "Restarting PM2 process '${PM2_APP_NAME}' (controlled restart)..."
  if ! restart_only_work_tracker "$RELEASE_DIR"; then
    rollback_release "$prev_target" "$had_current_symlink"
    fail "PM2 start failed for ${COMMIT_SHA}."
  fi

  log "Checking local health endpoints (${HEALTH_LOGIN_URL}, ${HEALTH_AUTH_URL})..."
  if ! check_local_health; then
    pm2 logs "$PM2_APP_NAME" --lines 40 --nostream || true
    rollback_release "$prev_target" "$had_current_symlink"
    fail "Health check failed for ${COMMIT_SHA}; rolled back cleanly."
  fi

  log "Health checks PASSED. Saving PM2 process state..."
  pm2 save

  local active_resolved
  active_resolved="$(readlink -f "$CURRENT_LINK")"
  log "Pruning releases beyond last ${KEEP_RELEASES} (preserving active, previous, and legacy '${LEGACY_RELEASE_DIR}')..."
  prune_old_releases "$active_resolved" "$prev_target"

  log "Deployment succeeded for ${COMMIT_SHA}. Active release: ${active_resolved}"
}

main
