#!/bin/bash
# =============================================================================
# qqdraw — server-side deployment script
#
# The server never builds. scripts/deployment.sh builds the single production
# image on the developer's machine and pushes it to the private registry
# (registry.example.com). This script — installed at
# /home/admin/qqdraw/deploy.sh and normally invoked over SSH by
# `scripts/deployment.sh --deploy` — pulls the pinned tag and rolls the `app`
# service up to it.
#
# Usage: ./deploy.sh <image_tag> [--skip-backup] [--force]
#   <image_tag>     Target image tag to deploy (required)
#   --skip-backup   Skip the .env backup before updating the tag
#   --force         Deploy even if the target tag is already configured
#
# Example: ./deploy.sh 1a2b3c4
#
# Health is the container's own check (the API's /api/health), so a rollout waits
# for "working", not merely "started". This script keeps the last KEEP_IMAGES
# tags on the host, so a rollback is: ./deploy.sh <previous-tag> --force
#
# Environment overrides (optional): COMPOSE_DIR, SERVICE_NAME, IMAGE_REPO,
# HEALTH_TIMEOUT, KEEP_IMAGES, MAX_LOG_LINES.
# =============================================================================

set -euo pipefail

# ------------------------- Configuration ------------------------------------
COMPOSE_DIR="${COMPOSE_DIR:-/home/admin/qqdraw}"
SERVICE_NAME="${SERVICE_NAME:-app}"
IMAGE_REPO="${IMAGE_REPO:-registry.example.com/qqdraw-app}"
ENV_FILE="${COMPOSE_DIR}/.env"
LOG_FILE="${COMPOSE_DIR}/deploy.log"
MAX_LOG_LINES="${MAX_LOG_LINES:-5000}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"
HEALTH_INTERVAL=5
KEEP_IMAGES="${KEEP_IMAGES:-3}"   # recent tags kept locally, for rollback

# ------------------------- Color & Logging ----------------------------------
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
log()  { echo -e "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "$LOG_FILE"; }
ok()   { log "${GREEN}[OK]${NC} $*"; }
warn() { log "${YELLOW}[WARN]${NC} $*"; }
fail() { log "${RED}[FAIL]${NC} $*"; exit 1; }

# ------------------------- Argument Parsing ---------------------------------
TARGET_TAG=""
SKIP_BACKUP=false
FORCE=false

while [[ $# -gt 0 ]]; do
    case "$1" in
        --skip-backup) SKIP_BACKUP=true; shift ;;
        --force)       FORCE=true; shift ;;
        -h|--help)
            echo "Usage: $0 <image_tag> [--skip-backup] [--force]"
            echo "  <image_tag>     Target image tag to deploy (required)"
            echo "  --skip-backup   Skip the .env backup before updating the tag"
            echo "  --force         Deploy even if the target tag is already configured"
            echo
            echo "Env overrides: COMPOSE_DIR, SERVICE_NAME, IMAGE_REPO,"
            echo "  HEALTH_TIMEOUT, KEEP_IMAGES, MAX_LOG_LINES"
            exit 0
            ;;
        -*) fail "Unknown option: $1. Use -h for help." ;;
        *)  TARGET_TAG="$1"; shift ;;
    esac
done

[[ -z "$TARGET_TAG" ]] && fail "Missing required argument: <image_tag>. Use -h for help."

# ------------------------- Pre-flight Checks --------------------------------
cd "$COMPOSE_DIR" || fail "Cannot cd to $COMPOSE_DIR"
[[ -f "docker-compose.yml" ]] || fail "docker-compose.yml not found in $COMPOSE_DIR"
[[ -f "$ENV_FILE" ]]          || fail ".env file not found at $ENV_FILE"
command -v docker >/dev/null 2>&1 || fail "docker command not found"
docker compose version >/dev/null 2>&1 || fail "docker compose plugin not available"

# The database credentials are the compose file's, so read them from the same
# place compose reads them: the .env next to it.
env_read() {
    grep -E "^[[:space:]]*$1=" "$ENV_FILE" 2>/dev/null | tail -n1 | cut -d= -f2- \
        | tr -d '"' | tr -d "'" | xargs || true
}
POSTGRES_USER="$(env_read POSTGRES_USER)"; POSTGRES_USER="${POSTGRES_USER:-qqdraw}"
POSTGRES_DB="$(env_read POSTGRES_DB)";     POSTGRES_DB="${POSTGRES_DB:-qqdraw}"

