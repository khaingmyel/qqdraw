# The canvas fork — operations

How we build, run and diverge from our Excalidraw fork, plus the decisions still
open. For the architecture of the collaboration layer itself, see the main
[README](../README.md).

- Fork repo: `vendor/excalidraw` (own git repository, branch `qqdraw`)
- Upstream base: [excalidraw/excalidraw](https://github.com/excalidraw/excalidraw) tag `v0.18.1`
- Consumed as: `packages/canvas` (generated artifacts, name kept as `@excalidraw/excalidraw`)
- Working version: `0.18.1-qqdraw.1`

---

## 1. Why the fork exists

The published component gives us an editor and a scene API, but not the product
surface we need. Divergence is expected in three directions:

| Area | Examples |
| --- | --- |
| Canvas features | new element types, mood-board-specific behaviours, custom snapping |
| Editor shell | removing/regrouping UI, our own menus, board-level chrome |
| Collaboration hooks | exposing state our protocol needs, changing what a "change" is |

We start from upstream `v0.18.1` because that is the exact API surface our
collaboration layer (`excalidraw-stage.tsx`) was written against, so the fork is
a drop-in on day one and every later change is an explicit commit.

---

## 2. How it is wired

```
vendor/excalidraw (own repo, own yarn)      scripts/canvas.ts      packages/canvas
───────────────────────────────────         ───────────────       ──────────────
yarn build:package  ───────────────────►  sync dist + generate ──►  @excalidraw/excalidraw
  dist/{dev,prod,types}                     package.json from         (workspace:*)
                                              the fork's manifest             │
                                                                             ▼
                                                                       apps/web
```

| Path | Owner | Notes |
| --- | --- | --- |
| `vendor/excalidraw/` | **fork repo** | Edit sources here. Ignored by the parent repo's git. |
| `scripts/canvas.ts` | us | Build bridge: build fork → sync → generate manifest. |
| `packages/canvas/dist/` | generated | Gitignored. Never edit. |
| `packages/canvas/package.json` | generated | Do not hand-edit; it is rewritten on every sync. |
| `apps/web/src/components/board/excalidraw-stage.tsx` | us | The only consumer; the protocol bridge. |

Why the artifact indirection instead of pointing the app straight at the fork:
Excalidraw's monorepo has its own yarn lockfile and pinned dependency versions.
Adding it to the Bun workspace makes Bun install *its* resolution beside the
fork, and upstream's `tsc` then fails with hundreds of type errors. The fork
therefore builds in an isolated toolchain and we consume a plain artifact.

---

## 3. Workflow

### First setup on a fresh clone

```bash
bun install              # app workspaces
bun run canvas:install   # fork's own yarn deps (isolated)
bun run canvas:build     # build fork → packages/canvas
```

`vendor/excalidraw` is gitignored in the parent repo. If it is missing:

```bash
git clone --filter=blob:none https://github.com/excalidraw/excalidraw.git vendor/excalidraw
cd vendor/excalidraw && git switch -c qqdraw v0.18.1
```

### Everyday app work

```bash
bun run dev
```

No fork build needed; `packages/canvas/dist` is already populated.

### Fork work

```bash
bun run canvas:watch   # terminal 1: esbuild watch + tsc --watch on fork source
bun run dev            # terminal 2: app (Turbopack HMR)
```

- Sources live flat in `vendor/excalidraw/packages/excalidraw` (no `src/`).
- Save → esbuild rewrites `dist/dev` → `scripts/canvas.ts` re-syncs (rsync,
  debounced) → Next reloads.
- `next dev` resolves the `development` export condition, i.e. `dist/dev`.
  Production builds use `dist/prod`, so run `bun run canvas:build` before
  `bun run build` to pick up fork changes in both.

### When a rebuild is required

| Event | Command |
| --- | --- |
| Editing fork source | automatic under `canvas:watch` |
| Switching fork branches / pulling upstream | `bun run canvas:build` |
| Changing the fork's dependencies | `bun run canvas:install && bun run canvas:build && bun install` |
| Fresh clone | see above |

---

## 4. Where a change belongs

| Change | Goes in |
| --- | --- |
| Canvas internals (rendering, elements, tools, editor UI) | `vendor/excalidraw` |
| How the app applies/sends scene data, presence, files | `apps/web/src/components/board/excalidraw-stage.tsx` |
| Wire format, validation, merge rules | `packages/shared` |
| Board shell, gallery, presence UI | `apps/web/src/*` |

Only one app file imports the canvas. If a fork change requires touching more
than that file, the change probably belongs in the fork instead.

---

## 5. Invariants

Two rules from the collaboration design must survive fork changes:

1. **Remote updates never enter the local undo stack** — apply with
   `CaptureUpdateAction.NEVER`.
2. **Wire elements are reconciled, not replaced** — pass
   `getSceneElementsIncludingDeleted()` through `reconcileElements`, or deleted
   elements resurrect and concurrent edits silently diverge.

If an internal change alters what `onChange` reports or how `updateScene`
behaves, update `excalidraw-stage.tsx` and `packages/shared` in the same commit,
and re-run `bun run smoke`.

---

## 6. Decisions taken

| # | Decision | Rationale / consequence |
| --- | --- | --- |
| D1 | Fork is **not** a Bun workspace member | Bun's resolution shadows the fork's pinned deps; upstream `tsc` breaks. Fork keeps its own yarn toolchain. |
| D2 | Publish the fork as an artifact package (`packages/canvas`) | Isolates toolchains while giving the app a normal workspace dependency (symlinked, live). |
| D3 | Keep the upstream package name `@excalidraw/excalidraw` | Emitted `.d.ts` self-reference `@excalidraw/excalidraw/*`; keeping the name leaves our imports, type subpaths and CSS entry untouched, and keeps upstream merges trivial. |
| D4 | Generate `packages/canvas/package.json`, commit it, ignore `dist` | Deps are copied from the fork, so an upstream bump can't silently drop one; a committed manifest lets `bun install` work before the first fork build. |
| D5 | Parent repo gitignores `vendor/excalidraw` | The fork is its own repository with its own history. See O2. |
| D6 | Fork exports `EXCALIDRAW_FORK`; the app imports it | Runtime "which build is live" log **and** a compile-time pin: the npm package doesn't export it, so pointing the dependency back at npm fails type-checking. |

---

## 7. Open decisions

### O1 — Rename the package to `@qqdraw/canvas`?

**Status:** open. Decide before the fork diverges much further.

Keeping `@excalidraw/excalidraw` is what makes the fork a drop-in (D3). If the
product wants a visibly distinct name:

1. Rename in `vendor/excalidraw/packages/excalidraw/package.json` and update the
   esbuild alias in `vendor/excalidraw/scripts/buildPackage.js` plus the paths in
   `vendor/excalidraw/packages/excalidraw/tsconfig.json`.
2. Rewrite the self-referencing imports in emitted types — they are generated,
   so add the rewrite to `scripts/canvas.ts` after `tsc`, e.g. replace
   `@excalidraw/excalidraw/` with `@qqdraw/canvas/` across
   `dist/types/**/*.d.ts`.
3. Update the two app imports (`index.css` in `layout.tsx`, the module import in
   `excalidraw-stage.tsx`) and the `workspace:*` dependency key.

Cost grows with divergence (every upstream merge re-applies the rename), so the
cheap moment is now. Recommendation: stay on the upstream name until a public
package is actually published under a different one.

### O2 — Where does the fork live?

**Status:** open. Needs a real remote.

Options:

- **Separate repo (current assumption).** Push `vendor/excalidraw` to your org;
  every clone of the app clones it separately (steps in §3). Simple, no submodule
  sharp edges; `.gitignore` already covers it.
- **Submodule.** `git submodule add <fork-url> vendor/excalidraw`, remove the
  `.gitignore` entry, and document `git submodule update --init --recursive`.
  One checkout, pinned commit, but contributors must remember `--recursive`.

Recommendation: separate repo until the fork is stable, then reconsider.

### O3 — Land the pending fork commits

**Status:** uncommitted in `vendor/excalidraw` (`git status` there).

| File | Change | Suggested message |
| --- | --- | --- |
| `scripts/buildPackage.js` | `--watch` support (esbuild `context`) | `build: watch mode for the editor bundle` |
| `packages/excalidraw/package.json` | `build:esm:watch`, `gen:types:watch` | `build: expose watch scripts` |
| `packages/excalidraw/index.tsx` | export `EXCALIDRAW_FORK` | `feat: expose fork identity constant` |

Review, then commit on the `qqdraw` branch. Keep the divergence log in
[`vendor/excalidraw/FORK.md`](../vendor/excalidraw/FORK.md) up to date in the
same commit.

### O4 — Node version policy

**Status:** open. We run Node 24; upstream declares `18.0.0 - 22.x.x`.

Every script sets `YARN_IGNORE_ENGINES=1`, and the fork builds cleanly on 24.
Options: keep ignoring engines, or pin Node 22 for fork builds (`.nvmrc`) if
upstream tooling starts misbehaving. Recommendation: keep as is, and pin 22 only
if a build breaks for a reason that traces back to Node.

---

## 8. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Fork build: hundreds of `error TS2322 … CSSProperties` / Radix type errors | Bun resolved the fork's deps (someone re-added it to `workspaces` or ran `bun install` inside the fork) | Remove the workspace entry, `rm -rf` the fork's Bun-made `node_modules`, then `bun run canvas:install` |
| Fork build: `Can't find stylesheet to import … "../css/variables.module"` | `vendor/excalidraw/packages/excalidraw/node_modules` was deleted | `bun run canvas:install` (yarn keeps non-hoisted copies there) |
| `The engine "node" is incompatible` from a nested `yarn` | `--ignore-engines` does not propagate to child scripts | Scripts set `YARN_IGNORE_ENGINES=1`; keep that when adding commands |
| `error Command "build:package" not found` | Ran a root-only script with `--cwd packages/excalidraw` | `build:package` lives at the fork root; watch scripts live in the package |
| `bun test` runs 100+ failing tests | It scans `vendor/excalidraw` | Root `test` is scoped to `packages/shared`; keep it that way |
| App imports resolve to the npm package | Stale symlink | `ls -ld apps/web/node_modules/@excalidraw/excalidraw` must point at `../../../../packages/canvas` |
| Blank/unstyled canvas after a fork change | `dist` missing or stale | `bun run canvas:build`, then restart `next dev` |
| Type errors about missing `EXCALIDRAW_FORK` | Dependency points at the npm package | Expected — that is the compile-time pin (D6) |

---

## 9. Upstream merge runbook

```bash
cd vendor/excalidraw
git remote add upstream https://github.com/excalidraw/excalidraw.git   # once
git fetch upstream --tags
git switch -c merge-upstream-0.19
git merge upstream/v0.19.0        # resolve conflicts, keep fork commits
```

Then reconcile with our code:

1. `bun run canvas:build` — regenerate `packages/canvas/package.json` (new deps
   are picked up automatically).
2. `bun install` at the repo root — link any new dependencies.
3. `bun run typecheck` — the adapter (`excalidraw-stage.tsx`) is the first place
   API changes surface.
4. `bun run smoke` and a manual two-browser pass: cursors, drag, undo, images.
5. Bump the marker string (`EXCALIDRAW_FORK`) to the new base version, and log
   the merge in `vendor/excalidraw/FORK.md`.
6. Update this document's "Upstream base" line.

Prefer merging *tags* (releases) rather than `master`, so results stay
reproducible and reviewable.
