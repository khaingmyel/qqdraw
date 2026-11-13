# @qqdraw/web

Next.js 16 app (App Router, Turbopack, Cache Components, Tailwind v4).

The interesting parts:

- `src/app/page.tsx` — board gallery, server-rendered behind `<Suspense>`.
- `src/app/b/[id]/page.tsx` — board route. Blocking on purpose so an unknown
  board returns a real 404 instead of a streamed 200. It also imports the
  canvas stylesheet and its overrides (`src/app/b/[id]/canvas.css`), because
  that ~140 KB of CSS is board-only — the landing page, gallery and admin never
  download it. `src/app/landing.css` is scoped the same way for the marketing
  page's scroll scenes.
- `src/components/board/excalidraw-stage.tsx` — the only module that imports
  the canvas. It bridges the editor's imperative API to the collab protocol.
  The canvas itself is our fork, built into `packages/canvas` (see the root
  README's "The canvas fork").
- `src/components/board/board-comments-layer.tsx` — Figma-style pins drawn over
  the canvas. It subscribes to `StageHandle.subscribeViewport`, so pins track
  the scene through pan and zoom, and only mounts the pins inside the viewport
  so a heavily commented board stays cheap. `board-chat-panel.tsx` is the
  board-wide chat drawer; it pages older messages in from the server and holds
  the reader's place while it does.
- `src/lib/collab/connection.ts` — framework-free WebSocket client with
  reconnect/backoff, heartbeat and presence throttling.
- `src/lib/collab/use-collab.ts` — React binding for the above.

See the repository [README](../../README.md) for setup, architecture and the
wire protocol.