# ------------------------- Ensure PostgreSQL is Running ---------------------
# The app applies migrations on boot, so the database must be up before the
# container is recreated — otherwise the first boot of a release races the
# database and the health check reports a failure that is not one.
log "Ensuring the postgres service is running ..."
if ! docker compose up -d --no-build postgres; then
    warn "Could not start the postgres service — continuing; the app may fail to connect"
else
    PG_CONTAINER=$(docker compose ps -q postgres 2>/dev/null || true)
    if [[ -n "$PG_CONTAINER" ]]; then
        PG_WAIT=0
        while [[ $PG_WAIT -lt 60 ]]; do
            if docker exec "$PG_CONTAINER" pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
                break
            fi
            sleep 2
            PG_WAIT=$((PG_WAIT + 2))
        done
        if docker exec "$PG_CONTAINER" pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
            ok "PostgreSQL is ready"
        else
            warn "PostgreSQL not ready after 60s — the app may fail its health check"
        fi
    else
        warn "No postgres container found — skipping the readiness check"
    fi
fi

# ------------------------- Detect Current State -----------------------------
CONTAINER_ID=$(docker compose ps -q "$SERVICE_NAME" 2>/dev/null || true)
RUNNING_TAG="unknown"
if [[ -n "$CONTAINER_ID" ]]; then
    RUNNING_TAG=$(docker inspect --format '{{.Config.Image}}' "$CONTAINER_ID" \
                  | grep -oP '(?<=:)[^:]+$' || echo "unknown")
fi
CURRENT_TAG="$(env_read APP_IMAGE_TAG)"

log "=========================================="
log "qqdraw deployment started"
log "Target tag     : $TARGET_TAG"
log "Configured tag : ${CURRENT_TAG:-<unset>}"
log "Running tag    : $RUNNING_TAG"
log "=========================================="

if [[ "$TARGET_TAG" == "$CURRENT_TAG" && "$FORCE" != true ]]; then
    warn "Target tag '$TARGET_TAG' is already configured. Use --force to redeploy anyway."
    exit 0
fi

# ------------------------- Backup .env --------------------------------------
if [[ "$SKIP_BACKUP" != true ]]; then
    BACKUP_FILE="${ENV_FILE}.bak.$(date '+%Y%m%d_%H%M%S')"
    cp "$ENV_FILE" "$BACKUP_FILE"
    ok ".env backed up to $BACKUP_FILE"
else
    warn "Skipping the .env backup (--skip-backup)"
fi

# ------------------------- Pull New Image -----------------------------------
log "Pulling image ${IMAGE_REPO}:${TARGET_TAG} ..."
if ! docker pull "${IMAGE_REPO}:${TARGET_TAG}"; then
    fail "Failed to pull ${IMAGE_REPO}:${TARGET_TAG}"
fi
ok "Image pulled"

# ------------------------- Update .env Tag ----------------------------------
# Rewritten in place where the line exists, appended when it does not: a first
# rollout on a fresh server has no tag line yet, and a sed that matches nothing
# exits 0 — leaving the previous image quietly running.
if grep -qE '^APP_IMAGE_TAG=' "$ENV_FILE"; then
    sed -i "s|^APP_IMAGE_TAG=.*|APP_IMAGE_TAG=${TARGET_TAG}|" "$ENV_FILE"
else
    printf '\nAPP_IMAGE_TAG=%s\n' "${TARGET_TAG}" >>"$ENV_FILE"
fi
UPDATED_TAG="$(env_read APP_IMAGE_TAG)"
if [[ "$UPDATED_TAG" != "$TARGET_TAG" ]]; then
    fail ".env update failed: expected '$TARGET_TAG', got '$UPDATED_TAG'"
fi
ok ".env updated: APP_IMAGE_TAG=$TARGET_TAG"

# ------------------------- Redeploy Container -------------------------------
# --no-build: the server never builds. The image was pulled above, and compose
# recreates the service because the tag it resolves has changed.
log "Redeploying service '$SERVICE_NAME' ..."
if ! docker compose up -d --no-build "$SERVICE_NAME"; then
    fail "docker compose up -d --no-build $SERVICE_NAME failed"
