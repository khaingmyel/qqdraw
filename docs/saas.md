# From app to SaaS

qqdraw today is a single-tenant app: anyone who can reach it can list and edit
every board in the database. Turning it into a product — free to start, plans
later, Google sign-in — is mostly **one** piece of work done in the right order:
give people accounts, and make every board belong to one.

This file is the plan and the reasoning. It is written to be executed in phases,
each of which leaves the app working.

> **Status:** Phase 0 (accounts and sessions) and Phase 1 (Google sign-in) are
> shipped. Phase 1 is code-complete but dormant until a Google Cloud OAuth
> client exists: without `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` the API
> reports `methods.google: false`, the button is not rendered and the routes
> return 404. §3.1 and §3.2 record the decisions taken while building, where
> they differ from the sketch below; the sketch is left intact because the
> reasoning still holds.

---

## 1. What is actually in the way

Four facts about the current code, in order of severity:

| Where                                                  | Today                                                         | Why it blocks SaaS                                                                                                                                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server/src/routes/boards.ts` → `GET /api/boards` | Calls `listBoards()`, which selects **every row**             | Every visitor sees every customer's boards. This is the whole tenancy problem.                                                                                                                                                         |
| `apps/server/src/db/schema.ts`                         | `boards`, `board_files` only — no users, no ownership         | There is nobody to bill, and nothing to scope a query by.                                                                                                                                                                              |
| `apps/server/src/realtime/ws.ts` (`handleHello`)       | `session.userId = message.user.userId`, taken from the client | The wire is not trusted for _editing_ (it is a shared canvas, by design), but it cannot be trusted for _identity_ either. Once a name appears in a gallery or a plan limit is enforced, a client-asserted id is an impersonation hole. |
| `apps/web/src/lib/identity.ts`                         | Random id per **tab** in `sessionStorage`                     | Correct for presence (two tabs _are_ two cursors) and wrong for accounts: it cannot survive a browser, let alone a device.                                                                                                             |

The good news: none of this touches the canvas. `packages/shared` and the fork
stay as they are; the collab protocol already carries a display name, so an
account only has to decide what that name is.

---

## 2. The boundary we are drawing

Three rules, and everything else follows:

1. **An account owns boards. The gallery lists yours.**
   `boards.owner_id` + a session are enough. No teams, no orgs, no invitations.
2. **A link lets people in — unless the board is private.** The product's whole
   point is "send this board to someone", so a board can be opened by its link:
   opening `/b/<id>` then stays open to signed-out visitors, who appear as `Guest
a1b2` exactly as today — except that on a public board a guest now **knocks**
   and the owner lets them in (see §6). New boards are **private** by default (a
   later change to this plan): only the owner and the accounts in
   `board_members` can open one until it is switched to **public**. What always
   requires sign-in is the _gallery_, _creating_ boards, and _changing_ a board's
   title or visibility.
3. **Identity comes from the session, never from the wire.** For signed-in
   users the server decides `userId` and `name` at the WebSocket handshake
   (cookie is sent with the upgrade). `hello.user` stays in the protocol for
   guests, but the server ignores it when a session is present.

Rule 3 is the one to be strict about. Everything else is recoverable; a trusted
client id is not.

---

## 3. Order of work

Auth first, because nothing else is possible without it. Billing is last, and
mostly a seam.

### Phase 0 — Accounts and sessions (no Google yet) — shipped

The substrate. Testable on its own, before any OAuth credential exists.

- New tables: `users`, `sessions` (§4). `boards.owner_id`, nullable at first so
  existing boards survive.
- Opaque session cookie (`qqdraw_session`): 256-bit random token, stored as its
  SHA-256, `HttpOnly`, `Path=/`, `SameSite=Lax`, `Secure` in production, fixed
  30-day expiry.
- An Elysia `auth` plugin that resolves cookie → session → user and exposes it
  on the context, plus a `requireUser` guard.
- A **dev-only** sign-in (`AUTH_DEV_BYPASS=1`, refused when
  `NODE_ENV=production`) so the app, `bun run smoke` and `bun run
