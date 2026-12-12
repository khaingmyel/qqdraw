# The canvas fork — operations

How we build, run and diverge from our Excalidraw fork, plus the decisions still
open. For the architecture of the collaboration layer itself, see the main
[README](../README.md).

- Fork repo: [khaingmyel/excalidraw-qqdraw](https://github.com/khaingmyel/excalidraw-qqdraw), branch `qqdraw`
- Local checkout: `vendor/excalidraw` (own git repository, ignored by the parent repo)
- Upstream base: [excalidraw/excalidraw](https://github.com/excalidraw/excalidraw) tag `v0.18.1`
- Consumed as: `packages/canvas` (generated artifacts, name kept as `@excalidraw/excalidraw`)
- Working version: `0.18.1-qqdraw.1`

---

## 1. Why the fork exists

The published component gives us an editor and a scene API, but not the product
surface we need. Divergence is expected in three directions:

| Area                | Examples                                                           |
| ------------------- | ------------------------------------------------------------------ |
| Canvas features     | new element types, mood-board-specific behaviours, custom snapping |
| Editor shell        | removing/regrouping UI, our own menus, board-level chrome          |
| Collaboration hooks | exposing state our protocol needs, changing what a "change" is     |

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

| Path                                                 | Owner         | Notes                                                |
| ---------------------------------------------------- | ------------- | ---------------------------------------------------- |
| `vendor/excalidraw/`                                 | **fork repo** | Edit sources here. Ignored by the parent repo's git. |
| `scripts/canvas.ts`                                  | us            | Build bridge: build fork → sync → generate manifest. |
| `packages/canvas/dist/`                              | generated     | Gitignored. Never edit.                              |
| `packages/canvas/package.json`                       | generated     | Do not hand-edit; it is rewritten on every sync.     |
| `apps/web/src/components/board/excalidraw-stage.tsx` | us            | The only consumer; the protocol bridge.              |

Why the artifact indirection instead of pointing the app straight at the fork:
Excalidraw's monorepo has its own yarn lockfile and pinned dependency versions.
Adding it to the Bun workspace makes Bun install _its_ resolution beside the
fork, and upstream's `tsc` then fails with hundreds of type errors. The fork
therefore builds in an isolated toolchain and we consume a plain artifact.

---

## 3. Workflow

### First setup on a fresh clone

The fork is its own repository and `vendor/excalidraw` is gitignored here, so a
fresh clone of the app starts without a canvas. Clone it first:

```bash
git clone https://github.com/khaingmyel/excalidraw-qqdraw.git vendor/excalidraw
cd vendor/excalidraw
git switch qqdraw                       # if the clone picked another branch
git remote add upstream https://github.com/excalidraw/excalidraw.git   # for merges
cd -
```

Then, from the app root:

```bash
bun install              # app workspaces
bun run canvas:install   # fork's own yarn deps (isolated)
bun run canvas:build     # build fork → packages/canvas
```

Remote naming differs between checkouts, and both are fine: in the original
working clone `origin` is still upstream and our repo is `fork`; a fresh clone
from the fork repo has `origin` = ours. The runbook in §9 always adds an
`upstream` remote, so it works either way.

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

| Event                                      | Command                                                         |
| ------------------------------------------ | --------------------------------------------------------------- |
| Editing fork source                        | automatic under `canvas:watch`                                  |
| Switching fork branches / pulling upstream | `bun run canvas:build`                                          |
| Changing the fork's dependencies           | `bun run canvas:install && bun run canvas:build && bun install` |
| Fresh clone                                | see above                                                       |

---

## 4. Where a change belongs

| Change                                                   | Goes in                                              |
| -------------------------------------------------------- | ---------------------------------------------------- |
| Canvas internals (rendering, elements, tools, editor UI) | `vendor/excalidraw`                                  |
| Canvas grid pattern (dots vs rules)                      | `vendor/excalidraw` — renderer + `qqdraw/`           |
| How the app applies/sends scene data, presence, files    | `apps/web/src/components/board/excalidraw-stage.tsx` |
| Remote element motion (easing between packets)           | `apps/web/src/lib/collab/element-motion.ts`          |
| Follow mode (relay + follower-side scroll easing)        | `apps/web/src/lib/collab/viewport-motion.ts`         |
| Library palette persistence (per browser)                | `apps/web/src/lib/library-storage.ts`                |
| Canvas grid preference (per browser)                     | `apps/web/src/lib/canvas-grid.ts`                    |
| Wire format, validation, merge rules                     | `packages/shared`                                    |
| Board shell, gallery, presence UI                        | `apps/web/src/*`                                     |

Only one app file imports the canvas. If a fork change requires touching more
than that file, the change probably belongs in the fork instead.

The split above is why smoothing exists in two places. A remote cursor is draw
state, so the fork eases it as it paints (`InteractiveCanvas.tsx`). A remote
element is scene state, so its easing is a scene write and lives in the app
(`apps/web/src/lib/collab/element-motion.ts`), where the remote-apply path
already is. Neither changes the wire format, so `packages/shared` is untouched:
both sides still see the same packets either way.

The minimap is the counter-example worth knowing: it looks like canvas chrome but
needs nothing from the fork. `getSceneElements()`, `appState.scrollX/scrollY/zoom`
and one `updateScene` to pan cover all of it, so it lives in
`apps/web/src/components/board/board-minimap.tsx`. Before adding a canvas overlay
to the fork, check whether the imperative API already answers the question —
keeping it out of the fork is one less thing a merge has to preserve.

The library is the same story in a different direction. Upstream ships the
import/insert UI but leaves persistence to the host app, so the feature is
`initialData.libraryItems` plus `onLibraryChange` wired to
`apps/web/src/lib/library-storage.ts` — public props and one app module. Anything
you insert is copied into the scene as ordinary elements, so collaboration never
sees a library; see the [README](../README.md) § Libraries.

One part did need the fork: import identity. `isUniqueItem` in `data/library.ts`
used to compare `versionNonce` alongside element ids, but restoring a library item
rewrites `version` and `versionNonce` whenever its elements predate fractional
indices — `syncInvalidIndices` has to write the index and bumps the version to do
it. So the same file restored twice looked like two different items, and every
import stacked another copy; that is every library published before indices
existed. Identity is now element ids only, `library-storage.ts` collapses
duplicates already sitting in a palette, and `data/library.test.ts` pins both
(it fails if the nonce comes back into the comparison).

Follow mode is the clearest case of the fork stopping at the UI. The canvas owns
`appState.userToFollow`, draws the avatar row that sets it and the "Following …"
badge that clears it, and exposes `onUserFollow` — but it never moves the
follower's viewport, because that needs a room to relay through. So the fork was
never the missing piece: `excalidraw-stage.tsx` subscribes to `onUserFollow`,
`packages/shared` carries `follow` and `viewport`, and
the follower eases what it receives (`viewport-motion.ts`). Keep it that way —
adding follow to the fork would mean re-implementing an upstream component that
already does the UI half.

### The brand layer

All canvas visual divergence — icons, palette, chrome — lives in one folder,
`vendor/excalidraw/packages/excalidraw/qqdraw/`. Upstream files are left alone so
merges stay mechanical.

| File                   | Role                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `icons.tsx`            | Toolbar icon set: 24px grid, stroke-only, 1.6 weight, round caps. Imported by `shapes.tsx`, `components/Actions.tsx`, `components/LaserPointerButton.tsx`.                                  |
| `cursors.ts`           | Remote cursor glyphs: one per tool, same 24px grid, drawn into a 13px box. Called from `renderRemoteCursors` in `clients.ts`; falls back to upstream's arrow.                               |
| `canvas-grid.ts`       | Grid tokens (`gridLine`, `gridDot`), dot radii, and the `plain`/`dots`/`grid` ↔ app-state mapping. Read by `renderer/staticScene.ts` and `CanvasGridSwatch.tsx`.                            |
| `CanvasGridSwatch.tsx` | The **Canvas grid** segmented control in the hamburger menu, under **Canvas background**. Writes `gridModeEnabled` + `gridStyle`.                                                           |
| `theme.scss`           | Achromatic design tokens mapped onto Excalidraw's CSS variables, glass 8px toolbar, 4px controls, segmented-control track, dark (Carbon Dark) variants. Imported **last** from `index.tsx`. |
| `logo.tsx`             | Welcome-screen mark and wordmark, replacing upstream's logo.                                                                                                                                |

The tokens themselves are specified in
[`design-system.md`](./design-system.md) §7 — this file only maps them onto
Excalidraw's variables, so changing the palette means editing `theme.scss` and
`apps/web/src/app/globals.css` together.

Two rules that are easy to break silently:

1. **`theme.scss` must remain the last CSS import in `index.tsx`.** It wins on
   equal specificity purely by position in the bundled stylesheet; move it
   earlier and the build still passes while the UI reverts to Excalidraw's look.
2. **Repeat dark values under `&.theme--dark`.** `.excalidraw.theme--dark`
   outranks the plain `.excalidraw` block, so a light-only token edit does not
   carry over.

The fork also owns one collaboration-facing hook in `clients.ts`:
`getClientColor` returns `collaborator.color.background` when the host supplies
it, and only falls back to upstream's socket-id hash otherwise. That is what
keeps a remote cursor the same colour as its presence chip; see
[`design-system.md`](./design-system.md) §6 for the palette and
[`FORK.md`](../vendor/excalidraw/FORK.md) for the divergence log.

`CollaboratorPointer.tool` is widened to `CollaboratorPointerTool` (upstream's
`"pointer" | "laser"` plus the tool types the editor reports) so a remote cursor
can wear its owner's tool. Upstream never sends anything but `"pointer"` or
`"laser"`, so a host that does not opt in behaves exactly as before. The host
side is `excalidraw-stage.tsx`, which forwards `appState.activeTool.type` with
presence and re-sends when the tool changes without the pointer moving.

To change the palette, edit the tokens at the top of `theme.scss` and the
matching `--ds-*` values in `apps/web/src/app/globals.css`. To add a tool icon,
add it to `icons.tsx` with the shared `qqIconProps` and wire it in `shapes.tsx`.

The canvas background is the one brand-layer feature that needs a renderer
change, so it is worth knowing why. `renderer/staticScene.ts` already drew a
grid — dashed rules, `#e5e5e5`, bold every fifth — gated only on
`gridModeEnabled`. Dots cannot be a CSS treatment of that, so `strokeGrid` grew
a `gridStyle` branch and the colours moved into `qqdraw/canvas-grid.ts`.

The dot lattice is a copy of the gallery's `.grid-surface` texture in
`apps/web/src/app/globals.css` — a 24px tile with a 1px `gridDot` disc — so the
board and the home page are the same paper. Two consequences worth keeping:

- the pitch is a constant in `canvas-grid.ts`, not `gridSize`. `gridSize` (20px
  default) is the _snapping_ lattice, which upstream's rules are drawn on; the
  texture should not change when snapping does.
- the radius is 1.25, not the tile's 1. Canvas antialiases a 2px disc into four
  half-covered pixels, which reads lighter than the CSS gradient's hard edge; 1.25
  saturates the same 2×2 block, and dot centres are rounded to whole scene units so
  that block is crisp.

The state split follows upstream's own toggle rather than replacing it:
`gridModeEnabled` still means on/off (the `gridMode` action and
<kbd>Ctrl</kbd>+<kbd>'</kbd> keep working), and the new `gridStyle: "lines" |
"dots"` only picks the texture. Its storage conf is `{ browser: true, export:
false, server: false }`: the choice is the viewer's, exports never include the
grid anyway (`renderGrid: false` in `scene/export.ts`), and leaving it out of
`server` keeps the room's app state byte-identical to before.

One upstream caveat: `APP_STATE_STORAGE_CONF` is exhaustive over `AppState`
keys, so adding a field without a conf entry is a type error rather than a
silent default — and upstream's `contextmenu` snapshots enumerate app state, so
they carry one stale line (`gridStyle`) until someone regenerates them.

### No upstream branding in the product

Provenance is a marketing fact, not a canvas fact. The landing page says the
board is built on a fork of Excalidraw, and so do the fork's `README.md`,
`FORK.md`, and `LICENSE`; the board itself is qqdraw's. Excalidraw is MIT, which
asks for the copyright notice to travel with the source — not for a link in the
product UI.

These are the upstream files touched for that reason. Every one is a deletion or
a copy change; none changes behaviour:

| File                                                              | Change                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/LayerUI.tsx`, `components/main-menu/DefaultItems.tsx` | The hamburger menu no longer renders the **Excalidraw links** group, and `MainMenu.DefaultItems.Socials` (GitHub / X / Discord) is deleted outright rather than left unreferenced, so the URLs never reach the bundle. The fork's own demo and example menus lose their copies too.                 |
| `components/HelpDialog.tsx`                                       | Dropped the header linking to their docs, blog, GitHub issues, and YouTube. The shortcut reference below it is untouched.                                                                                                                                                                           |
| `components/LibraryMenuControlButtons.tsx`                        | Renders only its children. The **browse libraries** button (`LibraryMenuBrowseButton` → libraries.excalidraw.com) is deleted, so the library is import-only: **Open** a file, **Save to…**, **Reset library**. `libraryReturnUrl` / `id` / `theme` stay in the prop type, so callers are unchanged. |
| `components/LibraryMenuHeaderContent.tsx`                         | Removed the **Publish library** item and its success dialog (both uploaded to libraries.excalidraw.com). `components/PublishLibrary.tsx` and its `.scss` went with it — nothing referenced them once the item was gone.                                                                             |
| `components/BraveMeasureTextError.tsx`, `locales/en.json`         | The Brave fingerprinting notice is plain text: no docs link, no "open an issue" / Discord prompt.                                                                                                                                                                                                   |
| `data/json.ts`, `components/App.tsx`                              | Native file-picker descriptions read "Drawing file(s)" / "Library file", and the embed iframe's title is "Embedded content" instead of naming the upstream project to screen readers.                                                                                                               |

Locale keys that still contain the upstream name are the ones this product never
renders: `addWatermark`, `madeWithExcalidraw`, `installPWA`, `uploadedSecurly`,
`shareTitle`, the `excalidrawplus_*` set, and the end-to-end-encryption share
strings. They belong to Excalidraw+ surfaces gated behind `onExportToBackend`,
`addWatermark`, and the share-dialog component — none of which
`excalidraw-stage.tsx` passes or mounts. (`labels.followUs` /
`labels.discordChat` also survive because the fork's demo app still uses them in
its own settings menu.) If any of those surfaces ever reaches the board,
neutralise the copy in the same commit.

Two URL lists stay on purpose, because they are matching rules rather than links:
`ALLOWED_DOMAINS` in `element/embeddable.ts` (which URLs may render as an embed)
and `ALLOWED_LIBRARY_URLS` in `data/library.ts` (which hosts a library may be
installed from). Neither is reachable from our chrome.

Do not turn this into a rename. The package name, the `.excalidraw` /
`.excalidrawlib` extensions (`VERSIONS.excalidrawLibrary` still backs the format),
and the `Excalidraw*` type names stay upstream's, so imports, exports, and future
merges keep working.

`bun run presence:check` enforces the outcome rather than the intent: it opens the
library dropdown, the canvas menu, and the help dialog, and fails on a browse or
publish item, an "Excalidraw links" group, or any `a[href]` on the board pointing
at the upstream project or its community. (Upstream's welcome screen never mounts
under this host — `showWelcomeScreen` is only turned on by upstream's own app — so
the check scans the live page instead of that one named panel.)

---

## 5. Invariants

Three rules from the collaboration design must survive fork changes:

1. **Remote updates never enter the local undo stack** — apply with
   `CaptureUpdateAction.NEVER`.
2. **Wire elements are reconciled, not replaced** — pass
   `getSceneElementsIncludingDeleted()` through `reconcileElements`, or deleted
   elements resurrect and concurrent edits silently diverge.
3. **Smoothed geometry never touches identity** — easing writes only
   `x`/`y`/`width`/`height`; version and version nonce stay exactly as the server
   sent them. Bump either one and the eased position looks like a local edit and
   gets re-broadcast, which the presence check would catch as `sent.elements > 0`.

If an internal change alters what `onChange` reports or how `updateScene`
behaves, update `excalidraw-stage.tsx` and `packages/shared` in the same commit,
and re-run `bun run smoke`.

---

## 6. Decisions taken

| #   | Decision                                                          | Rationale / consequence                                                                                                                                                   |
| --- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Fork is **not** a Bun workspace member                            | Bun's resolution shadows the fork's pinned deps; upstream `tsc` breaks. Fork keeps its own yarn toolchain.                                                                |
| D2  | Publish the fork as an artifact package (`packages/canvas`)       | Isolates toolchains while giving the app a normal workspace dependency (symlinked, live).                                                                                 |
| D3  | Keep the upstream package name `@excalidraw/excalidraw`           | Emitted `.d.ts` self-reference `@excalidraw/excalidraw/*`; keeping the name leaves our imports, type subpaths and CSS entry untouched, and keeps upstream merges trivial. |
| D4  | Generate `packages/canvas/package.json`, commit it, ignore `dist` | Deps are copied from the fork, so an upstream bump can't silently drop one; a committed manifest lets `bun install` work before the first fork build.                     |
| D5  | Parent repo gitignores `vendor/excalidraw`                        | The fork is its own repository ([`khaingmyel/excalidraw-qqdraw`](https://github.com/khaingmyel/excalidraw-qqdraw)) with its own history. See O2.                          |
| D6  | Fork exports `EXCALIDRAW_FORK`; the app imports it                | Runtime "which build is live" log **and** a compile-time pin: the npm package doesn't export it, so pointing the dependency back at npm fails type-checking.              |

---

## 7. Open decisions and resolutions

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

**Status:** resolved. The fork is a separate repository,
[`khaingmyel/excalidraw-qqdraw`](https://github.com/khaingmyel/excalidraw-qqdraw),
branch `qqdraw`, cloned into `vendor/excalidraw` (which the parent repo
ignores). Consequences:

- A fresh app clone needs the extra clone + `canvas:install` + `canvas:build`
  steps in §3.
- Pushing fork work: `git push fork qqdraw` in the original checkout, or
  `git push -u origin qqdraw` in a fresh clone.
- Revisit as a submodule only if one-checkout contributions become important;
  the cost is that every contributor must remember `--recursive`.

### O3 — Land the pending fork commits

**Status:** done — `2cd37ad0` on `qqdraw`, pushed to `fork/qqdraw`
(`feat: qqdraw fork base — watch mode, watch scripts, fork marker`).

For the record, the commit contains:

| File                               | Change                                |
| ---------------------------------- | ------------------------------------- |
| `scripts/buildPackage.js`          | `--watch` support (esbuild `context`) |
| `packages/excalidraw/package.json` | `build:esm:watch`, `gen:types:watch`  |
| `packages/excalidraw/index.tsx`    | export `EXCALIDRAW_FORK`              |
| `FORK.md`                          | fork ground rules and divergence log  |

Keep the divergence log in
[`vendor/excalidraw/FORK.md`](../vendor/excalidraw/FORK.md) current in the same
commit as any new fork change.

### O4 — Node version policy

**Status:** open. We run Node 24; upstream declares `18.0.0 - 22.x.x`.

Every script sets `YARN_IGNORE_ENGINES=1`, and the fork builds cleanly on 24.
Options: keep ignoring engines, or pin Node 22 for fork builds (`.nvmrc`) if
upstream tooling starts misbehaving. Recommendation: keep as is, and pin 22 only
if a build breaks for a reason that traces back to Node.

---

## 8. Troubleshooting

| Symptom                                                                    | Cause                                                                                                   | Fix                                                                                                    |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Fork build: hundreds of `error TS2322 … CSSProperties` / Radix type errors | Bun resolved the fork's deps (someone re-added it to `workspaces` or ran `bun install` inside the fork) | Remove the workspace entry, `rm -rf` the fork's Bun-made `node_modules`, then `bun run canvas:install` |
| Fork build: `Can't find stylesheet to import … "../css/variables.module"`  | `vendor/excalidraw/packages/excalidraw/node_modules` was deleted                                        | `bun run canvas:install` (yarn keeps non-hoisted copies there)                                         |
| `The engine "node" is incompatible` from a nested `yarn`                   | `--ignore-engines` does not propagate to child scripts                                                  | Scripts set `YARN_IGNORE_ENGINES=1`; keep that when adding commands                                    |
| `error Command "build:package" not found`                                  | Ran a root-only script with `--cwd packages/excalidraw`                                                 | `build:package` lives at the fork root; watch scripts live in the package                              |
| `bun test` runs 100+ failing tests                                         | It scans `vendor/excalidraw`                                                                            | Root `test` is scoped to `packages/shared`; keep it that way                                           |
| App imports resolve to the npm package                                     | Stale symlink                                                                                           | `ls -ld apps/web/node_modules/@excalidraw/excalidraw` must point at `../../../../packages/canvas`      |
| Blank/unstyled canvas after a fork change                                  | `dist` missing or stale                                                                                 | `bun run canvas:build`, then restart `next dev`                                                        |
| Type errors about missing `EXCALIDRAW_FORK`                                | Dependency points at the npm package                                                                    | Expected — that is the compile-time pin (D6)                                                           |

---

## 9. Upstream merge runbook

```bash
cd vendor/excalidraw
git remote add upstream https://github.com/excalidraw/excalidraw.git   # once
git fetch upstream --tags
git switch -c merge-upstream-0.19
git merge upstream/v0.19.0        # resolve conflicts, keep fork commits
```

In the original working checkout `origin` _is_ upstream, so the remote is
already there and our repo is `fork`; in a fresh clone it is the other way
round. Push the result with whichever name holds our repo
(`git push fork qqdraw` / `git push origin qqdraw`).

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

Prefer merging _tags_ (releases) rather than `master`, so results stay
reproducible and reviewable.