fi
ok "Container recreated"

# ------------------------- Health Check -------------------------------------
CONTAINER_ID=$(docker compose ps -q "$SERVICE_NAME" 2>/dev/null || true)
[[ -z "$CONTAINER_ID" ]] && fail "No container found for service '$SERVICE_NAME' after redeploy"
CONTAINER_NAME=$(docker inspect --format '{{.Name}}' "$CONTAINER_ID" | sed 's|^/||')

log "Waiting up to ${HEALTH_TIMEOUT}s for the container to become healthy ..."
ELAPSED=0
while [[ $ELAPSED -lt $HEALTH_TIMEOUT ]]; do
    STATUS=$(docker inspect --format '{{.State.Health.Status}}' "$CONTAINER_ID" 2>/dev/null || echo "no-healthcheck")
    RUNNING=$(docker inspect --format '{{.State.Running}}' "$CONTAINER_ID" 2>/dev/null || echo "false")

    if [[ "$RUNNING" != "true" ]]; then
        docker logs --tail 40 "$CONTAINER_NAME" 2>&1 | tee -a "$LOG_FILE" >&2 || true
        fail "Container $CONTAINER_NAME is not running (health=$STATUS)"
    fi
    if [[ "$STATUS" == "healthy" || "$STATUS" == "no-healthcheck" ]]; then
        break
    fi

    sleep "$HEALTH_INTERVAL"
    ELAPSED=$((ELAPSED + HEALTH_INTERVAL))
    log "  ... still waiting (${ELAPSED}s/${HEALTH_TIMEOUT}s), health=$STATUS"
done

if [[ $ELAPSED -ge $HEALTH_TIMEOUT ]]; then
    warn "Health check timed out after ${HEALTH_TIMEOUT}s; the container may still be starting."
    warn "Logs: docker logs -f $CONTAINER_NAME"
    warn "Rollback: ./deploy.sh $RUNNING_TAG --force"
else
    ok "Container is healthy (${ELAPSED}s)"
fi

# ------------------------- Verify Final Tag ---------------------------------
FINAL_TAG=$(docker inspect --format '{{.Config.Image}}' "$CONTAINER_ID" 2>/dev/null \
            | grep -oP '(?<=:)[^:]+$' || echo "unknown")
if [[ "$FINAL_TAG" == "$TARGET_TAG" ]]; then
    ok "Deployment verified: running tag = $FINAL_TAG"
else
    warn "Tag mismatch: expected '$TARGET_TAG', running '$FINAL_TAG'. Investigate."
fi

# ------------------------- Prune Old Images (keep last KEEP_IMAGES) ---------
log "Pruning old images for ${IMAGE_REPO}, keeping the last ${KEEP_IMAGES} ..."
ALL_TAGS=$(docker images --format '{{.Repository}}:{{.Tag}} {{.CreatedAt}}' \
           | grep "^${IMAGE_REPO}:" \
           | sort -k2 -r \
           | awk '{print $1}')
TOTAL=$(echo "$ALL_TAGS" | grep -c '.' || true)

if [[ $TOTAL -le $KEEP_IMAGES ]]; then
    ok "Only $TOTAL image(s) present, nothing to prune (keep=$KEEP_IMAGES)"
else
    REMOVE_TAGS=$(echo "$ALL_TAGS" | tail -n +$((KEEP_IMAGES + 1)))
    echo "$REMOVE_TAGS" | while read -r img; do
        log "  Removing: $img"
        if docker rmi "$img" >/dev/null 2>&1; then
            ok "Removed $img"
        else
            warn "Could not remove $img (may be in use)"
        fi
    done
fi

# ------------------------- Truncate Log -------------------------------------
if [[ -f "$LOG_FILE" ]]; then
    LINE_COUNT=$(wc -l < "$LOG_FILE")
    if [[ $LINE_COUNT -gt $MAX_LOG_LINES ]]; then
        tail -n $((MAX_LOG_LINES / 2)) "$LOG_FILE" > "${LOG_FILE}.tmp"
        mv "${LOG_FILE}.tmp" "$LOG_FILE"
        log "Log truncated to $((MAX_LOG_LINES / 2)) lines"
    fi
fi

log "=========================================="
ok "Deployment complete. Tag: $TARGET_TAG"
log "=========================================="