presence:check` can authenticate before Google credentials exist.

Done when: `curl` with the cookie sees "my" boards and without it sees none.

#### 3.1 What Phase 0 actually built

The plan above survived contact almost unchanged. The differences worth
remembering:

- **`google_sub` exists now and is nullable.** Creating the column in Phase 1
  would have meant a second migration on the same table for no benefit, so
  `users.google_sub` is there from the start, `unique`, and `null` for accounts
  made by the dev sign-in. Postgres allows many nulls under one unique
  constraint, so Phase 1 simply fills it in.
- **The timeframe is a fixed 30 days, not sliding.** `SESSION_TTL_DAYS` sets it;
  the row carries `expires_at` and an expired session is deleted on lookup.
  Sliding expiry means writing to the database on every request, which is a
  cache problem in disguise. Rotation belongs with the hardening pass (Phase 4).
- **No Elysia plugin.** A `requireUser` guard adds indirection around a
  three-line lookup, so the routes call `sessionUser(request)` and branch. There
  are four such routes; the dev route and the WebSocket handshake use the same
  function, which is the property that matters.
- **The dev sign-in is gated twice.** `AUTH_DEV_BYPASS=1` _and_
  `NODE_ENV !== "production"`. When either fails the route returns **404**, not
  403: outside development it should not appear to exist. `GET /api/auth/me`
  reports `methods.dev` so the sign-in panel renders only real options, and
  Phase 1 adds `methods.google` with no client-side flag to keep in sync.
- **Signed-in tabs share one identity; guests do not.** The account id replaces
  the per-tab id at the WebSocket handshake, so two signed-in tabs of one browser
  are one roster entry but still two cursors (presence is keyed by socket).
  Guests keep `identity.ts` untouched — that is what makes two anonymous tabs two
  people, and the smoke test asserts both behaviours.
- **Board reads follow visibility.** `GET /api/boards/:id` and the scene writes
  over `/ws` are open for a **public** board — that is §2.2, and it is the one
  place a reviewer will ask "shouldn't this be private?" — while a **private**
  board answers the same uniform `404` to anyone who is not the owner or a
  member. The gallery, creation, rename and delete require a session and the
  owner regardless.
- **Server Components forward the cookie.** `serverApi()` in the web app reads
  the incoming `cookie` header; without it the gallery is empty server-side and
  full in the browser, which is a confusing bug to chase. It is the §5 caveat
  made real.

Billing has not started. `users.plan` exists and is `'free'`; `assertCanCreateBoard`
(§3, Phase 3) is still the one function to write when plans arrive.

### Phase 1 — Google OAuth — shipped, awaiting credentials

- Authorization Code + PKCE against Google, exchanged **server-side**; the
  browser never sees the client secret and never holds a token.
- `state` in a short-lived `HttpOnly` cookie; verified on callback; callback
  lives on the API origin so the code arrives by redirect, not by JS.
- Upsert on `google_sub` (the immutable subject id — not email, which can
  change), store email + name + avatar, then mint a session and redirect back to
  the board or the gallery.
- Wire format unchanged: presence already has a name and a colour.

Done when: sign in from the gallery, reload, still signed in; sign out clears
the row and the cookie.

#### 3.2 What Phase 1 actually built

- **One pending cookie holds both secrets.** `qqdraw_oauth` contains
  `state.verifier`: it is `HttpOnly`, `SameSite=Lax`, `Path=/`, and lives for ten
  minutes. The verifier never leaves this origin, so a code stolen out of a
  browser history is useless, and the state cannot be read by script.
- **The callback URL is derived from the request**, `new URL("/api/auth/google/
callback", request.url)`. Google compares it byte for byte, and the browser's
  host is the only value that is right by construction — `localhost:3001` in
  development, the web origin in production where `/api` is proxied.
  `GOOGLE_REDIRECT_URI` exists only for proxies that rewrite `Host`.
- **`prompt=select_account`.** The common case is two Google accounts on one
  machine; silently reusing the last one is the wrong default on a shared
  computer.
- **The profile comes from userinfo, not a decoded `id_token`.** The access
  token was just fetched from Google over TLS, so checking a JWT signature would
  re-prove what the transport already proved, and would add a key-rotation
  failure mode for nothing.
- **Email linking is gated on `email_verified`.** A dev-made row can be claimed
  by the Google identity that owns its email, but only when Google says the
  email is verified — otherwise an unverified claim would be an account
  takeover. Two different Google subjects on one email are refused, not merged.
  The `WHERE google_sub IS NULL` guard makes the link a compare-and-swap, so two
  callbacks racing cannot both win.
- **Failures land in the UI, never on a dead end.** Every rejection redirects to
  `/boards?auth=<reason>` (`denied`, `state`, `code`, `profile`, `unverified`,
  `email-in-use`, `google`); the wall reads it once, shows a sentence, and strips
  it from the URL so a reload does not repeat it.
- **Both routes 404 when unconfigured**, and `/api/auth/me` reports
  `methods.google`, so a server without credentials renders no Google button
  rather than one that cannot work. That is the same rule as the dev sign-in.

### Phase 2 — The surfaces — shipped

- The gallery lives at `/boards` (the marketing page took `/`): scoped to the
  signed-in user, and signed out it is an auth wall — one door, with the
  "a public link works without an account" route stated next to it.
- Board creation requires a session; opening a **public** existing board does
  not, and opening a **private** one requires being its owner or a member.
- Presence uses the account name (and avatar in the chip) when signed in, and the
  per-tab guest identity otherwise. Keep `identity.ts` — it is what makes two
  tabs two cursors, and guests still need it.
- Board metadata routes (`PATCH`, `DELETE`) become owner-only. Scene writes stay
  open by link for public boards, which is the product decision in §2.2, not an
  oversight.

### Phase 2.1 — Public and private boards — shipped

A board carries a `visibility` of `public` (default) or `private`, and the rule is
implemented once, in `boardForViewer` in the server's board service:

- **public** — anyone with the link; guests included, once the owner lets them in
  (a guest knocks, see §6). Signed-in visitors are still admitted directly.
- **private** — the owner, plus any account with a row in `board_members`. Every
  other viewer gets the same `404` as a board that does not exist, so the endpoint
  cannot be used to discover private boards.
- **Enforced at both doors.** The HTTP read and the WebSocket `hello` call the
  same function, and the client treats close codes `4401`, `4403` and `4404` as
  fatal instead of reconnecting forever.
- **Closing a board evicts the room.** A live room caches its own membership, so
  flipping a board to private also calls `roomRegistry.evictExcept`, which closes
  the sockets that are no longer allowed (`4403`). Guests who joined while the
  board was public cannot keep drawing until they happen to reconnect.
- **Adding someone by email does the right thing for that address.**
  `POST /api/boards/:id/members` grants access immediately when the address
  already has an account, and otherwise creates an invitation and sends it. A
  ban is never lifted implicitly: a blocked account gets `409` until the owner
  unblocks it. Authorization runs before the email lookup, so a member probing
  addresses gets `403` rather than a hint about who has an account.
- **An invitation is a link, and a link is a row.** `board_invites` stores a
  SHA-256 of a 256-bit token, one row per (board, email), so re-inviting replaces
  the link rather than stacking live ones. `/invite/<token>` shows the board and
  the address it was sent to; the token alone grants nothing, because accepting
  requires a session whose email matches. Accepting inserts the membership row
  and deletes the invite, so a link works once. The owner can revoke a pending
  invite from the same panel.
- **Mail is one function wide.** With `RESEND_API_KEY` set it posts to Resend;
  without it, the link is logged and returned to the owner in the create-invite
  response (the panel shows it with a copy button). A provider outage returns
  `delivered: false` and leaves the invitation valid, because the link — not the
  email — is the credential.
- **Sign-in returns you where you were going.** `/api/auth/google?next=/invite/x`
  carries the path in the short-lived OAuth cookie and redirects back to it after
  the exchange. Only a relative path on this origin is accepted; an absolute URL
  or `//host` falls back to `/boards`, so the route cannot be an open redirect.
- **Kick and ban are different acts.** `POST /api/boards/:id/kick` closes the
  person's live sockets and leaves their access alone (`4409`, which the client
  treats as final so the kick is visible rather than instantly undone by a
  reconnect). `POST /api/boards/:id/bans` writes `board_bans`, drops the
  membership row and evicts with `4403`. `boardForViewer` checks a ban **before**
  visibility, so a ban also holds on a public board — that is the whole point.
  Guests can be kicked but not banned, because a ban is keyed on an account id.
