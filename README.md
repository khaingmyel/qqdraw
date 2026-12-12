# qqdraw

A multiplayer mood board. Collect references, screenshots and scribbles on an
infinite canvas with other people, in realtime — and ask an agent to draw the
diagram, equation or graph you describe.

[![ci](https://github.com/khaingmyel/qqdraw/actions/workflows/ci.yml/badge.svg)](https://github.com/khaingmyel/qqdraw/actions/workflows/ci.yml)
[![secret scan](https://github.com/khaingmyel/qqdraw/actions/workflows/secrets.yml/badge.svg)](https://github.com/khaingmyel/qqdraw/actions/workflows/secrets.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-black.svg)](LICENSE)
[![release](https://img.shields.io/github/v/release/khaingmyel/qqdraw)](https://github.com/khaingmyel/qqdraw/releases)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

> **Status:** pre-1.0 and under active development. The REST/WebSocket protocol
> and the database schema may still change between releases — pin a commit or an
> image tag if you need stability.

**Contents** — [What you can do](#what-you-can-do) · [The editor](#the-editor) ·
[Quickstart](#quickstart) · [Front doors](#front-doors) · [Layout](#layout) ·
[How collaboration works](#how-collaboration-works) · [The minimap](#the-minimap) ·
[Comments and chat](#comments-and-chat) · [Canvas background](#canvas-background) ·
[Libraries](#libraries) · [Platform administration](#platform-administration) ·
[Scripts](#scripts) · [Environment](#environment) · [Deploying](#deploying) ·
[Not included (deliberately)](#not-included-deliberately) · [The canvas fork](#the-canvas-fork) ·
[Documentation](#documentation) · [FAQ](#faq) · [Support](#support) ·
[Contributing](#contributing) · [License](#license)

## Demo

![a board being drawn on while a guest opens the same link and draws too](docs/demo.gif)

_Recorded headless from the running app: a rectangle, an ellipse and an arrow,
then a guest opens the same link. Their cursor arrives with its own name and
colour, and their rectangle lands beside yours._

## What you can do

- **Draw together.** Every board is a live room. Cursors, selections and the
  tool you picked travel as you use them, and elements merge last-writer-wins on
  `version`, so two people can work in the same corner without either losing an
  edit.
- **Share one link.** A public board opens for anyone holding the URL. A private
  one — the default — is the owner plus the people invited by email, and an
  invitation is a single-use token bound to that address.
- **Ask for a drawing.** The dock in the corner takes a sentence — _draw a
  sequence diagram of a websocket handshake_, _plot y = 2 sin x + 1_, _solve
  2x + 3 = 11_ — and a supervisor plus up to five workers draw it on the board
  while you watch. See [docs/agent.md](docs/agent.md).
- **Talk where the work is.** Comments are pins on the canvas that stay put
  while you pan and zoom; chat carries everything that is not about one shape.
- **Find your way.** A minimap keeps the viewport honest on a board bigger than
  the window, and the library remembers the palette you reuse across boards.
- **Run it yourself.** One Bun monorepo, one Postgres, one Docker image. Sign in
  with Google, or with the development form while you build.

Built as a small, readable stack:

| Piece     | Choice                                                              |
| --------- | ------------------------------------------------------------------- |
| Runtime   | [Bun](https://bun.sh) 1.4 — workspaces, native TS, built-in test    |
| Frontend  | Next.js 16 (App Router, Turbopack, Cache Components), React 19      |
| Styling   | Tailwind CSS v4                                                     |
| Canvas    | our Excalidraw fork, `vendor/excalidraw`, branch `qqdraw` @ v0.18.1 |
| Backend   | [Elysia](https://elysiajs.com) 1.4 on `Bun.serve`, plus Swagger     |
| Database  | PostgreSQL 17 via Drizzle ORM                                       |
| Transport | native WebSockets (`/ws`)                                           |

We ship our own canvas: the Excalidraw repo is vendored in `vendor/excalidraw`
and built into `packages/canvas`, which the web app depends on. See
[docs/fork.md](docs/fork.md) for the workflow, decisions and merge runbook.

The interface — app shell and canvas chrome alike — follows one achromatic
design system: hairlines, paper/carbon surfaces, 4px controls. It is specified
in [docs/design-system.md](docs/design-system.md).

---

## The editor

The drawing surface is our fork of
[Excalidraw](https://github.com/excalidraw/excalidraw) at v0.18.1 — the editor
people already know, rather than a reimplementation. Two invariants are ours: a
remote update never enters your undo stack (`CaptureUpdateAction.NEVER`), and
elements arriving off the wire are reconciled rather than replaced
([docs/fork.md](docs/fork.md)).

On the canvas you get:

- rectangles, diamonds and ellipses; lines and arrows with binding and labels;
  freehand, text and images
- a library palette of reusable stamps, imported from `.excalidrawlib` files and
  remembered per browser ([Libraries](#libraries))
- grid, zoom and pan, undo and redo, multi-select, and keyboard shortcuts
- light and Carbon Dark — the scene is authored once, in light, and Carbon Dark
  is a layer over it rather than a second palette
  ([docs/design-system.md](docs/design-system.md))
- export as PNG, SVG — with the scene embedded, so the file reopens editable —
  or `.excalidraw` JSON

---

## Quickstart

You need **Bun 1.4** and either **Docker** (for the Postgres the compose file
brings up) or your own **PostgreSQL 14+**. The canvas is a separate fork
repository, so clone it into the gitignored `vendor/` once before the first
build:

```bash
git clone https://github.com/khaingmyel/excalidraw-qqdraw.git vendor/excalidraw
bun install            # install every workspace
cp .env.example .env    # only if you don't have one yet
bun run canvas:install  # the fork's own deps (yarn, isolated toolchain)
bun run canvas:build    # build the fork → packages/canvas
bun run db:up          # Postgres 17 in Docker (localhost:5432, qqdraw/qqdraw)
bun run db:migrate     # apply migrations
bun run dev            # API on :3001 and web on :3000
```

`canvas:install` / `canvas:build` are only needed on a fresh clone and after you
change fork source. If `vendor/excalidraw` is missing, see
[docs/fork.md](docs/fork.md) for the clone command.

Open http://localhost:3000 and sign in. `.env.example` sets `AUTH_DEV_BYPASS=1`,
so the development form accepts any address; set `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET` to use Google instead.

Create a board, then open the same link in a second tab — two tabs are two
collaborators, each with their own cursor, colour and name. Send the link to a
friend for the real thing.

Optional: `bun run db:studio` for Drizzle Studio, http://localhost:3001/docs for
the OpenAPI UI.

### Without Docker

Point `DATABASE_URL` at any Postgres 14+ instance, in the root `.env`:

```bash
createdb qqdraw
```

```dotenv
DATABASE_URL=postgres://localhost:5432/qqdraw
```

---

## Front doors

The web app's routes exist because a board is shareable, and because operating
the platform is a different job from using it:

| Route     | Who it is for   | What it is                                                            |
| --------- | --------------- | --------------------------------------------------------------------- |
| `/`       | anyone          | the landing page — public, static, no account needed to read it       |
| `/boards` | you             | your gallery; signed out, the auth wall                               |
| `/b/<id>` | link holders    | the board itself; open by link when public, members only when private |
| `/admin`  | platform admins | every account and board, behind a username and password               |

### The landing page

The page is written in the product's own design system rather than a marketing
skin bolted on: the same hairlines, the same mono instrumentation, the same
tokens, and colour only where the product spends it (collaborator identity).
The hero is the actual artefact — a board with cards, a selection, a minimap and
a toolbar, built from the same vocabulary the canvas uses, not a stock
screenshot.

[Lenis](https://github.com/darkroomengineering/lenis) smooths the wheel and
scrubs two sections:

- **Collaboration** — three cursors travel to the reference they are discussing
  and a selection appears around it.
- **Persistence** — a wire log fills in row by row, the way the scene actually
  flushes to Postgres.

Both are CSS driven by one custom property, `--p`, which
`components/landing/smooth-scroll.tsx` writes once per frame from each
`[data-scene]`'s position. Transforms and opacity only, one rAF loop, no React
render per frame. `--p` defaults to `1`, so without JavaScript — and under
`prefers-reduced-motion` — the page is complete and still, with no Lenis at all.

Everything else is [Motion](https://motion.dev), through
`components/landing/reveal.tsx`: the hero board assembles on load (cards land,
the selection is made, then the cursors arrive and keep drifting while the board
is on screen), headline lines slide out of their clip, section rules draw in,
and copy rises into place once as it enters the viewport. `MotionConfig
reducedMotion="user"` drops the transforms, and a `<noscript>` style forces every
`[data-reveal]` element visible when JavaScript never runs.

`bun run landing:check` drives it in Chromium: no sideways scroll at 1440, 1024,
768 and 390; the board's cards stay inside their frame; the hero fits the first
screen; Lenis attaches and detaches across a client-side navigation; both scenes
reach the end of their scrub; the log fills in order; and the reduced-motion
path leaves everything visible with nothing attached.

---

## Layout

```
apps/
  web/                  Next.js app
    src/app/            routes: landing (/), boards (/boards), board (/b/[id]), admin (panel)
    src/components/
      board/            canvas stage, header, presence bar
      gallery/          board grid, create form
      auth/             auth wall, account menu, sign-out
      admin/            sign in, sidebar, stats, paginated tables, administrators
      landing/          Lenis driver, board mock, the two scroll scenes
    src/lib/
      api.ts            typed client for the Elysia API
      server-api.ts     same client, forwarding the request cookie (RSC)
      session.ts        cached "who am I" for Server Components
      admin-session.ts  cached "which administrator" for the dashboard
      admin-data.ts     cached overview counts (sidebar badges + overview)
      admin-href.ts     dashboard list URLs (filter + page, canonical first page)
      admin-params.ts   searchParams readers for the section pages
      identity.ts       per-tab identity (sessionStorage) + remembered name
      library-storage.ts  the library palette, remembered per browser
      collab/           WebSocket connection + React hook
  server/               Elysia API + realtime
    src/routes/         HTTP routes (Elysia `t` validation, Swagger metadata)
    src/auth/           session cookie, hashing, Google OAuth (PKCE)
    src/admin/          platform-admin auth, seed and dashboard queries
    src/platform/       platform settings and the agent allow-list (shared reads)
    src/boards/         Drizzle queries
    src/realtime/       rooms (in-memory authority) + `/ws` handler
    src/db/             Drizzle schema and client
    drizzle/            generated SQL migrations
    scripts/smoke.ts    end-to-end API + protocol test
    scripts/admin-smoke.ts  end-to-end platform-administration test
packages/
  shared/               protocol types, validation, merge rules — used by both
  canvas/               generated: our fork's build artifact + manifest (do not edit)
scripts/
  canvas.ts             fork build → packages/canvas bridge (build + watch)
  landing-check.ts      real browser: layout, Lenis, both scroll scenes
  deployment.sh         build the image, push to the registry, roll the server
docker/
  entrypoint.sh         migrations, then the API and the web app
  nginx/qqdraw.conf     the host's TLS site: / → web, /api and /ws → API
docs/
  agent.md, prompting.md, labelling.md  the agent, how to ask, how to label
  blackboard.md         recognised sketches, geometry and graphs (the plan)
  demo.gif              the recording in this README
  design-system.md      tokens, typography, components, implementation map
  deploy.md             the deployment: topology, first setup, releases, rollback
  fork.md               fork operations, decisions, merge runbook
  security.md           the security review
  saas.md               accounts, ownership and the plan seam (the SaaS plan)
vendor/
  excalidraw/           our fork (its own git repo and yarn toolchain)
```

The `shared` package is the contract between the two apps: one definition of
every wire message, plus the reconciliation helpers. Both sides import its
TypeScript source directly (Bun and Turbopack compile workspace packages).

---

## How collaboration works

A board's `visibility` decides who gets in. **Private** — the default — means
the owner plus the accounts in `board_members`; everyone else gets the same `404`
a missing board gets. **Public** is open to anyone with the link, guests
included. The owner manages access from the `Members` button in the board
header: add someone by email and they either join immediately (they already have
an account) or receive an invitation link.

The link opens `/invite/<token>`, which names the board and the address it was
sent to and asks for the matching account — the token alone grants nothing, and
accepting consumes it. Mail goes through Resend when `RESEND_API_KEY` is set;
without it the link is logged and shown to the owner to pass on, which is how the
flow works in development.

The same panel is the board's whole people surface, which is why the header no
longer carries separate presence chips: it merges the access list with the live
room, marks who is online, and carries follow (and the guest rename). The owner
can **kick** someone from the session — a disconnect, they may rejoin — **ban**
their account, which revokes access and outranks a public link, and unblock them
again. Guests can be kicked but not banned: a ban is keyed on an account.

The rule lives in one place per side: `boardForViewer` on the server, called
by both `GET /api/boards/:id` and the WebSocket `hello`, and the client treats the
`4401`/`4403`/`4404`/`4409` close codes as final rather than retrying.

Excalidraw elements already carry what a last-writer-wins merge needs:
`version` (monotonic), `versionNonce` (random tie-breaker), `index` (fractional
z-order) and `isDeleted` (tombstones). qqdraw uses that instead of a CRDT.

```mermaid
sequenceDiagram
  participant A as Alice (browser)
  participant S as Elysia room
  participant B as Bob (browser)

  A->>S: hello { boardId, user }
  S->>A: welcome { elements, files, peers, presence }
  B->>S: hello { boardId, user }
  S-->>A: peer-joined
  S->>B: welcome {…}

  Note over A: draws / moves an element
  A->>S: elements [patch]
  Note over S: merge (version, then lowest nonce)
  S-->>B: elements [accepted]
  S->>A: elements [rejected winners] (only if A lost)
```

**Writing.** Every editor update is diffed against the signatures the client
believes the server holds (`id → "version:nonce"`), so only changed elements are
sent, coalesced into ~40 ms batches.

**Renaming.** Only the owner can rename a board, and the write is an HTTP `PATCH`
to Postgres. A room that is already loaded is told too (`board-title`), so the
header of everyone inside updates without a reload, and a late joiner receives
the current name in `welcome`. Closing a board needs no message: it evicts the
people who may no longer see it.

**Merging.** The room keeps the authoritative element map in memory and accepts
an incoming element only if it is newer. Accepted changes are relayed to
everyone else; rejected ones are echoed back to their author so their optimistic
local edit snaps to the winner — otherwise a losing client would silently
diverge.

**Applying.** Remote patches go through Excalidraw's own `reconcileElements`
(which also protects whatever you are actively editing), with
`CaptureUpdateAction.NEVER` so remote edits never enter your undo stack. Winners
are recorded as "already synced" before `updateScene`, which is what stops echo
loops without a suppress-broadcast flag.

**Presence.** Pointer positions, button state and selection are sent at most
every 40 ms and written into `appState.collaborators`, so Excalidraw draws the
native cursor, selection box and name label. Each collaborator carries the
`background`/`stroke` pair from `presenceColorForId`, so a person's cursor is the
same colour as their chip in the header. No custom cursor maths.

The armed tool travels in the same message (`pointer.tool`), and the cursor is
drawn as that tool: arrow for selection, I-beam for text, a marker for freedraw,
the shape they are about to draw otherwise. It is a separate send because the
tool changes without the pointer moving — press `R` and everyone's view of your
cursor changes. Unknown tools fall back to the arrow, so a peer on an older build
is never a broken cursor. The glyphs are the fork's (`qqdraw/cursors.ts`, see
[`design-system.md`](./docs/design-system.md) §6).

Presence is **keyed by connection, not by user**: the map the server keeps, the
snapshot in `welcome` and the collaborator map handed to Excalidraw all use the
WebSocket id (Excalidraw's `SocketId`), with the user id carried alongside.
That distinction is load-bearing. Two tabs of one browser share a user id, so
keying presence by user would collapse them into a single cursor and make each
tab filter the other one out as "self" — the original "I don't see cursors" bug.
The colour still comes from the user id, so a person's tabs share one identity
colour, and `peer-left` names the socket that left, so a closed tab's cursor
disappears without evicting a person who is still present elsewhere.

**Identity.** Signed in, the server decides who you are: the session cookie is
read during the WebSocket upgrade, so `hello.user` is ignored and the account's
id and name win. Signed out, you keep one anonymous id per **tab**
(`sessionStorage`), with the name you last chose remembered in `localStorage` and
seeded into new tabs — so two guest tabs are two people, and a reload is not.
Both paths use the same wire protocol; `identity.ts` still supplies guest ids.

**Painting.** Presence is coalesced onto a frame so a burst of pointer moves
costs one `updateScene`. A frame alone is not enough: a hidden tab never gets
one, and a frame callback requested while hidden can be dropped for good, which
used to leave the coalescing guard set and freeze remote cursors until a reload
(the natural two-tab test — opening the second tab hides the first). Each update
therefore also arms a short timer fallback, and `visibilitychange` re-applies the
current collaborators on return, so a tab that is looked at again is never stale.

**Motion.** Packets arrive ~25 times a second, which is enough to know where a
peer is but not enough to look continuous. A packet is therefore treated as a
_target_, and the drawn state walks toward it on every animation frame.

Two copies of the same idea, because the two payloads are applied differently:

| What moves               | Where it is eased                                            | Time constant |
| ------------------------ | ------------------------------------------------------------ | ------------- |
| Remote cursors           | `InteractiveCanvas.tsx` in the fork (render-time)            | 70 ms         |
| Remote element geometry  | `apps/web/src/lib/collab/element-motion.ts` (scene writes)   | 70 ms         |
| Remote viewport (follow) | `apps/web/src/lib/collab/viewport-motion.ts` (scroll writes) | 70 ms         |

Cursors are pure render state, so the fork eases them without touching the
scene. Element geometry is scene state, so the easing has to write through
`updateScene`; that is why it lives in the app, next to the code that already
owns remote writes. Only `x`/`y`/`width`/`height` animate — version and identity
are applied the instant a packet arrives — so an eased position can never look
like a local edit and be re-broadcast (the check asserts `sent.elements` stays
0). Both snap on teleports and on first sight, and both work in scene
coordinates, so local panning and zooming never pull anything off its target.

Measured in a real browser at the real cadence (40 ms / 24 px per packet):

|                          | frames that moved | distinct positions | median step | max step |
| ------------------------ | ----------------- | ------------------ | ----------- | -------- |
| drawing packets directly | 34 %              | 24                 | 0 px        | 24 px    |
| eased                    | 100 %             | 69                 | 9 px        | 14 px    |

`bun run presence:check` proves all of this in a real browser: it drives two
Chromium tabs against a running board and asserts distinct identities, presence
in the header, pixels actually painted on the interactive canvas, that the
cursor and a dragged element move in small per-frame steps rather than jumping
between packets, that picking a tool in one tab reaches the other, that
following somebody adopts and tracks their viewport without stepping, that a
library item inserted in one tab is drawn by a tab that has no library, and that
the watcher re-broadcasts nothing.

**Follow mode.** Clicking someone's chip in the header — or their avatar in the
canvas's own user list — mirrors their view. The canvas only owns the _state_
(`appState.userToFollow` plus the "Following …" badge), so on its own it does
nothing but draw that badge. qqdraw relays the rest:

```mermaid
sequenceDiagram
  participant A as Follower
  participant S as room
  participant B as Followed

  A->>S: follow { target, action: "follow" }
  S-->>B: follow { from: A, target }
  Note over B: somebody is watching, so push what I can see
  B->>S: viewport { bounds }
  S-->>A: viewport { from: B, bounds }
  Note over A: ease the scroll toward it
```

- Follow state is per **connection**, not per person: you follow a cursor, and a
  person may have several. An unfollow names the connection, so the right peer
  stops pushing.
- The followed tab pushes only while it has followers, and only when it scrolls
  or zooms, so a board nobody follows costs the wire nothing.
- The follower eases its scroll toward each push instead of snapping to it. Zoom
  is applied directly, because scroll units scale with it. Panning yourself
  unfollows (the canvas does that), and stopping a follow mid-glide stops the
  glide.
- Cross-follow is ignored in the direction where the person you follow is also
  following you, so two canvases cannot chase each other.

Measured in the harness with pushes every 60 ms and 150 scene px apart (the
follower sampled on every animation frame):

| Follower's scroll, per frame | Applying each push | Eased |
| ---------------------------- | ------------------ | ----- |
| distinct positions (of 67)   | 13                 | 48    |
| frames that did not move     | 82 %               | 21 %  |
| largest single step          | 12.6 map px        | 4.8   |

**Images.** Binary files are sent once per file id and replayed to late joiners in
the welcome payload; reconnects re-send only files the server is not known to
have. The bytes are not in Postgres: `board_files` keeps the metadata, and the
bytes are a content-addressed blob under `FILES_DIR` (`apps/server/.files` by
default), named by their SHA-256. Two uploads of the same picture cost one file.

Three things bound what a board keeps. The browser shrinks an image before it is
sent (2048 px longest edge, WebP, unless it is cropped or already small), so a
phone photo costs kilobytes rather than megabytes. Each board has a total ceiling
(`MAX_BOARD_FILE_BYTES`, 100 MB by default); a file that would cross it is refused
and its author is told. And storage follows the canvas: when a room is evicted,
the files no element points at are dropped, row and blob together, and
`bun run --cwd apps/server repair:files` does the same for boards nobody has
opened.

**Persistence.** Elements are flushed to `boards.elements` (jsonb) about 1.5 s
after the last edit, on room eviction, and on SIGINT/SIGTERM. Rooms live in
memory while someone is connected and are rebuilt from Postgres afterwards.

---

## The minimap

A board larger than your window needs a way to see where you are without
zooming out. The minimap is the bottom-right panel: muted element blocks, and the
viewport as the only ink on it. Drag or arrow-key it to move the viewport; the
toggle below it hides it, and the choice is remembered per browser
(`localStorage`, not on the board — whether you like the minimap open is about
your screen, not the drawing, and one person's layout should not change what
everybody else sees).

It is **app chrome**, not a fork change: everything it needs is public API
(`getSceneElements`, `getAppState().scrollX/scrollY/zoom`) and one write
(`updateScene({ appState: { scrollX, scrollY } })`). `apps/web/src/lib/
board-overview.ts` holds the pure geometry — union, pad, fit, map↔scene — and
`apps/web/src/components/board/board-minimap.tsx` only draws.

The viewport rectangle is computed from the inverse of the canvas's own
transform (`viewport = (scene + scroll) * zoom + offset`), so it cannot drift
from what is on screen. Updates are pushed from the stage (on local change, on
remote apply, and on scroll/zoom) coalesced onto a frame with the same timer
fallback presence uses, and **only while the panel is open** — a closed minimap
costs the canvas nothing.

`bun run presence:check` covers it in the browser: it asserts the panel clears
all three of Excalidraw's own corners, that a click up-and-right moves the
viewport that way, that the toggle closes and reopens it, and that the choice
survives a reload.

---

## Comments and chat

Two ways to talk on a board, because they answer different questions.
**Comments** are pins on the canvas, the way Figma comments are: leave one on the
thing you mean, and it stays there while the board is panned and zoomed.
**Chat** is board-wide, for the things that are not about a shape.

A comment stores its **scene** position, not a screen position, so the pin is
attached to the drawing rather than to a viewport. The overlay reads the stage's
public viewport (`scrollX/scrollY/zoom/offset`) through
`subscribeViewport` and projects each pin into the same pixels Excalidraw draws
in, so it cannot drift from the canvas. Clicking a pin opens its thread; a reply
is a row with a `parent_id`, so a thread is one flat list and resolving it is a
property of the root. Resolved threads stay on the board, dimmed, so dealt-with
work is still readable.

Both are durable. The room holds them in memory for `welcome` and writes each
one through the moment it changes (`board_comments`, `board_chat_messages`), so a
late join reads the back-log instead of watching it restart. The wire adds
`comment`, `comment-resolve`, `comment-delete`, `chat` from the client and
`comment`, `comments-deleted`, `chat` from the server; bodies are normalised and
length-capped at the protocol layer, and the server stamps the author (the
connection, never the frame) and the time. Only the author or the board's owner
may delete a comment.

Chat is written through without a retention window, so a board worked on for
weeks has more lines than one `welcome` should carry. The room therefore holds
the newest `MAX_CHAT_HISTORY` (300) lines and says `chatHasOlder` when Postgres
has more; the panel then asks for pages with `chat-history`, carrying the oldest
line it holds as a cursor (`createdAt` _and_ `id` — a busy board can write twice
in a millisecond). Pages are 50 lines, read **keyset**, not by offset: the
conversation keeps growing while it is being read, and an offset would shift
under the reader and repeat or skip a line. That makes the history exactly as
long as the rows in the table; prune the table if a board should stop keeping
its old talk.

---

## Canvas background

The hamburger menu's **Canvas grid** control, directly under **Canvas
background**, picks what sits behind the scene: **Plain** (bare paper), **Dots**
(the gallery's dot texture) or **Grid** (upstream's dashed rules). All three are
achromatic and deliberately quiet — the background is never louder than the
work on it.

**Dots are the same paper as the home page.** The gallery paints its board grid
with `.grid-surface` in `apps/web/src/app/globals.css` — a 24px tile with a 1px
`gridDot` disc — and the canvas reproduces that tile exactly, rather than
upstream's 20px rules lattice or a heavier, emphasised dot grid. That is why the
dot pitch is a constant: `gridSize` is the _snapping_ lattice the rules follow,
and the texture should not move when it changes.

Like the minimap, this is a per-browser preference: `localStorage` key
`qqdraw-canvas-grid-v1`, never sent to the server and never stored on the board.
One person's taste in texture should not change what everybody else sees. The
stored value is `{ enabled, style }`, so choosing Plain and later pressing
<kbd>Ctrl</kbd>+<kbd>'</kbd> returns to the lattice you had rather than reverting
to rules.

This one **is** a fork change, because the pattern is drawn into the static
canvas:

- `vendor/excalidraw/packages/excalidraw/qqdraw/canvas-grid.ts` holds the
  tokens (`gridLine` `#EAEAE6`, `gridDot` `#D6D6D1`), the 24px dot pitch and the
  mapping between the three-way choice and app state.
- `renderer/staticScene.ts` keeps upstream's dashed rules (recoloured) and adds
  a dot branch: the whole lattice goes into one path and one fill (thousands of
  arcs, so filling per dot would cost far more than the two composites rules
  need), radii divide by zoom so the texture is constant on screen, and the
  lattice is dropped below an 8px on-screen pitch, where it would read as a grey
  wash. Dot centres are rounded to whole scene units: a 2px disc centred between
  pixels smears into four half-covered ones instead of the gallery's crisp dot.
  The radius is 1.25 rather than the gallery's 1 because canvas antialiasing of a
  2px disc only fills ~half of each pixel; 1.25 is the smallest value that
  saturates the same 2×2 block the CSS gradient paints, so both surfaces read at
  the same weight.
- App state gains `gridStyle: "lines" | "dots"` beside `gridModeEnabled`, so the
  `gridMode` shortcut keeps working on its own. It is `{ browser: true, export:
false, server: false }`: a viewer preference, not scene content.

Only light-mode values exist; Carbon Dark inverts the canvas with a CSS filter,
so the lattice inverts with the paper.

`bun run presence:check` drives the real menu in an empty board and counts
non-paper pixels on the static canvas: Plain paints 0, Dots paints a few thousand
(2×2 blocks on a 24px pitch), rules paint an order of magnitude more — and after
a reload both the pixels and the checked option come back the way they were left.

---

## Libraries

A library is a set of reusable stamps — arrows, icons, whole diagrams — exported
as a `.excalidrawlib` file. Excalidraw's own library panel is available as-is:
the **Library** button (a book icon) in the top-right of the canvas, then **Open**
in the panel's `⋯` menu to pick a file. The import merges into your sidebar and
is remembered per browser (`localStorage` key `qqdraw-library-v1`). Re-importing
the same file is idempotent — the same stamps collapse instead of stacking, and a
palette that already accumulated copies collapses the next time it is loaded.

Upstream leaves library persistence to the host app (`useHandleLibrary` in
`data/library.ts`), so before this the palette only lived until the next reload.
`apps/web/src/lib/library-storage.ts` is handed to the canvas as
`initialData.libraryItems` and `onLibraryChange`. The one fork change is import
identity: `isUniqueItem` compares element ids rather than `versionNonce`, because
restoring a library item rewrites the nonce for files whose elements predate
fractional indices, which made every re-import stack another duplicate.

**The library is yours alone; what you insert is everybody's.** That is the whole
answer to "how does it show up for people who don't have the file":

- The `.excalidrawlib` never reaches the server. It is not in Postgres, not in a
  wire message and not in the board row — it only fills the importing browser's
  palette.
- Clicking an item **copies** its elements into the scene under fresh ids
  (`duplicateElements(…, { randomizeSeed: true })` in the fork's
  `LibraryMenuItems.tsx`, then again inside `addElementsFromPasteOrLibrary`), so
  what leaves your canvas is an ordinary `elements` packet.
- Everyone else reconciles and draws it exactly like anything else you drew.
  They never need the library, and deleting the palette later changes nothing on
  the board.

Images cannot be in a library at all — upstream's `LIBRARY_DISABLED_TYPES` covers
`image`, `iframe` and `embeddable`, and `serializeLibraryAsJSON` writes no `files`
map — so there is no binary payload that could be missing on another person's
screen, and nothing in the library path touches the file pipeline
(`sendMissingFiles` / `board_files`).

`bun run presence:check` covers it end to end: it seeds a palette in one tab,
asserts the item shows up there and is migrated and written back in the v2 shape,
asserts the _other_ tab still has no library, inserts the item, and then asserts
that the tab without the library draws the result.

A **shared** library per board — import once, everyone gets the palette — is a
different feature with a different home: a server table plus a message type in
`packages/shared`. Nothing above needs it, and it would change the model from
"my stamps" to "this board's stamps", so it is deliberately not included.

---

## Platform administration

`/admin` is a separate door from the product's accounts: an administrator signs
in with a username and password, not Google, and sees every account and board
rather than a gallery. It is not linked from any public page.

The default administrator is configured in the root `.env`:

```bash
PLATFORM_ADMIN_USERNAME=admin
PLATFORM_ADMIN_PASSWORD=change-me-please
```

The API creates that account on boot, and `bun run admin:seed` does the same on
demand. It is create-only: a restart never overwrites a password that was
changed afterwards. Set `PLATFORM_ADMIN_RESET_PASSWORD=1` to force the
environment password back on the next boot or seed. The two variables are
required together, the username is case-insensitive, and the password must be
at least 8 characters.

From the dashboard an administrator can:

- read platform counts on the overview: accounts, boards, the public/private
  split, members, pending invitations, files, live sessions and administrators;
- move between **Overview**, **Analytics**, **Accounts**, **Boards**,
  **Administrators** and **Settings** in the sidebar, which carries the live
  totals;
- search accounts and delete one, which cascades its boards, files and sessions;
- search boards by title or owner, filter them public/private, delete one, or flip
  its visibility (making it private also evicts the live room, as the owner's own
  toggle does);
- add and remove other administrators, with the last administrator and the
  account you are signed in as protected.

**Settings** carries the platform-wide switches, written to a single
`platform_settings` row (`id = 'global'`):

- **Artificial intelligence** — one global switch. When it is off the agent
  refuses every ask server-side (the WebSocket `ask` handler answers
  `ai-disabled`), and the board stops offering the dock. It is authoritative:
  hiding the dock is only the matching UX, never the enforcement.
- **Who may use it** — `everyone`, or `whitelist` with an allow-list in
  `platform_ai_whitelist`. The list is edited by account email, newest first;
  adding is idempotent and the address must already have an account (it appears
  after the first sign-in). A signed-in account that is not listed is refused at
  `ask` (`ai-not-allowed`) and never sees the dock. Guests are told to sign in
  instead, so the dock stays as the way in.
- **Default board visibility** — what a newly created board starts as (`private`
  unless an administrator changes it). Existing boards keep the visibility they
  have.
- **Boards per account** — `0` (the default) means unlimited, so the free product
  is unchanged; a positive cap refuses new boards with a `403`.

Settings reads are deliberately uncached: flipping the AI switch or removing a
whitelisted account applies to the next ask, with no restart. Every settings
route requires an administrator session, and the allow-list endpoints resolve
the email to a real `users` row rather than trusting a known id.

**Analytics** derives every figure from the rows the product already writes — no
separate analytics store and no client beacons. It takes an inclusive `from`/`to`
day range (`?from=2026-01-01&to=2026-01-31`), defaulting to the last 30 days,
swapping a reversed range, ignoring malformed dates and capping the span at 366
days. It shows new accounts, new boards, sign-ins and unique sign-ins against the
previous window of equal length, and charts daily accounts and boards with days
pinned to UTC. A second block is a snapshot rather than a window: boards with
content versus empty, average items per board, average boards per account,
pending invitations and live sessions, followed by the busiest owners and the
largest boards. The daily series is built in SQL with `generate_series`, so every
range has one row per day even when nothing happened, and the chart carries a
visually hidden table with the same numbers.

The two large lists are paginated in SQL, not the browser: 25 rows per page,
100 maximum per request, with the count taken under the same filter. Search,
filter and page live in the URL (`?q=…&page=2&visibility=private`), so a view is
shareable and works without JavaScript. A page past the end — a stale link, or
the last row on the last page just deleted — redirects to the last real page.

Administrator sessions are a separate table and a separate `HttpOnly` cookie
(`qqdraw_admin_session`), hashed at rest like user sessions and expiring after
`PLATFORM_ADMIN_SESSION_TTL_HOURS` (default 12). Passwords are argon2id through
`Bun.password`. Sign-in failures are throttled in memory per username (8 tries
per 15 minutes); that limit is per-process, so move it to Redis alongside the
room bus if the API is ever replicated.

Administrators are not `users` rows, so an admin session can never open a
gallery and deleting a board account can never delete an administrator.

---

## Scripts

| Command                  | What it does                                        |
| ------------------------ | --------------------------------------------------- |
| `bun run dev`            | API (:3001) and web (:3000) together                |
| `bun run dev:web`        | just Next.js                                        |
| `bun run dev:server`     | just Elysia (`bun --watch`, restarts on change)     |
| `bun run build`          | production build of the web app                     |
| `bun run typecheck`      | `tsc --noEmit` in every workspace                   |
| `bun run lint`           | ESLint (Next config)                                |
| `bun test`               | unit tests for merge rules and protocol validation  |
| `bun run secrets:check`  | scan every commit for credentials (gitleaks)        |
| `bun run hooks:install`  | turn on the pre-commit secret scan for this clone   |
| `bun run smoke`          | boots a scratch API and drives 3 sockets end to end |
| `bun run presence:check` | real browser: cursors, follow, minimap, library     |
| `bun run landing:check`  | real browser: landing layout, Lenis, scroll scenes  |
| `bun run admin:seed`     | create the env-configured platform administrator    |
| `bun run admin:smoke`    | boots a scratch API and drives the admin routes     |
| `bun run db:generate`    | generate a migration after editing the schema       |
| `bun run db:migrate`     | apply pending migrations                            |
| `bun run db:studio`      | Drizzle Studio                                      |
| `bun run db:up/down`     | start/stop the Postgres container                   |
| `bun run canvas:install` | install the fork's deps (its own yarn lockfile)     |
| `bun run canvas:build`   | build the fork and sync it into `packages/canvas`   |
| `bun run canvas:watch`   | rebuild the dev bundle on save (for fork work)      |
| `bun run deploy`         | build + push the image (`--deploy` also rolls it)   |

`bun run smoke` is the useful one: it verifies REST, the full WebSocket
protocol, conflict handling, tombstones, presence, files, late joiners,
persistence to Postgres, and deletion.

---

## Environment

One env file for the whole monorepo: **`.env` at the repo root** (start from
`.env.example`). Bun does not walk up directories for `.env`, and Next only
loads `.env*` from its app directory, so each entrypoint loads the root file
explicitly — `apps/web/next.config.ts`, `apps/server/src/env.ts` and
`apps/server/drizzle.config.ts`.

Variables already present in the real process environment are never overwritten,
so deployment/platform env always wins over the file.

| Variable                           | Used by | Default / purpose                                                    |
| ---------------------------------- | ------- | -------------------------------------------------------------------- |
| `DATABASE_URL`                     | server  | `postgres://qqdraw:qqdraw@localhost:5432/qqdraw`                     |
| `PORT`                             | server  | `3001`                                                               |
| `WEB_ORIGINS`                      | server  | `http://localhost:3000,http://127.0.0.1:3000` (HTTP + websocket)     |
| `ROOM_IDLE_MS`                     | server  | `60000` — idle time before a room is evicted                         |
| `SCENE_FLUSH_MS`                   | server  | `1500` — snapshot debounce                                           |
| `MAX_BOARD_ELEMENTS`               | server  | `20000` — elements one board may hold                                |
| `MAX_BOARD_SCENE_BYTES`            | server  | `16777216` — serialised scene one board may hold                     |
| `MAX_BOARD_FILE_BYTES`             | server  | `104857600` — image bytes one board may hold                         |
| `BOARDS_PER_HOUR`                  | server  | `60` — boards one account may create per hour                        |
| `INVITES_PER_HOUR`                 | server  | `30` — invitations one account may send per hour                     |
| `INVITES_PER_BOARD_PER_HOUR`       | server  | `20` — invitations one board may send per hour                       |
| `MAIL_SENDS_PER_HOUR`              | server  | `100` — mail the whole process may send per hour                     |
| `API_URL`                          | web     | API base for Server Components / Actions                             |
| `NEXT_PUBLIC_API_URL`              | web     | API base for the browser (inlined at build time)                     |
| `NEXT_PUBLIC_WS_URL`               | web     | WebSocket URL, e.g. `wss://draw.example.com/ws`                      |
| `AUTH_DEV_BYPASS`                  | server  | `0` — `1` enables the dev sign-in (never in prod)                    |
| `AUTH_DEV_EMAILS`                  | server  | unset — comma-separated addresses the dev door accepts               |
| `SESSION_TTL_DAYS`                 | server  | `30` — fixed session lifetime in days                                |
| `INVITE_TTL_DAYS`                  | server  | `7` — how long an invitation link works                              |
| `GOOGLE_CLIENT_ID`                 | server  | unset — Google OAuth client; hides the button if empty               |
| `GOOGLE_CLIENT_SECRET`             | server  | unset — must be set with the id, or neither is used                  |
| `GOOGLE_REDIRECT_URI`              | server  | unset — derived from the request; only for proxies                   |
| `WEB_URL`                          | server  | first `WEB_ORIGINS` — where sign-in returns to                       |
| `PLATFORM_ADMIN_USERNAME`          | server  | unset — seeds the default admin; set with password                   |
| `PLATFORM_ADMIN_PASSWORD`          | server  | unset — must be set with the username (8+ characters)                |
| `PLATFORM_ADMIN_RESET_PASSWORD`    | server  | `0` — `1` rewrites the seeded admin's password                       |
| `PLATFORM_ADMIN_SESSION_TTL_HOURS` | server  | `12` — administrator session lifetime                                |
| `AGENT_ASKS_PER_HOUR`              | server  | `12` — turns per account per hour; the `/admin` panel overrides      |
| `TYPESAFE_API_KEY`                 | server  | unset — the agent's judge: tool, strategy, template, dialect, domain |
| `TYPESAFE_MODEL`                   | server  | `jev-latest` — pin a version once thresholds are tuned               |
| `TYPESAFE_SYSTEM_ONE_URL`          | server  | `https://api.typesafe.ai/v1/systemone` — full endpoint               |
| `AGENT_LLM_BASE_URL`               | server  | `https://api.openai.com/v1` — the planner, OpenAI-compatible         |
| `AGENT_LLM_MODEL`                  | server  | `gpt-4o-mini` — the planner's model                                  |
| `AGENT_LLM_API_KEY`                | server  | unset — a key enables the planner; without one it draws the stub     |
| `AGENT_VISION_MODEL`               | server  | follows `AGENT_LLM_MODEL` — the model that reads sketch crops        |
| `AGENT_VISION_ENABLED`             | server  | follows the key — `0` turns recognition off without removing it      |

`WEB_ORIGINS` gates both the browser's `fetch` calls and the board's websocket
upgrade: a websocket never triggers CORS, so the API checks `Origin` itself and
closes anything that is not listed. `next dev` takes the next free port, so if
something already holds 3000 the web runs on 3002 — the page still server-renders,
but every board then says "You no longer have access to this board" until that
origin is added too:

```dotenv
WEB_ORIGINS=http://localhost:3000,http://127.0.0.1:3000,http://localhost:3002,http://127.0.0.1:3002
```

A refused upgrade is logged by the API as `[ws] refused origin …`, which is the
only difference a 4403 makes between a lost share and a missing origin.

`AGENT_ASKS_PER_HOUR` is the turn budget's deployment default; the `/admin`
settings page overrides it without a redeploy, and accounts on the agent
allow-list are exempt (unlimited turns).

The vision switch follows the planner's key, and `AGENT_VISION_ENABLED=1`
without `AGENT_LLM_API_KEY` is a boot error rather than a silent no-op.
`bun run --cwd apps/server vision:probe <png>` sends one crop and prints the
model, the reading, the raw answer and the elapsed time; `--record <name>` keeps
that answer as a parser fixture. See [docs/blackboard.md](docs/blackboard.md).

The web app talks to the API directly rather than through Next rewrites:
rewrites are HTTP-only, and WebSocket upgrades do not survive them. In
production put both behind one origin with nginx/Caddy (`/ → :3000`,
`/api → :3001`, `/ws → :3001` with upgrade headers) and use `wss://`.

**Accounts.** Boards belong to an account; the gallery lists yours. Two ways
in:

- **Google** — Authorization Code + PKCE, exchanged server-side, plus One Tap
  (Google Identity Services) on the sign-in wall. Set `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET` in the root `.env`, register
  `http://localhost:3001/api/auth/google/callback` as an authorised redirect URI
  and `http://localhost:3000` as an authorised JavaScript origin (in production:
  the web origin plus `/api/auth/google/callback`). One Tap hands the wall a
  signed ID token; the API verifies its signature against Google's published
  certificates and checks issuer, audience and expiry before creating a session.
  With either value missing the API reports `methods.google: false`, renders no
  Google button, and both routes return 404 — so there is never a button that
  cannot work.
- **Development** — `AUTH_DEV_BYPASS=1` enables `POST /api/auth/dev` with just
  an email. That route returns **404** when `NODE_ENV=production`, whatever the
  variable says, so it cannot become a password-free door on a real deployment.
  It also refuses any address whose account has signed in with Google: dev
  sign-in proves nothing, so it may not resolve to a real person's row. Set
  `AUTH_DEV_EMAILS` (comma separated) to narrow the door to a few addresses;
  the server prints a warning on every boot while it is open.

`bun run smoke` and `bun run presence:check` sign themselves in this way; the
browsers they drive stay signed out, because the guest per-tab identity is what
the presence assertions are about.

**The agent's judge.** References are described by a label a person writes, not
by their pixels, so nothing is uploaded and the judge reads text only. Code
settles labels that name a vocabulary word; the rest go to Jev in one request
(`apps/server/src/agent/judge.ts`). `bun run --cwd apps/server agent:probe` sends
a handful of representative, hard and negative labels and prints the individual
answers — it is how the thresholds get tuned against real boards.

The same key has a second job, and it is the one that decides what kind of thing
a turn is. Before the planner writes anything, Jev is asked one question set
(`apps/server/src/agent/brief.ts`): which of the five drawable **tools** the
request asks for — a planning scaffold, a diagram, a worked calculation, a
picture, or a change to the board; what the answer is **for** — generating
options, choosing between them, sorting what exists, ordering work over time,
criticising, explaining; which **scaffold template** if it is one; which
diagram **dialect** if it is one; and whether the request describes deployed
infrastructure, because a cloud architecture needs boundaries a plain flowchart
has none.

The answers become hints in the request and sections in the system prompt, never
fields in the answer: the planner still writes the Mermaid, still fills the
columns, and draws without any of it when there is no key or the call fails. Only
the answers the chosen tool can use are carried, and each is gated on its own
confidence — a doubtful tool means no brief at all, since a wrong tool bends the
whole answer, while a doubtful strategy only loses its paragraph. It is one
request rather than the two this used to take, because it sits on the critical
path of a drawing that promises to land inside five seconds. Every caller shares
one transport (`apps/server/src/agent/system-one.ts`), because the endpoint and
the Bun workaround below belong to none of them.

The vocabulary is only what the builders can draw. `TOOLS`, `DIALECTS` and
`SCAFFOLDS` are each a list of things with a builder behind them, and adding an
entry without one is a hint towards an answer the server would refuse.

The model and the endpoint are both configurable: `TYPESAFE_MODEL` selects the
version (`jev-latest` follows releases, so pin a versioned id such as
`jev-1.14.0` before tuning thresholds, because an alias moves and its answers
move with it), and `TYPESAFE_SYSTEM_ONE_URL` points the judge at a proxy or a
local stub. It is the full path deliberately — the SDK's own `TYPESAFE_BASE_URL`
means the host root and appends the path itself.

The SDK's client is deliberately not used for transport: it takes a second reader
on a response body, which Bun treats as consuming it. See the comment on
`fetchSystemOne`.

Sessions are an opaque 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie
holding only a SHA-256 of itself in the `sessions` table. A board **link** still
opens the board without an account — that is the product, not an oversight —
while the gallery, creation, rename and delete are scoped to the owner.

---

## Deploying

One image, two processes, one origin:

```
https://qqdraw.example.com/       → Next       127.0.0.1:3000
https://qqdraw.example.com/api/   → Elysia     127.0.0.1:3001
wss://qqdraw.example.com/ws       → Elysia     127.0.0.1:3001
```

The API sits under the web origin so the session cookie is same-origin; the
container publishes both ports on loopback and host nginx is the only way in.

```bash
./scripts/deployment.sh --deploy     # build, push to registry.example.com, roll
```

The server never builds: it pulls a tag and restarts one service, so what runs
in production is the image that was tested. `NEXT_PUBLIC_API_URL` and
`NEXT_PUBLIC_WS_URL` are inlined at build time and cannot be changed at runtime;
everything else is read from the server's `.env`.

[`docs/deploy.md`](docs/deploy.md) has the topology, the server's one-time setup
(registry login, compose file, nginx, TLS), the release and rollback flows, and
what to check when a rollout goes wrong.

---

## Not included (deliberately)

These are the obvious next steps, none of them blocked by the current design:

- **Billing.** `users.plan` exists and is `'free'`; `assertCanCreateBoard`
  (Phase 3 of [`docs/saas.md`](./docs/saas.md)) is the one seam to write when
  plans arrive, so pricing stays a config change rather than a schema change.
  Accounts, sessions, Google sign-in and the auth wall are shipped.
- **Horizontal scaling.** Rooms are in-process. To run more than one replica,
  relay room messages through Redis pub/sub (or Postgres `LISTEN/NOTIFY`) and
  keep the same merge logic per room.
- **Blob storage.** Bytes are on the API host's disk, content-addressed, with
  Postgres holding only metadata. That is enough for one deployment; a
  multi-replica one wants S3/R2 behind the same store interface
  (`createFileStore`), so the plan stays a swap rather than a migration.
- **Delivery.** The welcome payload still carries every image as a data URL, so
  a joiner downloads the whole board before the first paint. Serving
  `/boards/:id/files/:file` instead — metadata over the socket, bytes over HTTP —
  is the next step if join weight becomes the problem.
- **Thumbnails.** Gallery cards show metadata only. To add previews, run
  `exportToBlob` on save (or in a worker) and store the result alongside the
  board.
- **CRDT semantics.** LWW is right for a mood board and is what Excalidraw's own
  reconciliation uses. If you need offline editing with conflict-free text,
  Yjs + awareness is the path (inside the fork or above it).
- **Canvas background / app state.** Only elements, files and presence are
  synced. Each viewer keeps their own scroll, zoom and background colour.

## The canvas fork

We own the canvas. `vendor/excalidraw` is a clone of
[excalidraw/excalidraw](https://github.com/excalidraw/excalidraw) on a local
`qqdraw` branch at tag `v0.18.1` — the release our collaboration layer was
written against. That makes the fork a drop-in from day one; everything we add to
it afterwards is a deliberate commit.

The fork builds in isolation (its own yarn lockfile, not a Bun workspace member)
and is consumed as a generated artifact package:

```
vendor/excalidraw (own repo, own yarn)      scripts/canvas.ts      packages/canvas
───────────────────────────────────         ───────────────       ──────────────
yarn build:package  ───────────────────►  sync dist + generate ──►  @excalidraw/excalidraw
  dist/{dev,prod,types}                     package.json from           (workspace:*)
                                             the fork's manifest              │
                                                                              ▼
                                                                        apps/web
```

```bash
bun run canvas:install  # only on a fresh clone: the fork's yarn deps
bun run canvas:build    # fork → packages/canvas (also before `bun run build`)
bun run canvas:watch    # fork work: rebuild dist/dev on save, with `bun run dev`
```

Two invariants must survive any change inside the fork:

1. Remote updates never enter the local undo stack (`CaptureUpdateAction.NEVER`).
2. Elements coming off the wire are **reconciled**, never replaced.

Read **[docs/fork.md](docs/fork.md)** before touching the fork. It covers why the
artifact indirection exists, where a given change belongs, the decisions taken
(D1–D6), what is still open (package rename, fork remote, Node policy),
troubleshooting, and the upstream merge runbook.

---

## Documentation

| Document                                       | What it covers                                                  |
| ---------------------------------------------- | --------------------------------------------------------------- |
| [docs/agent.md](docs/agent.md)                 | the planner and its workers, the four kinds of answer, the wire |
| [docs/prompting.md](docs/prompting.md)         | phrasing a request so the drawing is what you meant             |
| [docs/labelling.md](docs/labelling.md)         | labelling a reference for the people who read it later          |
| [docs/blackboard.md](docs/blackboard.md)       | recognised sketches, equations, geometry and graphs             |
| [docs/design-system.md](docs/design-system.md) | tokens, typography, components, implementation map              |
| [docs/security.md](docs/security.md)           | the security review, and what each entry fixed                  |
| [docs/saas.md](docs/saas.md)                   | accounts, ownership and the plan seam                           |
| [docs/deploy.md](docs/deploy.md)               | topology, first setup, releases, rollback                       |
| [docs/fork.md](docs/fork.md)                   | the canvas fork, its decisions and the merge runbook            |

The README has the shape; `docs/` has the reasoning. Notable changes are
recorded in [CHANGELOG.md](CHANGELOG.md).

## FAQ

**Do I need the Excalidraw fork to run this?**
For the web app, yes: it imports the generated `packages/canvas`, so clone the
fork and run `canvas:build` first ([Quickstart](#quickstart)). The API does not
depend on it — `bun run dev:server` runs on its own — which is why CI
type-checks only `shared` and `server`.

**Do I need Docker?**
No. You need PostgreSQL 14+ somewhere; `bun run db:up` is only the convenient
way to get one locally.

**Do I need Google OAuth?**
No. `.env.example` sets `AUTH_DEV_BYPASS=1`, so the sign-in wall accepts any
address while you build. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` for
real sign-in; the development door is refused in production.

**Do I need a model key to try the agent?**
Not to start. Without `AGENT_LLM_API_KEY` the planner runs a stub and the rest of
the app behaves normally; a key turns real planning on, and recognition follows
that key unless `AGENT_VISION_ENABLED` says otherwise.

**Is there a hosted version?**
No. qqdraw is self-hosted only — one Bun monorepo, one Postgres, one image
([Deploying](#deploying)).

**Can two people edit the same shape at once?**
Yes, without either losing the edit: elements merge last-writer-wins on
`version`, and a remote update never enters your undo stack
([How collaboration works](#how-collaboration-works)).

## Support

- **Questions and ideas** — open an issue; there are templates for bugs and
  features.
- **Security** — report privately per [SECURITY.md](SECURITY.md), never in a
  public issue.
- **Conduct** — the project follows [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md): setup, where a change belongs, the
checks to run, and the commit convention. In short — `type: sentence`, lowercase,
no scope; tests with the change and documentation in its own commit; an issue
first for anything larger than a fix.

Report a vulnerability through the repository's private security advisory rather
than a public issue.

## License

MIT — see [LICENSE](LICENSE).

The canvas is a fork of [Excalidraw](https://github.com/excalidraw/excalidraw),
which is MIT as well; the vendored repository keeps its own licence and history
([docs/fork.md](docs/fork.md)).

## Acknowledgements

- [Excalidraw](https://github.com/excalidraw/excalidraw) for the canvas and the
  reconciliation model the collaboration layer builds on.
- [Lenis](https://github.com/darkroomengineering/lenis) and
  [Motion](https://motion.dev) for the landing page.
- [Bun](https://bun.sh), [Next.js](https://nextjs.org),
  [Elysia](https://elysiajs.com), [Drizzle](https://orm.drizzle.team) and
  [Tailwind CSS](https://tailwindcss.com).
