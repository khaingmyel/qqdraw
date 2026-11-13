# From app to SaaS

qqdraw today is a single-tenant app: anyone who can reach it can list and edit
every board in the database. Turning it into a product — free to start, plans
later, Google sign-in — is mostly **one** piece of work done in the right order:
give people accounts, and make every board belong to one.

This file is the plan and the reasoning. It is written to be executed in phases,
each of which leaves the app working.

---

## 1. What is actually in the way

Four facts about the current code, in order of severity:

| Where | Today | Why it blocks SaaS |
| --- | --- | --- |
| `apps/server/src/routes/boards.ts` → `GET /api/boards` | Calls `listBoards()`, which selects **every row** | Every visitor sees every customer's boards. This is the whole tenancy problem. |
| `apps/server/src/db/schema.ts` | `boards`, `board_files` only — no users, no ownership | There is nobody to bill, and nothing to scope a query by. |
| `apps/server/src/realtime/ws.ts` (`handleHello`) | `session.userId = message.user.userId`, taken from the client | The wire is not trusted for *editing* (it is a shared canvas, by design), but it cannot be trusted for *identity* either. Once a name appears in a gallery or a plan limit is enforced, a client-asserted id is an impersonation hole. |
| `apps/web/src/lib/identity.ts` | Random id per **tab** in `sessionStorage` | Correct for presence (two tabs *are* two cursors) and wrong for accounts: it cannot survive a browser, let alone a device. |

The good news: none of this touches the canvas. `packages/shared` and the fork
stay as they are; the collab protocol already carries a display name, so an
account only has to decide what that name is.

---

## 2. The boundary we are drawing

Three rules, and everything else follows:

1. **An account owns boards. The gallery lists yours.**
   `boards.owner_id` + a session are enough. No teams, no orgs, no invitations.
2. **A link still lets people in.** The product's whole point is "send this board
   to someone". Opening `/b/<id>` stays open to signed-out visitors, who appear
   as `Guest a1b2` exactly as today. What requires sign-in is the *gallery* and
   *creating* boards.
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

### Phase 0 — Accounts and sessions (no Google yet)

The substrate. Testable on its own, before any OAuth credential exists.

- New tables: `users`, `sessions` (§4). `boards.owner_id`, nullable at first so
  existing boards survive.
- Opaque session cookie (`qqdraw_session`): 256-bit random token, stored as its
  SHA-256, `HttpOnly`, `Path=/`, `SameSite=Lax`, `Secure` in production, 30-day
  sliding expiry.
- An Elysia `auth` plugin that resolves cookie → session → user and exposes it
  on the context, plus a `requireUser` guard.
- A **dev-only** sign-in (`AUTH_DEV_BYPASS=1`, refused when
  `NODE_ENV=production`) so the app, `bun run smoke` and `bun run
  presence:check` can authenticate before Google credentials exist.

Done when: `curl` with the cookie sees "my" boards and without it sees none.

### Phase 1 — Google OAuth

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

### Phase 2 — The surfaces

- Home page: gallery scoped to the signed-in user; signed out, it is a sign-in
  page with "open a board by link".
- Board creation requires a session; opening an existing board does not.
- Presence uses the account name (and avatar in the chip) when signed in, and the
  per-tab guest identity otherwise. Keep `identity.ts` — it is what makes two
  tabs two cursors, and guests still need it.
- Board metadata routes (`PATCH`, `DELETE`) become owner-only. Scene writes stay
  open by link, which is the product decision in §2.2, not an oversight.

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
- Private boards (`board_members`) if "only people I invite" is wanted; today
  every board is link-accessible by design.
- Backups and a restore drill — the whole product is one JSONB column.

---

## 4. Data model

```sql
create table users (
  id            uuid primary key default gen_random_uuid(),
  google_sub    text not null unique,          -- subject id, stable forever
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

alter table boards add column owner_id uuid references users(id) on delete cascade;
create index boards_owner_idx on boards (owner_id);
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
2. Signed in → `session.userId` is the **account** id and the display name is
   the account's; ignore `hello.user`.
3. Guest → behave exactly as today (`hello.user`, per-tab id).

Nothing changes in `packages/shared`: `hello.user` still carries a name, which is
all presence needs. That keeps the protocol tests and the merge rules untouched.

---

## 7. Decisions needed before Phase 0 lands

| Decision | Recommendation |
| --- | --- |
| Sign-in required to create a board, open to join by link? | Yes — the alternative (account-less boards that get "claimed" later) needs a claim flow and a story for boards nobody claims. |
| Same-origin `/api` proxy in production? | Yes — it removes CORS, cross-site cookies and CSRF machinery in one move. |
| Google only, or email/password too? | Google only for now; the `users` table already allows adding a credential table later. |
| Free plan shape | One plan, no counter UI. Put the limits behind `assertCanCreateBoard` so pricing is a config change, not a schema change. |

## 8. Explicitly not now

Teams and roles UI, invitations, Stripe, usage metering, email/password,
avatars upload, private boards, SSO. Each has a natural home in the phases above
and none of them needs to exist to start charging later.
