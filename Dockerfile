# syntax=docker/dockerfile:1
#
# qqdraw in one image: the API (Bun + Elysia) and the web app (Next).
#
# Built on the developer's machine and pushed to the private registry by
# `scripts/deployment.sh`; the server only ever pulls it (see
# `docker-compose.prod.yml`). Nothing here needs to run on the server.
#
# One image rather than two because the two processes are one product and the
# web server reaches the API over loopback (API_URL=http://127.0.0.1:3001), which
# is also what makes the session cookie same-origin in production:
# https://app.example.com/ and /api on the same host, proxied by nginx.
#
# The Excalidraw fork is NOT built here. `vendor/excalidraw` is its own
# repository with its own yarn toolchain and a 3 GB working tree; the image takes
# the artifact it produced (`packages/canvas/dist`), and deployment.sh refuses to
# build without it.

# ---------------------------------------------------------------------------
# Build — install the workspace, compile the web app.
# ---------------------------------------------------------------------------
FROM oven/bun:1 AS build
WORKDIR /app

# Manifests first, so a dependency change is the only thing that busts this
# layer. Every workspace member has to be listed: `--frozen-lockfile` reads the
# lockfile, but the install still needs each package.json to place its deps.
COPY package.json bun.lock ./
COPY apps/web/package.json ./apps/web/
COPY apps/server/package.json ./apps/server/
COPY packages/shared/package.json ./packages/shared/
COPY packages/canvas/package.json ./packages/canvas/

# The install cache survives between builds. This matters more here than usual:
# the server is amd64 and the developer may not be, so every release runs this
# under emulation — and re-downloading the workspace on each one is minutes of
# CPU spent on nothing.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

COPY . .

# Browser-visible origins. `NEXT_PUBLIC_*` is inlined into the client bundle at
# build time and cannot be changed at runtime, which is why these are build
# arguments rather than runtime env: an image built with a loopback value is
# broken for every real browser, so deployment.sh refuses to build one.
#
# Analytics is the third one and is optional: empty ships no tag at all, no
# cookie and no consent banner, which is the default. A value cannot be added to
# a running image, so it belongs here with the origins rather than in the
# server's runtime env.
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_WS_URL
ARG NEXT_PUBLIC_GA_MEASUREMENT_ID=
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL
ENV NEXT_PUBLIC_GA_MEASUREMENT_ID=$NEXT_PUBLIC_GA_MEASUREMENT_ID
ENV NEXT_TELEMETRY_DISABLED=1

RUN --mount=type=cache,target=/app/apps/web/.next/cache \
    bun run --filter @qqdraw/web build

# Not part of the artifact, and the largest thing the build leaves behind.
RUN rm -rf apps/web/.next/cache

# ---------------------------------------------------------------------------
# Runtime — Node runs Next; Bun runs the API and the migration runner.
# ---------------------------------------------------------------------------
FROM node:22-slim AS runtime
WORKDIR /app

# Bun is not in node:*-slim, and two of the three entrypoint processes are Bun
# programs: the API runs TypeScript directly, and `drizzle-kit` migrates.
COPY --from=build /usr/local/bin/bun /usr/local/bin/bun

# The whole workspace, owned by the unprivileged user the base image ships, so
# the app can write its Next cache and the files volume it is given.
COPY --chown=node:node --from=build /app ./

# Uploaded bytes live here (see FILES_DIR); Postgres keeps only their metadata.
# A named volume is mounted over it, which inherits this directory's ownership.
RUN mkdir -p /data/files && chown node:node /data/files

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV FILES_DIR=/data/files

# Both are loopback ports: nginx on the host is the only thing that reaches
# them (`docker/nginx/qqdraw.conf`). 3000 web, 3001 API + /ws.
EXPOSE 3000 3001

# Container health is the API's own `/api/health`. The web server is useless
# without it, so one probe answers for both.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

USER node

# Migrations first, then both services; see docker/entrypoint.sh.
ENTRYPOINT ["/app/docker/entrypoint.sh"]
