#!/usr/bin/env bash
# Build the qqdraw production image locally and push it to the private registry
# (registry.yantaz.com). The server never builds — it only pulls and runs.
#
# Without --deploy this script's job ends at the push; with --deploy it also
# SSHes to the server and runs its rollout script (see "Remote rollout").
#
# Prereqs: docker (with buildx, for a cross-platform build) and a login:
#   docker login registry.yantaz.com
#
# The build-time values (NEXT_PUBLIC_*) come from .env.production — see
# .env.production.example. Everything else in that file is runtime configuration
# and lives on the server.
#
# Usage:
#   ./scripts/deployment.sh                 # tag = git short SHA, push only
#   ./scripts/deployment.sh v1.5.0          # explicit tag, push only
#   ./scripts/deployment.sh --deploy        # tag = git short SHA + remote rollout
#   ./scripts/deployment.sh v1.5.0 --deploy # explicit tag + remote rollout
#   APP_IMAGE_TAG=v1.5.0 ./scripts/deployment.sh
#   PLATFORM=linux/arm64 ./scripts/deployment.sh   # if the server is ARM
#   ./scripts/deployment.sh --dry-run       # validate the env, build nothing
#
# Remote rollout (--deploy):
#   ssh admin@danathukha /home/admin/qqdraw/deploy.sh <tag>
#   `admin@danathukha` is used as-is — the server trusts the developer's SSH key.
set -euo pipefail

# Run from the repo root no matter where the script is invoked from.
cd "$(dirname "$0")/.."

REGISTRY_IMAGE="${REGISTRY_IMAGE:-registry.yantaz.com/qqdraw-app}"
ENV_FILE="${APP_ENV_FILE:-.env.production}"
# The server is amd64 and the build machine may not be, so the platform is
# explicit. Override to linux/arm64 for an ARM host.
PLATFORM="${PLATFORM:-linux/amd64}"
DEPLOY_HOST="${DEPLOY_HOST:-admin@danathukha}"
REMOTE_DIR="${REMOTE_DIR:-/home/admin/qqdraw}"
REMOTE_DEPLOY_SCRIPT="$REMOTE_DIR/deploy.sh"

command -v docker >/dev/null 2>&1 || {
  echo "error: docker is not installed or not on PATH" >&2
  exit 1
}

# --- Arguments -------------------------------------------------------------
# Parsed before the prerequisites: `--help` has to work on a machine with no
# env file and no docker, or it is not help.
DEPLOY=0
REBUILD_CANVAS=0
DRY_RUN=0
TAG=""
for arg in "$@"; do
  case "$arg" in
    --deploy) DEPLOY=1 ;;
    --rebuild-canvas) REBUILD_CANVAS=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h | --help)
      sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    -*)
      echo "error: unknown option '$arg'" >&2
      exit 1
      ;;
    *)
      if [ -n "$TAG" ]; then
        echo "error: expected a single image tag, got '$TAG' and '$arg'" >&2
        exit 1
      fi
      TAG="$arg"
      ;;
  esac
done

[ -f "$ENV_FILE" ] || {
  echo "error: $ENV_FILE not found — copy .env.production.example and fill in the production values" >&2
  exit 1
}

# --- The environment the image will carry ----------------------------------
#
# Read one variable with shell env taking precedence over the env-file, the same
# order docker run and docker compose use.
env_value() {
  if [ -n "${!1:-}" ]; then
    printf '%s' "${!1}"
  else
    grep -E "^[[:space:]]*$1=" "$ENV_FILE" 2>/dev/null | tail -n1 | cut -d= -f2-
  fi
}

# A browser origin cannot be checked at runtime — it is inlined into the bundle —
# so it has to be checked here, and it has to fail closed. A loopback value
# ships an image where every browser calls its own device; an empty one falls
# back to a localhost default for the same result.
require_public_url() {
  local name="$1" scheme="$2" value
  value="$(env_value "$name")"
  case "$value" in
    "")
      echo "error: $name is not set — it is baked into the browser bundle at build time" >&2
      echo "  set it in $ENV_FILE, e.g. $scheme://qqdraw.yantaz.com" >&2
      exit 1
      ;;
    *localhost* | *127.0.0.1* | *"::1"* | *0.0.0.0*)
      echo "error: $name must be the public origin, got '$value'" >&2
      exit 1
      ;;
    "$scheme"://*) : ;;
    *)
      echo "error: $name must start with $scheme://, got '$value'" >&2
      exit 1
      ;;
  esac
}

require_public_url NEXT_PUBLIC_API_URL https
require_public_url NEXT_PUBLIC_WS_URL wss

NEXT_PUBLIC_API_URL="$(env_value NEXT_PUBLIC_API_URL)"
NEXT_PUBLIC_WS_URL="$(env_value NEXT_PUBLIC_WS_URL)"

