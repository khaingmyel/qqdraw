# Security

This is the record of the security review of the codebase and what was
changed. It is written for the next person who touches auth, the realtime
socket, uploads, or the deployment files: each entry says what the risk was,
what the code does now, and what is still deliberately left alone.

The short version: every finding below is fixed except two noted as accepted,
and the remaining `bun audit` entries are dev-only or unreachable from input.

## Accounts and sign-in

### Dev sign-in could take over a Google account

`POST /api/auth/dev` created or reused a user by email. An account that had
signed in with Google is keyed by email too, so the dev route could hand its
session to anyone who typed that address.

Now:

- The route is refused when `NODE_ENV=production`, and production **throws at
  boot** if `DATABASE_URL` is missing rather than falling back to a default.
- `findOrCreateDevUser` reads the existing row and refuses when it has a
  `googleSub` (`DevSignInRefusedError` → 403 "That account signs in with
  Google."). The upsert also carries `where isNull(users.googleSub)` as a race
  guard.
- `AUTH_DEV_EMAILS` is an optional comma-separated allowlist; anything else is 403.
- Booting with the dev door open prints a warning.

### No ceiling on who can act

Boards, invites and mail all cost something (storage, a stranger's inbox, the
provider's reputation) and had no bound.

Now, per hour per account, in `platform/limits.ts` (fixed-window, self-pruning):

| Limit                   | Env                          | Default |
| ----------------------- | ---------------------------- | ------- |
| Boards created          | `BOARDS_PER_HOUR`            | 60      |
| Invites sent            | `INVITES_PER_HOUR`           | 30      |
| Invites per board       | `INVITES_PER_BOARD_PER_HOUR` | 20      |
| Mail sent (per process) | `MAIL_SENDS_PER_HOUR`        | 100     |

A refusal is a 429 carrying `retry-after`. The mail budget is checked in
`mail/index.ts`; when it refuses, the send is logged and the response still
returns the link to the owner, so the invite flow keeps working.

### Admin brute force and destructive races

The admin sign-in used a hard per-username lock, which is a self-service DoS
against the real admin: fail three times and the owner cannot get in. It is now
a delay (`signInDelayFor`: free for the first three failures, then 250 ms
doubling to a 4 s cap) with `retry-after` on the failure response.

`deletePlatformAdmin` is a single statement —
`delete … and (select count(*)) > 1 returning id` — so two concurrent deletes
cannot both pass a "more than one admin" check. It returns
`"deleted" | "missing" | "last-admin"`, mapped to 200 / 404 / 400.
`deleteAccount` collects the account's file shas before the cascade and calls
`removeBlobIfUnreferenced` after, so deleting an account no longer leaks blobs.

### The account's own controls

Deleting an account, exporting it, and ending every session were the operator's
job — the privacy page used to say there was no delete button. They are now
routes under `/api/account`, and each answers only for the session that called
it: no id is accepted from the request, so there is nothing to tamper with.

| Route                                   | What it does                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/account/export`               | JSON attachment: the account, every board it owns (scene, files as data URLs, comments, chat), and its memberships. `no-store`. |
| `POST /api/account/sign-out-everywhere` | `revokeAllSessions(user.id)`, then clears the cookie.                                                                           |
| `DELETE /api/account`                   | Drops the owned boards' live rooms, then `deleteAccount` (cascade + unreferenced blobs), then clears the cookie.                |

The account page also clears the cookie itself, because a `Set-Cookie` on the
API's reply to a Server Action never reaches the browser.

### New boards are private

`boards.visibility` and `platform_settings.default_board_visibility` default to
`private`, and a board created without an explicit visibility is private. The
migration changes defaults, not rows: existing boards are untouched, and an
administrator's stored setting still wins over the deployment default. The
public-link rule is unchanged once a board is made public.

## Invitations

### Addresses were readable by anyone holding the link

`GET /api/invites/:token` returned the invitee's full email to whoever had the
token, including someone the link was forwarded to.

Now the response carries a masked address (`newcomer@smoke.test` →
`n***@smoke.test`) and `forYou: boolean`, true when the session's address
matches the invite. The invitee page uses `forYou`; it never compares the
masked string.

### Email is not configured

No mail provider is set up (`RESEND_API_KEY` unset). The workaround is the one
the code already had, now documented: the invite link is logged to the server
console and returned in the create-invite response so the owner can pass it on
by hand. No mail is sent, so the mail-abuse surface does not exist in this
setup; when a provider is configured, the per-process budget above applies.

## Realtime socket

### Origin was not checked

A WebSocket upgrade from any origin with a valid session cookie was accepted.
The upgrade now requires the `Origin` header, when present, to be in
`env.allowedOrigins`; otherwise the socket is closed with 4403. An absent
`Origin` (a non-browser client) is still allowed, because it carries no ambient
cookie.

### No rate or size limits

`realtime/limits.ts` adds a `TokenBucket` (with `refund`) and a `SocketBudget`:
240 messages burst / 80 per second, 48 MB burst / 8 MB per second. The budget
is charged before parsing via `frameSize()`. Refusal replies with an `error`
frame, code `rate-limited`.

The room enforces two independent ceilings so a board cannot be grown without
limit: `maxBoardElements` (20 000) and `maxBoardSceneBytes` (16 MiB), both
configurable. `applyElements` returns `{accepted, rejected, dropped}`; an edit
or delete of an existing id is never dropped, so accounting cannot drift. A
board that already exceeds a bound when it loads is left alone — trimming
stored work on load is data loss, not a limit.

### A guest could claim an account's identity

Anonymous connections echoed any `userId` in `hello`, so a guest could take
another account's seat in the roster.

The server now assigns its own identity to guests: `guest:<socketId>`. A real
account id still wins when the socket is authenticated. `welcome.self` carries
a `guest: boolean`, and the client decides "is this a guest?" from that flag —
not from an id comparison. Join requests and `peers[]` see the namespaced id.
Two anonymous tabs are therefore distinct roster entries, where they used to
merge by claimed id; this is intentional.

### Element payloads

`parseSceneElement` rejects any element whose JSON exceeds `MAX_ELEMENT_BYTES`
(512 KiB). The cap is per element so a long `freedraw` stroke still passes; the
real bound is the per-board pair above. `parseSceneFile` requires an allowed
image MIME (`IMAGE_MIME_TYPES`) and lowercases it before storing.

## Web

`apps/web/next.config.ts` sets, on every response:

- `Content-Security-Policy: frame-ancestors 'self'`
- `X-Frame-Options: SAMEORIGIN`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy` (camera, microphone, geolocation off)
- `Strict-Transport-Security` in production only

## Secrets

Nothing tracked in this repository is a credential, and keeping it that way is
mechanical rather than a habit:

- `.gitignore` refuses `.env`, `.env.*` (only the two `*.example` files are
  re-included), `creds/`, and `/apps/server/.files/`, which is where uploaded
  board images land.
- `bun run secrets:check` runs gitleaks over every reachable commit, not the
  working tree. A secret added in one commit and deleted in the next is still
  published, and a deletion is not a fix.
- `.github/workflows/secrets.yml` runs that scan on every push and pull request,
  so a commit made with `--no-verify` is caught anyway.
- `.githooks/pre-commit` asks the same question of the staged diff. Install it
  once per clone with `bun run hooks:install`. It skips with a warning when
  gitleaks is absent, so a contributor without it is not blocked — CI is the
  gate, the hook is the courtesy.

The literals in `scripts/smoke.ts` and `scripts/admin-smoke.ts`
(`smoke-client-secret`, `smoke-admin-password`) are values the scratch server is
given, not credentials: they never authenticate anything that exists.

If a credential does land in history, rotate it first. Rewriting the history does
not unpublish what has already been fetched, mirrored or cloned.

## Operations

- `docker-compose.yml` publishes Postgres on `127.0.0.1:5432` only, not on all
  interfaces.
- Swagger (`/docs`) is a dev-only dynamic import and a devDependency. In
  production the route does not exist.
- Numeric env values go through `envNumber()` and throw at boot when out of
  range, instead of silently defaulting.

## Accepted risks

1. **Membership is an account-existence oracle.** `POST
/api/boards/:id/members` returns `"member"` for an existing account and
   `"invited"` for an unknown one. Auto-adding a known account and telling the
   owner it joined is the documented product behaviour (the smoke test asserts
   it). The invite quotas above bound how often it can be probed. To remove it,
   always create an invite link, return the uniform `invited` shape, and update
   the smoke assertion.
2. **`bun audit` still reports 10 entries.** They are in toolchain or dev
   dependencies (`@elysiajs/swagger > @scalar/types`, `eslint`,
   `eslint-config-next`) or in the Excalidraw fork's `mermaid-to-excalidraw`
   (`katex`). `nanoid` 3.3.x is outside the applicable advisory range; the
   vulnerable `nanoid@4` and `zod@3` entries are dev-only. Forcing them needs
   cross-major `overrides` (zod 3→4, nanoid 4→5, minimatch 10→11); if you do
   that, add one at a time and run `typecheck`, `test`, `build` and `smoke`
   after each.

## Verifying a change here

```
bun run typecheck
bun run test
bun run lint
bun run build
bun run smoke          # needs Postgres (docker compose up -d)
bun run admin:smoke
```