- **A closed tab leaves the room on screen too.** A fatal close (`4401`, `4403`,
  `4404`, `4409`) is a state of its own, not a network blip: the client stops
  retrying, clears the peer roster and the canvas cursors, and puts the same
  veiled card used at the door in front of the board, naming what happened
  (removed / refused / no access / gone) with the one action that makes sense.
  A detached tab that still looks live is worse than a plain "you were removed":
  it suggests the board is still shared and simply not updating.
- **One people surface.** The header's presence chips were folded into the Members
  panel: it merges the access list (owner only) with the live roster, marks who is
  online, and carries follow and the guest rename. The header keeps its space, and
  presence no longer has a second place to disagree with the member list.
- **A guest knocks.** The public link still reaches the board, but who comes in is
  the owner's call: a guest waits on a centred panel that shows the name they will
  join with (and lets them change it), while the owner sees "Waiting to join" in
  the Members panel with Deny / Let in. The queue is live-only — it lives with the
  guest's socket, not in the room, so an owner who arrives later still sees it.
  See §6 for the protocol.

On the board screen the owner gets a Public/Private toggle in the header, the
gallery shows a `private` chip, and members see the state as a static label rather
than a control. `Share` still copies the link on a private board, because that is
how the owner sends it to the people they invited.

### Phase 3 — The plan seam (no billing)