# Analytics is optional, and empty is the normal case: an image built without a
# measurement id ships no tag, no cookie and no consent banner. A value that is
# not a GA4 measurement id would ship a tag that loads and never reports, which
# is only discoverable in the Realtime report — so it is refused here instead.
NEXT_PUBLIC_GA_MEASUREMENT_ID="$(env_value NEXT_PUBLIC_GA_MEASUREMENT_ID)"
if [ -n "$NEXT_PUBLIC_GA_MEASUREMENT_ID" ] &&
  ! printf '%s' "$NEXT_PUBLIC_GA_MEASUREMENT_ID" | grep -Eq '^G-[A-Z0-9]+$'; then
  echo "error: NEXT_PUBLIC_GA_MEASUREMENT_ID must be a GA4 measurement id (G-XXXXXXXXXX), got '$NEXT_PUBLIC_GA_MEASUREMENT_ID'" >&2
  echo "  (a UA- id is Universal Analytics, which is retired; GA4 ids start with G-)" >&2
  exit 1
fi

# --- The canvas artifact ---------------------------------------------------
#
# packages/canvas/dist is gitignored: the fork is its own repository with its own
# yarn toolchain (docs/fork.md), so it is built on this machine and the image
# takes the artifact. A build without it produces a web app that cannot import
# its canvas, which fails late and confusingly — so it is checked up front, and
# built on request.
CANVAS_ENTRY="packages/canvas/dist/prod/index.js"
if [ "$REBUILD_CANVAS" -eq 1 ] || [ ! -f "$CANVAS_ENTRY" ]; then
  echo "==> Building the Excalidraw fork into packages/canvas (this takes a few minutes)"
  if [ ! -d vendor/excalidraw ]; then
    echo "error: vendor/excalidraw is missing." >&2
    echo "  git clone https://github.com/kmkhant/excalidraw-qqdraw.git vendor/excalidraw" >&2
    echo "  (then: git switch qqdraw && bun run canvas:install)" >&2
    exit 1
  fi
  bun run canvas:build
fi
[ -f "$CANVAS_ENTRY" ] || {
  echo "error: $CANVAS_ENTRY still missing after building the canvas" >&2
  exit 1
}

# --- Tag -------------------------------------------------------------------
TAG="${TAG:-${APP_IMAGE_TAG:-}}"
if [ -z "$TAG" ]; then
  TAG="$(git rev-parse --short HEAD 2>/dev/null || true)"
fi
if [ -z "$TAG" ]; then
  echo "error: could not determine an image tag — pass one, set APP_IMAGE_TAG, or run inside the git repo" >&2
  exit 1
fi
if ! [[ "$TAG" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  echo "error: invalid image tag '$TAG'" >&2
  exit 1
fi

FULL_IMAGE="$REGISTRY_IMAGE:$TAG"

echo "==> Building $FULL_IMAGE"
echo "    platform : $PLATFORM"
echo "    api url  : $NEXT_PUBLIC_API_URL"
echo "    ws  url  : $NEXT_PUBLIC_WS_URL"
echo "    analytics: ${NEXT_PUBLIC_GA_MEASUREMENT_ID:-off}"
echo "    commit   : $(git rev-parse HEAD 2>/dev/null || echo "not a git checkout")"

if [ "$DRY_RUN" -eq 1 ]; then
  echo
  echo "--dry-run: validated, nothing built or pushed."
  exit 0
fi

docker build \
  --platform "$PLATFORM" \
  --file Dockerfile \
  --build-arg "NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL" \
  --build-arg "NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL" \
  --build-arg "NEXT_PUBLIC_GA_MEASUREMENT_ID=$NEXT_PUBLIC_GA_MEASUREMENT_ID" \
  --tag "$FULL_IMAGE" \
  .

echo "==> Pushing $FULL_IMAGE"
docker push "$FULL_IMAGE"

if [ "$DEPLOY" -eq 1 ]; then
  echo
  echo "==> Triggering remote rollout: ssh $DEPLOY_HOST $REMOTE_DEPLOY_SCRIPT $TAG"
  ssh "$DEPLOY_HOST" "$REMOTE_DEPLOY_SCRIPT" "$TAG"
  echo
  echo "Remote rollout finished: $FULL_IMAGE"
else
  echo
  echo "Pushed: $FULL_IMAGE"
  echo
  echo "Next, on the server ($DEPLOY_HOST):"
  echo "  sudo docker login ${REGISTRY_IMAGE%%/*}"
  echo "  sudo $REMOTE_DEPLOY_SCRIPT $TAG"
  echo
  echo "Or re-run this script with --deploy to do that over SSH."
  echo "First time on a new server? See docs/deploy.md."
fi
