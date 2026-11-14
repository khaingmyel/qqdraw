#!/bin/sh
# Container entrypoint: apply migrations, then run the API and the web app.
#
# One container, two processes: they are one product, the web server reaches the
# API over loopback, and a rollout that could leave the new web next to the old
# API would be a deployment that half-happened.
#
# `wait -n` is not POSIX (Debian's dash rejects it), so each service runs in its
# own wrapper subshell: the first one to exit records its status and TERMs the
# siblings, which unblocks the main shell. The container then exits with that
# status and the restart policy reaps it.
#
# Ports are set per process rather than baked into the image: the API reads PORT
# (3001) and Next reads PORT too (3000), so neither can shadow the other.
set -eu

cd /app

# Fail immediately on a missing database URL. drizzle-kit has a development
# fallback (localhost:5432), so without this guard a container with an empty
# env_file spends a minute retrying a database that was never configured, and
# the log blames the database instead of the missing value.
if [ -z "${DATABASE_URL:-}" ]; then
  echo "[entrypoint] DATABASE_URL is not set — the container's env file is missing or incomplete" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Migrations
#
# Compose starts Postgres alongside this container, so on a cold boot the
# database is usually still initialising. Retry rather than race: a first boot
# that exits because the database took four seconds instead of three is a
# deployment that looks broken for no reason. Bounded, so a genuinely wrong
# DATABASE_URL fails loudly instead of hanging until the health check gives up.
# ---------------------------------------------------------------------------
ATTEMPT=1
MAX_ATTEMPTS=30
until (cd /app/apps/server && bun run db:migrate); do
  if [ "$ATTEMPT" -ge "$MAX_ATTEMPTS" ]; then
    echo "[entrypoint] migrations failed after $MAX_ATTEMPTS attempts — check DATABASE_URL" >&2
    exit 1
  fi
  echo "[entrypoint] migration attempt $ATTEMPT/$MAX_ATTEMPTS failed, retrying in 2s ..." >&2
  ATTEMPT=$((ATTEMPT + 1))
  sleep 2
done
echo "[entrypoint] migrations applied"

PIDS=/tmp/entrypoint.pids
STATUS=/tmp/entrypoint.status
: >"$PIDS"
rm -f "$STATUS"

# run_service <name> <port> <command...>
# A backgrounded subshell that runs the service as its child, and on exit:
#   1. records the first exit status (noclobber -> whoever crashes first wins),
#   2. TERMs every sibling service so the main shell's `wait` unblocks.
run_service() {
  name=$1
  port=$2
  shift 2
  set +e
  set -C
  export PORT="$port"
  "$@" &
  svc=$!
  echo "$svc" >>"$PIDS"
  trap 'kill -TERM $svc 2>/dev/null || :' TERM
  wait "$svc"
  status=$?
  echo "[entrypoint] $name (pid $svc) exited rc=$status" >&2
  (
    echo "$status" >"$STATUS"
  ) 2>/dev/null || :
  while read -r other; do
    [ "$other" = "$svc" ] && continue
    kill -TERM "$other" 2>/dev/null || :
  done <"$PIDS"
  exit "$status"
}

# The API runs its TypeScript directly on Bun.
run_service api 3001 bun apps/server/src/index.ts &
w1=$!

# `next start` resolves `.next` from the working directory and Bun installs a
# workspace package's own dependencies inside that package — so the binary is
# `apps/web/node_modules/.bin/next`, not the root one. (The root has no `next`
# entry at all; a workspace install is not a hoisted one.)
run_service web 3000 sh -c 'cd /app/apps/web && exec ./node_modules/.bin/next start' &
w2=$!

# docker stop / SIGTERM to PID 1: forward it to the wrappers, which TERM their
# services. The API flushes its in-memory rooms on the way down.
trap 'kill -TERM $w1 $w2 2>/dev/null || :' TERM INT

# The wrappers each exit, and the first one to fail kills the other, so `wait`
# unblocks. Its status is the container's: a crash is a non-zero exit, and the
# restart policy reaps it. Under `set -e` a non-zero `wait` ends the script with
# that status, which is exactly what is wanted; the file is only the fallback
# for the clean case.
wait "$w1"
wait "$w2"
if [ -f "$STATUS" ]; then
  exit "$(cat "$STATUS")"
fi
exit 0