- `users.plan` with a single value, `'free'`.
- One function, `assertCanCreateBoard(user)`, called from the create route; a
  second limit for element/file counts belongs beside it, at the same seam.
- That is deliberately all. Stripe, trials, seat counting and usage meters all
  plug into a limit function that already exists and already returns a 402.

### Phase 4 — Hardening, before public sign-ups

- Rate limits on create/rename/login; origin check on cookie-authenticated
  mutations; session revocation list (it is a table, so "log out everywhere" is a
  delete).
- Account deletion: cascade boards, files, sessions, and drop live rooms.
- Backups and a restore drill — the whole product is one JSONB column.

---

## 4. Data model

```sql
create table users (
  id            uuid primary key default gen_random_uuid(),
  google_sub    text unique,                   -- null for dev-made accounts
  email         text not null unique,
  name          text not null,
  avatar_url    text,
  plan          text not null default 'free',
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz
);

create table sessions (
  id            text primary key,              -- sha256(cookie token), not the token
  user_id       uuid not null references users(id) on delete cascade,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  user_agent    text
);

create index sessions_user_id_idx on sessions (user_id);

alter table boards add column owner_id uuid references users(id) on delete cascade;
create index boards_owner_idx on boards (owner_id);

alter table boards add column visibility text not null default 'private'
  check (visibility in ('public', 'private'));  -- private since the default changed; see §2.2

-- An invitation is an account, not a link: a guest has no id to grant.
create table board_members (
  board_id    uuid not null references boards(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (board_id, user_id)
);

create index board_members_user_idx on board_members (user_id);

-- A ban outranks the link, so it is checked before visibility.
create table board_bans (
  board_id    uuid not null references boards(id) on delete cascade,
  user_id     uuid not null references users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (board_id, user_id)
);

create index board_bans_user_idx on board_bans (user_id);

-- One live link per (board, email); the token is stored as a hash.
create table board_invites (
  id          uuid primary key default gen_random_uuid(),
  board_id    uuid not null references boards(id) on delete cascade,
  email       text not null,
  token_hash  text not null unique,
  invited_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);

create unique index board_invites_board_email_idx on board_invites (board_id, email);
create index board_invites_board_idx on board_invites (board_id);
```

