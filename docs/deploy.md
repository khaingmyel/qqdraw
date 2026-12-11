# Deploying qqdraw

One image, two processes, one origin. Built on a developer's machine, pushed to
`registry.example.com`, pulled by the server — the server never builds, so what
runs in production is exactly what was tested locally.

```mermaid
graph LR
    Browser -->|"https://qqdraw.example.com"| Nginx
    Nginx -->|"/"| Web["Next<br/>127.0.0.1:3000"]
    Nginx -->|"/api/*"| Api["Elysia<br/>127.0.0.1:3001"]
    Nginx -->|"wss /ws"| Api
    Web -->|"API_URL loopback"| Api
    Api --> Postgres[("Postgres<br/>qqdraw-pgdata")]
    Api --> Files[("Uploaded bytes<br/>qqdraw-files")]
```

Both container ports are published on loopback only: nginx on the host is the
single way in, and it terminates TLS.

**Host ports.** Every port the stack publishes is a host port, and this box may
not start empty — Postgres is published on **5433** by default for exactly that
reason, and the web and API ports can be moved with `APP_WEB_PORT` and
`APP_API_PORT`. Inside the compose network nothing changes: the app still
reaches `postgres:5432`, which is why `DATABASE_URL` keeps 5432 while `psql` from
the host uses 5433.

**Why the API lives under the web origin.** The session cookie is scoped by
host, so `qqdraw.example.com/api/*` proxied to Elysia keeps it same-origin: no
CORS, no `SameSite=None`, no CSRF machinery, and the websocket upgrade carries
the cookie for free. This is the arrangement `docs/saas.md` §5 recommended, and
it is why `NEXT_PUBLIC_API_URL` is an origin rather than an `api.` subdomain.

## What is baked, and what is not

| Value                                        | When it is read                                 | Consequence                                                                                                                                                                                             |
| -------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`  | **build time**, inlined into the browser bundle | changing either needs a rebuild _and_ a redeploy. `scripts/deployment.sh` refuses to build with an empty or loopback value, because such an image ships a browser that calls the visitor's own machine. |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID`              | **build time**, inlined into the browser bundle | optional. Empty means the site ships no analytics whatsoever; setting it needs a rebuild _and_ a redeploy.                                                                                              |
| everything else in `.env.production.example` | runtime, when the API boots                     | change it on the server and restart the container                                                                                                                                                       |
| `APP_IMAGE_TAG`                              | runtime, compose                                | rewritten by the rollout script; never edited by hand                                                                                                                                                   |

### Analytics

The measurement id is the `G-…` value from a GA4 web data stream, set in
`.env.production` on the build machine: `scripts/deployment.sh` passes it to the
image the same way it passes the two origins, and refuses a value that is not a
GA4 id rather than shipping a tag that never reports. Leaving it empty is
the default and ships no analytics at all.

With it compiled in, the tag loads on the pages it is allowed to measure; there
is no consent prompt. The operator's decision is disclosed in `/terms` and
`/privacy`. The measured pages are listed in `MEASURED_ROUTES`
(`apps/web/src/lib/analytics.ts`): the landing page, the boards list, the local
surface, the account page, the policy pages. Everything else — a board
(`/b/:id`), an invitation (`/invite/:token`), the admin console — loads no tag
and sets no cookie, because gtag reports the address it is running on and those
addresses are the secrets that make them reachable. `board-grid` and the local
board therefore open a board with a whole document load: a client-side step
would leave the tag running in a page whose address it must not report.

If those lists change, check the result rather than the code: a fresh profile on
a board should show no `googletagmanager.com` request and an empty
`document.cookie`, and a fresh profile on `/` should show one page view in GA4's
Realtime report, one `collect` request, and the `_ga` cookie.

`apps/server/src/env.ts` validates the runtime half and refuses to start on a
value that cannot mean what it says — a missing `DATABASE_URL`, a bad
`AGENT_DELAY_SCALE`, half a Google client. A misconfigured release is a
container that does not come up, not a board that quietly behaves strangely.

