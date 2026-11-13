# @qqdraw/web

Next.js 16 app (App Router, Turbopack, Cache Components, Tailwind v4).

The interesting parts:

- `src/app/page.tsx` — board gallery, server-rendered behind `<Suspense>`.
- `src/app/b/[id]/page.tsx` — board route. Blocking on purpose so an unknown
  board returns a real 404 instead of a streamed 200.
- `src/components/board/excalidraw-stage.tsx` — the only module that imports
  the canvas. It bridges the editor's imperative API to the collab protocol.
  The canvas itself is our fork, built into `packages/canvas` (see the root
  README's "The canvas fork").
- `src/lib/collab/connection.ts` — framework-free WebSocket client with
  reconnect/backoff, heartbeat and presence throttling.
- `src/lib/collab/use-collab.ts` — React binding for the above.

See the repository [README](../../README.md) for setup, architecture and the
wire protocol.