Two details that are easy to get wrong and expensive to fix later:

- **Store the hash, not the token.** A database leak must not be a login.
- **Key accounts on `google_sub`.** Emails are reassigned, renamed and shared
  between Workspace tenants; the subject id is not.

`owner_id` starts nullable because boards already exist. Backfill the ones worth
keeping to a seed account, then decide whether to make it `not null` in Phase 2
(the gallery query is `where owner_id = $1`, so nulls simply never appear).

---

## 5. Sessions, cookies and where the API lives

The session cookie is the one architectural constraint worth settling before
code is written.

Cookies are scoped by **host**, not port, so `localhost:3001` setting a cookie is
sent to `localhost:3000` — local development works with two origins. Production
usually does not: `app.example.com` calling `api.example.com` needs
`SameSite=None; Secure` (which then needs CSRF defence) or `Domain=.example.com`
(which quietly shares the cookie with every subdomain).

**Recommendation: serve the API under the web origin in production** —
`app.example.com/api/*` and `app.example.com/ws` proxied to Elysia. Then the
cookie is same-origin, `SameSite=Lax` is both correct and sufficient, there is
no CORS, and the WebSocket upgrade carries the cookie for free. Locally, keep
the two ports.

One consequence in the web app: Server Components currently call the API with
plain `fetch` (`apps/web/src/lib/api.ts`), which sends no cookies across
origins. The server-side client needs to forward the incoming `cookie` header —
`serverApi` gains a variant that takes the request's headers, and `page.tsx`
passes `(await headers()).get("cookie")`. Small, but it is the difference
between "the gallery works" and "the gallery is always empty in production".

## 6. WebSocket handshake

At upgrade time, on the same origin as the cookie:

1. Read `qqdraw_session` from the upgrade request; no session → guest.
2. Resolve access before joining the room: `boardForViewer(boardId, session
?.userId ?? null)`. No board → `error { code: "not-found" }` and close
   `4404`. A guest therefore cannot reach a private room even though the protocol
   still lets them say hello.
3. Signed in → `session.userId` is the **account** id and the display name is
   the account's; ignore `hello.user`.
4. Guest → **knock, not a seat.** On a public board the hello is queued as a
   `PendingJoin` keyed by the socket — held outside the Room, because a room is
   evicted as soon as nobody is inside it and the owner may arrive much later.
   The guest is answered with `join-pending` (the board, and the name it would
   join under) and the owner, if present, with `join-request`. While pending, a
   socket only gets an answer to `ping`: a knock cannot write to the board.
5. **The owner answers.** `approve` seats the guest through the same path as a
   signed-in hello, so they arrive as an ordinary member — snapshot, presence,
   cursor. `deny` answers `error { code: "join-denied" }` and closes `4403`,
   which the client treats as final. Both are re-checked server-side against the
   board's owner. The queue is handed to an owner who arrives late in
   `welcome.requests`, and a pending socket that goes away withdraws its own
   request (`join-request-gone`).

An account still walks straight in, and nothing changes in `packages/shared` for
it: `hello.user` still carries a name, which is all presence needs.

---

## 7. Decisions needed before Phase 0 lands

| Decision                                                  | Recommendation                                                                                                                |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Sign-in required to create a board, open to join by link? | Yes — the alternative (account-less boards that get "claimed" later) needs a claim flow and a story for boards nobody claims. |
| Same-origin `/api` proxy in production?                   | Yes — it removes CORS, cross-site cookies and CSRF machinery in one move.                                                     |
| Google only, or email/password too?                       | Google only for now; the `users` table already allows adding a credential table later.                                        |
| Free plan shape                                           | One plan, no counter UI. Put the limits behind `assertCanCreateBoard` so pricing is a config change, not a schema change.     |

## 8. Explicitly not now

Teams and roles UI, the emailed invitation flow, Stripe, usage metering,
email/password, avatars upload, SSO. Each has a natural home in the phases above
and none of them needs to exist to start charging later.