## Prerequisites

**Developer machine**

- Docker (29 or newer; the build uses `--platform`, so it needs buildx).
- `docker login registry.example.com`.
- A completed fork checkout: `vendor/excalidraw` cloned and built into
  `packages/canvas/dist` (`see docs/fork.md`). That artifact is gitignored — the
  image is built from it rather than from the fork — so
  `scripts/deployment.sh` checks for it and builds it if absent.
- SSH access to `admin@your-server` (key auth).

**Server** — once, by hand:

```bash
# 1. Docker + compose plugin, and the admin user in the docker group.
sudo usermod -aG docker admin   # then log out and back in

# 2. The app directory and its secrets.
mkdir -p /home/admin/qqdraw
# copy .env.production.example here as .env and fill it in
# copy docker-compose.prod.yml here as docker-compose.yml
# copy scripts/server/deploy.sh here as deploy.sh
chmod +x /home/admin/qqdraw/deploy.sh

# 3. Registry credentials for pulls.
sudo docker login registry.example.com

# 4. nginx + TLS.
#    copy docker/nginx/qqdraw.conf to /etc/nginx/conf.d/qqdraw.conf
#    copy docker/nginx/errors/error.html to /etc/nginx/qqdraw/errors/error.html
sudo certbot --nginx -d qqdraw.example.com
sudo nginx -t && sudo systemctl reload nginx
```

The error page lives on disk rather than in the image because the failure it
answers is the app being down: a 500/502/503/504 from nginx is served from
`/etc/nginx/qqdraw/errors/error.html` (the `internal` location in
`qqdraw.conf`), so a rollout, a crash or a wedged container still gets the
product's own typography instead of nginx's default sheet. It keeps the
original status code and is never cached. To reinstall it after editing:

```bash
sudo install -D -m 644 docker/nginx/errors/error.html /etc/nginx/qqdraw/errors/error.html
sudo nginx -t && sudo systemctl reload nginx
```

Server layout:

```
/home/admin/qqdraw/
├── .env                  # runtime configuration (see .env.production.example)
├── docker-compose.yml    # from docker-compose.prod.yml — pull-only
├── deploy.sh             # from scripts/server/deploy.sh
└── deploy.log            # written by deploy.sh
```

## Releasing

```bash
./scripts/deployment.sh              # tag = git short SHA, build + push
./scripts/deployment.sh --deploy     # …then roll the server over SSH
./scripts/deployment.sh v1.2.0       # explicit tag
```

`--deploy` runs, over SSH:

```
ssh admin@your-server /home/admin/qqdraw/deploy.sh <tag>
```

which:

1. brings Postgres up and waits for `pg_isready`;
2. backs up `.env`;
3. pulls the pinned tag;
4. rewrites `APP_IMAGE_TAG` in `.env` (appending the line if it is missing, so a
   first rollout cannot silently keep the old image);
5. `docker compose up -d --no-build app` — which also re-runs the entrypoint's
   migrations;
6. waits for the container's health check (`GET /api/health`, up to 180s);
7. verifies the running tag, prunes old tags (keeping three), truncates
   `deploy.log`.

If you would rather not use `--deploy`, the same thing manually:

```bash
docker login registry.example.com          # once per machine
./scripts/deployment.sh                   # build + push
ssh admin@your-server /home/admin/qqdraw/deploy.sh $(git rev-parse --short HEAD)
```

## Rollback

Tags are immutable and the last three stay on the host:

```bash
ssh admin@your-server /home/admin/qqdraw/deploy.sh <previous-tag> --force
```

No migrations are undone. Every migration so far is additive, so the previous
image runs against the newer schema; if a release ever needs a destructive
change, it needs a second release to remove the old shape, not a rollback.

## Backups

Two pieces of state, both named volumes:

```bash
# The database
docker exec qqdraw-postgres pg_dump -U qqdraw qqdraw | gzip > qqdraw-$(date +%F).sql.gz

# Uploaded bytes (images referenced by boards)
docker run --rm -v qqdraw_qqdraw-files:/data -v "$PWD":/backup alpine \
  tar czf /backup/qqdraw-files-$(date +%F).tar.gz -C /data .
```

A shell on the host can reach the database at `127.0.0.1:5433` (see
`POSTGRES_HOST_PORT`); inside the container it is the usual `postgres:5432`.

### Using a Postgres that already exists

The compose file runs its own database. If instead this deployment should use a
Postgres already on the box (port 5433 and a database someone else manages),
delete the `postgres` service from `docker-compose.yml` on the server, drop the
`depends_on` block from `app`, and point `DATABASE_URL` at it the way a container
sees the host:

```bash
DATABASE_URL=postgres://qqdraw:<password>@host.docker.internal:5433/qqdraw
```

(on Linux, add `extra_hosts: ["host.docker.internal:host-gateway"]` to the `app`
service, or use the host's address on the docker bridge). Migrations still run
on boot, so the account in `DATABASE_URL` needs `CREATE` on that database.

The files volume is not optional: Postgres stores only `board_files` metadata
(path, size, mime type), so restoring a database without the blobs gives boards
that reference images nobody can render.

## Verifying a release

```bash
curl -fsS https://qqdraw.example.com/api/health          # {"ok":true,"uptime":…}
ssh admin@your-server 'docker logs --tail 30 qqdraw-app' # migrations + both services
```

What healthy looks like in the log:

```
[entrypoint] migrations applied
  qqdraw api   http://localhost:3001
  websocket    ws://localhost:3001/ws
```

Then, in a browser: open a board, confirm the canvas fades in already framed,
draw something, and watch a second tab see it. Sign-in, if Google is configured,
is a separate check — see the `redirect_uri_mismatch` row below.

## The administrator

`/admin` is a separate door from the product's accounts: a username and a
password seeded from the environment, not Google. Nothing is run by hand — the
API creates it on boot, after it confirms Postgres is reachable and before it
starts listening (`ensureDefaultAdmin`, called from `apps/server/src/index.ts`).
The entrypoint has applied migrations by then, so the table is always there.

```bash
# in /home/admin/qqdraw/.env
PLATFORM_ADMIN_USERNAME=admin
PLATFORM_ADMIN_PASSWORD=…        # 8-200 characters

docker compose up -d app         # env_file is read when the container is created
docker logs --tail 20 qqdraw-app # expect "platform admin   admin (created)"
```

Then sign in at `https://<host>/admin`. The `up -d` is load-bearing: the
container's environment comes from `env_file`, so editing `.env` without
recreating the container changes nothing, and a recreated one is the only place
the new values exist.

The seed is **create-only**. An existing row is left alone (`present`), so a
restart never overwrites a password that was changed after the first boot.
`PLATFORM_ADMIN_RESET_PASSWORD=1` is the deliberate exception: the next boot
rewrites the password and says `(reset)`. That is how a forgotten password is
recovered without a database prompt — and it has to be set back to `0` and the
container recreated afterwards, or every restart will keep rewriting the
password from `.env`.

Three things worth knowing before relying on it:

- **Both variables or neither.** A lone username or a lone password fails
  validation at boot, and the container crash-loops instead of serving the
  dashboard's "not configured" state.
- **A reset does not end sessions.** Browsers already signed in stay signed in
  until their session expires — 12 hours by default
  (`PLATFORM_ADMIN_SESSION_TTL_HOURS`).
- **The seeded account cannot be deleted while its variables are set**; the next
  boot creates it again. To hand the dashboard to other people, create their
  accounts at `/admin/admins` and either keep the seeded one as the break-glass
  login or move the variables to new credentials.

The same function backs the local script, which is usable inside the container
once it has been recreated with the variables in its environment:

```bash
docker compose exec app bun run --cwd apps/server admin:seed
```

If the seed fails — usually because migrations were not applied — the API stays
up: it logs `Could not seed the platform administrator…` and `/admin` renders
its "not configured" state until a restart succeeds.

## Bringing the agent up

Leaving both model keys blank is a supported deployment: the board works and the
agent is unavailable (the dock asks for a key rather than failing on every turn).
To enable it, in the server's `.env`:

```bash
TYPESAFE_API_KEY=…        # judgement: what a label means (System One)
AGENT_LLM_API_KEY=…       # planning: an OpenAI-compatible chat model
AGENT_PLANNER=llm         # optional; defaults to llm when a key is present
```

Platform settings (which account may use the agent, whether it is on at all) are
toggled in the `/admin` dashboard and stored in Postgres, not in `.env`.

## Troubleshooting

| Symptom                                                                            | Cause                                                              | Fix                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rollout fails at "not running", logs show `DATABASE_URL must be set in production` | `.env` missing or not next to `docker-compose.yml`                 | fix `DATABASE_URL`; the entrypoint retries Postgres, so this is a value problem, not a timing one                                                                                                             |
| `docker compose up` fails with `port is already allocated`                         | another stack on the box holds 5432, 3000 or 3001                  | move this stack instead of the other one: `POSTGRES_HOST_PORT=5433`, `APP_WEB_PORT`, `APP_API_PORT` in `.env`, then re-point the nginx `proxy_pass` lines                                                     |
| Logs show migration attempts then `failed after 30 attempts`                       | Postgres never came up, or the URL points at the wrong host        | `docker compose ps postgres`, then check the host is `postgres`, not `localhost`                                                                                                                              |
| Site loads but every board call 404s                                               | nginx is not proxying `/api/`                                      | check `location /api/` in `qqdraw.conf` and `nginx -t`                                                                                                                                                        |
| Board loads, then "reconnecting" forever                                           | `/ws` upgrade not proxied                                          | the `location = /ws` block needs `Upgrade`/`Connection` headers                                                                                                                                               |
| Sign-in fails with `redirect_uri_mismatch`                                         | the API built the callback from the request scheme                 | set `GOOGLE_REDIRECT_URI=https://<host>/api/auth/google/callback` — a TLS-terminating proxy hides the original scheme                                                                                         |
| Signed in, but the gallery is always empty                                         | the API call is not carrying the cookie                            | the web must call the same origin; check `NEXT_PUBLIC_API_URL` is the public origin and was baked at build time (`docker exec qqdraw-app grep -r "localhost:3001" apps/web/.next/static` should find nothing) |
| Images render as empty frames after a redeploy                                     | the files volume was not mounted                                   | `docker exec qqdraw-app ls /data/files`; check `qqdraw-files` in the compose file                                                                                                                             |
| `/admin` says "not configured" although `.env` has credentials                     | the container was not recreated after the edit, or the seed failed | `docker compose up -d --force-recreate app`, then look for the `platform admin` line in `docker logs qqdraw-app`                                                                                              |
| Health check never goes healthy but both services log fine                         | the API is not reachable on 3001 inside the container              | `docker exec qqdraw-app node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>console.log(r.status))"`                                                                                                   |
| Rollout says it deployed but the old version is running                            | `APP_IMAGE_TAG` was not updated                                    | the script verifies this and fails; look for `.env update failed` in `deploy.log`                                                                                                                             |

## Not covered here

- A CI pipeline. Releases are run from a developer machine on purpose: the
  canvas artifact depends on a fork checkout with its own toolchain, so the
  build machine is the only place with everything needed. Moving this to CI
  means moving that fork checkout there first.
- Multiple app replicas. Rooms live in memory in the API process, so two
  containers would be two disjoint sets of boards. Scaling out needs the room
  registry shared (Redis or similar) before the compose file gains a `replicas`
  key.
