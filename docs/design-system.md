# qqdraw design system

**Restraint-first spatial tooling.** An achromatic system for a spatial mood
board: 1px structural hairlines, warm paper and carbon surfaces, and quiet
typographic hierarchy that never competes with the user's work.

This document is normative. The app shell (`apps/web`) and the canvas fork
(`vendor/excalidraw/packages/excalidraw/qqdraw`) both implement it; when they
disagree with this file, this file wins.

---

## 1. Principles

1. **Achromatic chrome.** The interface is greys only. Colour belongs to the
   user's content — their references, swatches and drawings — never to buttons,
   borders or status.
2. **Hairlines, not shadows.** Structure comes from 1px borders. Shadows are
   reserved for things that genuinely float (toolbar, popovers, cards at rest).
3. **Quiet hierarchy.** Weight, size and spacing carry hierarchy. No bold colour
   blocks, no gradients, no decorative chrome, no artificial telemetry.
4. **Small radii.** 2px for canvas artifacts, 4px for controls, 8px for floating
   bars. Anything rounder reads as a different product.
5. **Numbers are monospaced.** Any value the user can edit or compare — X/Y/W/H,
   zoom, timings, counts — is mono with `tabular-nums`.

---

## 2. Colour tokens

Two modes, one name set. Values are the single source of truth; they live in
`apps/web/src/app/globals.css` as `--ds-*` and in the fork's
`qqdraw/theme.scss` as the mapping in §7.

| Token           | Light (Paper Light)     | Dark (Carbon Dark)   | Use                                        |
| --------------- | ----------------------- | -------------------- | ------------------------------------------ |
| `canvas`        | `#F5F5F3`               | `#0C0C0D`            | Board surface / viewport                   |
| `surface`       | `#FFFFFF`               | `#141416`            | Cards, bars, panels                        |
| `surfaceSubtle` | `#F9F9F8`               | `#1B1B1E`            | Inputs, segmented tracks, note bodies      |
| `surfaceActive` | `#EFEFED`               | `#242428`            | Hover / pressed / selected control         |
| `glass`         | `rgba(255,255,255,.88)` | `rgba(20,20,22,.88)` | Floating bars, over canvas                 |
| `border`        | `#E4E4E0`               | `#262629`            | The 1px hairline, everywhere               |
| `borderStrong`  | `#D0D0CB`               | `#38383D`            | Hover border, connector lines              |
| `selection`     | `#111111`               | `#F4F4F6`            | Selection outline, handles, active control |
| `textPrimary`   | `#111111`               | `#F4F4F6`            | Titles, values, primary ink                |
| `textSecondary` | `#63635E`               | `#9A9AA1`            | Labels, secondary copy                     |
| `textMuted`     | `#94948E`               | `#636369`            | Metadata, placeholders, keybindings        |
| `gridDot`       | `#D6D6D1`               | `#28282C`            | 24px dot lattice (gallery and canvas)      |
| `gridLine`      | `#EAEAE6`               | `#19191C`            | Rule lattice (canvas only)                 |

Shadows:

| Token            | Light                                                   | Dark                                                              |
| ---------------- | ------------------------------------------------------- | ----------------------------------------------------------------- |
| `shadowCard`     | `0 1px 2px rgba(0,0,0,.04), 0 4px 12px rgba(0,0,0,.03)` | `0 4px 16px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.04)` |
| `shadowFloating` | `0 4px 20px rgba(0,0,0,.08), 0 1px 3px rgba(0,0,0,.04)` | `0 8px 30px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.06)` |

`--color-primary` in the canvas maps to `textPrimary`, not to a brand hue. There
is no accent colour in this system.

### Neutral scales

The ramps below are reference material for surfaces and illustrations. The app
uses the semantic tokens above; the ramps exist so anything new (a preview, an
empty state, a swatch card) can be reasoned about consistently.

| Step | Light — name   | Hex       | Dark — name       | Hex       |
| ---- | -------------- | --------- | ----------------- | --------- |
| 50   | Warm Paper     | `#F6F5F2` | Carbon Canvas     | `#0C0C0D` |
| 100  | Alabaster      | `#EFECE6` | Obsidian Surface  | `#141416` |
| 200  | Stone Hairline | `#E2E0D8` | Elevated Slate    | `#1C1C1F` |
| 300  | Muted Silver   | `#C7C5BC` | Hairline Rule     | `#26262A` |
| 400  | Warm Gray      | `#9E9C93` | Border Muted      | `#38383E` |
| 500  | Neutral Mid    | `#73716A` | Ash Dim           | `#5A5A62` |
| 600  | Slate Graphite | `#52514C` | Pewter Secondary  | `#8A8A93` |
| 700  | Deep Charcoal  | `#383734` | Silver Tertiary   | `#B8B8C0` |
| 800  | Anodized Iron  | `#222220` | Chalk Off-White   | `#E2E2E7` |
| 900  | Carbon Ink     | `#111110` | Pure Signal White | `#F4F4F6` |

---

## 3. Typography

**Inter** for everything UI; **Geist Mono** for numeric and keycap readouts. No
display serif. Optical features: `cv02`, `cv03`, `tnum` where numbers align.

| Role                      | Spec                         | Implementation                            |
| ------------------------- | ---------------------------- | ----------------------------------------- |
| Canvas poster specimen    | 32px / 1.15 / −0.03em / 600  | `text-3xl font-semibold tracking-tight`   |
| Section title             | 16px / 1.35 / −0.015em / 500 | `text-base font-medium`                   |
| Body                      | 14px / 1.5 / 0 / 400         | `text-sm`                                 |
| Inspector / control label | 12px / 1.4 / 0 / 400         | `text-xs`                                 |
| Micro label (uppercase)   | 11px / 0.08em tracking / 500 | `text-[11px] uppercase tracking-[0.08em]` |
| Numeric readout           | 11px mono, `tabular-nums`    | `font-mono text-[11px] tabular-nums`      |

Rules:

- Never scale a heading for decoration; 32px is the ceiling inside the product.
- Uppercase is reserved for micro labels and only with letter-spacing.
- Numbers in controls are right-aligned and tabular.

---

## 4. Shape, space and motion

| Token          | Value | Applies to                                                                                                           |
| -------------- | ----- | -------------------------------------------------------------------------------------------------------------------- |
| Card radius    | 2px   | Canvas artifacts, swatches, thumbnails                                                                               |
| Control radius | 4px   | Buttons, inputs, scrub fields, kbd                                                                                   |
| Segment radius | 5px   | Segmented control track (3px inner pill)                                                                             |
| Panel radius   | 8px   | Floating toolbar, popovers, toasts                                                                                   |
| Hairline       | 1px   | All structural borders                                                                                               |
| Spatial grid   | 8px   | Drag/resize snapping. The dot lattice is a fixed 24px tile (as on the home page); rules follow the canvas `gridSize` |
| Control height | 28px  | Toolbar buttons, compact inputs                                                                                      |
| Bar height     | 40px  | Top bar / board header                                                                                               |

Motion: 120–150ms, `ease`, and only `background-color`, `opacity`, `transform`,
`box-shadow`. Nothing that triggers layout, no spring, no bounce.

---

## 5. Components

**Buttons**

- Primary: `background: textPrimary`, `color: surface`, 4px radius, 32px (bar) /
  28px (compact), 12px label.
- Secondary: `background: surfaceSubtle`, 1px `border`, `textPrimary`.
- Ghost: transparent, `textSecondary`, no border; hover `surfaceActive`.
- Icon button: 28×28, 4px radius, 16px icon, `textSecondary`; selected uses
  `surfaceActive` background and `textPrimary` icon.

**Segmented control**

Track `surfaceSubtle` + 1px border, 5px radius, 0.5 (2px) padding. Active
segment: `surface` background, `textPrimary`, 3px radius, 1px soft shadow.
Inactive: transparent, `textSecondary`.

**Scrub input (numeric)**

28px tall, `surfaceSubtle`, 1px border (`selection` while dragging), 4px radius.
Label on the left in `textMuted` with `cursor-ew-resize`; value right-aligned
mono 11px. Dragging horizontally changes the value; a plain input click types it.

**Toggle**

Track 36×20px, fully rounded, `textPrimary` when on and `surfaceActive` when off;
14px thumb in `surface`; 150ms transform.

**Slider**

1px track in `border`, `selection` thumb, value shown as mono tabular readout.

**Keycap**

`surfaceSubtle`, 1px `border`, 3px radius, mono 10px, `textPrimary`.

**Card**

`surface`, 1px `border`, 2px radius, `shadowCard`. Selected: border becomes
`selection`; four 6px square handles on the corners, filled resize handle
bottom-right; a mono `W × H` pill in `selection`/`surface` 6px below.

**Floating toolbar**

40px tall bar, 8px radius, `glass` + `backdrop-filter: blur(10px)`, 1px `border`,
`shadowFloating`. Active tool: `textPrimary` background with `surface` icon.

**Canvas properties panel (the inspector)**

The board's settings island (`App-menu__left`) is the product's inspector, and the
place where the system is most legible at once: a floating panel — 208px, 8px
radius, one hairline, `shadowFloating` — never a card inside a card.

- **Sections are the unit.** No loose gaps: a 10px padding over a hairline rule
  separates Stroke, Background, Stroke width, Stroke style and the rest.
- **Captions are the canvas chrome's micro label:** mono 10px, uppercase,
  `0.08em`, `textMuted` — the same as the minimap header and the help sheet, so
  a control label never reads as body copy.
- **Every option is a 28px cell** at the 4px control radius: `surfaceSubtle` with a
  hairline at rest, `surfaceActive` on hover, and the chosen one is the _same ink
  pill as the active tool_ (surface-coloured glyph). Choosing "bold" and choosing
  "arrow" should feel like one kind of decision.
- **Swatches are 22px marks**; the current colour is promoted to a 28px cell
  because it is the control that opens the palette. The palette is another 8px
  island on a 5 × 28px grid, captions in the same mono micro label.
- **Values are mono, not prose.** Opacity is a 3px track with an ink fill and a
  12px ink thumb, and its value is a 10px tabular readout — no bubble.

**Minimap**

Floating, bottom-right of the canvas, 8px radius, `glass` +
`backdrop-filter: blur(10px)`, 1px `border`, `shadowFloating` — the same material
as the floating toolbar, because both float over the canvas.

- Header row 28px: `Overview` in mono 10px uppercase `textMuted`, and a 20px
  ghost icon button that hides the panel. It always reads as a _label_, never as
  a title — a minimap is a tool, not a destination.
- Map 156×104 with a 2px `card` radius, filled with `canvas` so it reads as a
  miniature of the surface it stands for, not another card.
- Elements: `textMuted` at 45 % opacity, no stroke. A viewport outline would fight
  the real one; a fill at this size reads as "stuff is here", which is all a
  minimap owes you.
- Viewport: the only ink — 1.25px `selection` stroke, `selection` fill at 4 %.
- Toggle below the panel: 28×28 icon button. On: `surfaceActive` + `textPrimary`.
  Off: `glass` + `textSecondary`, hover `surfaceActive`.
- The shortcut sheet's button stacks directly under the toggle, on the same
  28px grid (`board-help-button.tsx`). Excalidraw's own help island is hidden, so
  the bottom-right corner is the app's end to end; the sheet itself stays the
  fork's (there is no second shortcut list to maintain) and is themed in
  `apps/web/src/app/b/[id]/canvas.css`.
- The cluster clears Excalidraw's zoom and undo/redo island in the bottom-left
  rather than sitting on top of it. `presence:check` asserts that, so moving
  either side breaks loudly.

**Zoom and history**

The other end of the canvas chrome is the fork's zoom and undo/redo footer, drawn
with the same rules as the tool bar rather than upstream's: two `glass` islands,
8px radius, one hairline, `shadowFloating`, cells on the 28px control grid at the
4px control radius. They stay two islands because zoom changes the view and undo
changes the document; a 6px gap separates the concerns and 2px gutters separate
the cells, so the grouping reads without a divider.

- The level is a **value**, so it is mono 11px tabular — the same treatment the
  inspector gives opacity and the scrub fields give their numbers.
- Cells are quiet at rest and take `surfaceActive` on hover, like the minimap
  toggle. Undo and redo fade to `textMuted` when the history has nothing left,
  never to upstream's blue-grey.
- Both islands sit on the canvas's 12px inset, so the bottom-left and bottom-right
  chrome share a baseline instead of 16px against 12px.

**Top corners**

The main-menu trigger, the Library trigger and the laser island float at the
top of the canvas beside the tool bar, so they are the tool bar's material:
40px tall on the same line, `glass` + blur, one hairline, `shadowFloating`,
8px. Triggers rest in `textSecondary` and take `surfaceActive` on hover or while
their panel is open. The hint under the tool bar is 11px `textMuted`.

**Menus (main menu, context menu)**

Both are popovers: a floating panel (8px, hairline, `shadowFloating`, 4px
inset) of 28px rows at the 4px control radius, 13px labels.

- Hover is `surfaceActive`, never upstream's inverted ink bar. Ink means
  _chosen_; a pointer passing over a row has not chosen it.
- Shortcuts are keycap material: mono 10px, `textMuted`.
- Destructive rows (Delete, Reset) stay achromatic; the word warns.
- Captions inside the main menu (`Canvas background`, `Canvas grid`) are the
  inspector's micro label.

**Library sidebar**

A docked panel, not a popover: `surface`, hairline edge. Its Search/Library tabs
are the segmented control (a view, not a tool, so no ink pill); pin and close are
28px ghost buttons. Headings are micro labels, the empty state is one 13px
medium line over a 12px `textSecondary` hint, and library units are canvas
artifacts (2px, hairline, `selection` border when chosen). Upstream's
forever-pulsing "add" mark is static: motion answers an act, it never idles.

**Opening a board**

A board opens in two beats, and the second one is invisible. The room's snapshot
arrives, the canvas frames it, and only then is the whole layer — canvas, chrome
and all — dissolved in over 200ms. Nothing a person sees moves.

- Until then the screen is the canvas colour (`bg-canvas`, the same token the
  canvas paints its `viewBackgroundColor` with) and no words. An empty canvas is
  the wrong thing to show while the snapshot is in flight: it mounts at the scene
  origin, so the work is then framed by a jump, and the first thing anyone sees
  is a mistake correcting itself.
- Three 4px `textMuted` dots — the mark the agent rail already pulses — fade in
  only after 250ms. Most boards open sooner, and a mark that appears for one
  frame is worse than no mark: the point of the placeholder is calm.
- The chrome arrives with the board rather than over it, so no control is ever
  clickable while the thing it acts on is missing.
- Reduced motion drops the pulse and the dissolve; the board is simply there.
- A screen reader hears one `Opening the board` status; the dots are decoration
  and stay out of the tree.
- A guest at the door never sees it. The door is its own surface, and a board
  skeleton behind the veil would promise something the tab cannot have yet.

**Waiting at the door**

A guest who knocks on a public board gets a 320px card centred over a full-size
`glass` veil (`backdrop-filter: blur(10px)`), so the canvas behind reads as not
theirs yet. Mono 10px `Knocking` label, then `Asking to join` in 13px medium with
one sentence naming the host.

- `Joining as` carries the name the request was made with — it is what the host
  reads before answering — and a `Change` button on the 28px control grid. The
  rename is the same act as renaming once inside: the connection re-handshakes.
- The hint is mono 10px `textMuted`: `the host sees this name · keep this tab
open`. No spinner: the request is live, not loading.
- While it is up, the corner cluster and the agent dock are hidden, so the only
  thing on screen is the door.
- The same card, veil and all, is what a tab sees when the room is closed to it
  (`board-closed.tsx`): removed by the owner, refused at the door, no longer
  allowed in, or a board that is gone. Same shape because it is the same fact —
  this tab is not in the room — and the label, title and one button change with
  the close code. The roster and the canvas cursors are cleared first, so
  nothing behind the veil is pretending to be live.

---

## 6. What is deliberately not achromatic

Collaborator identity colours are **content**: they distinguish people, and
mapping an avatar to a cursor matters more than palette purity. They are the
only sanctioned colour in the chrome.

Each user gets one colour pair from `presenceColorForId` in `@qqdraw/shared`.
It is derived from the user id, so every client agrees, and it names both halves
upfront because they do different jobs:

| Use                                                             | Token        | Why                                                                                         |
| --------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------- |
| Avatar fill, canvas cursor, remote selection outline, name chip | `background` | Pastel (light enough for the cursor's charcoal name label and for a hairline-ringed avatar) |
| Avatar initials, borders                                        | `stroke`     | Darker partner of the same hue, readable as text                                            |

| Hue    | `background` | `stroke`  |
| ------ | ------------ | --------- |
| clay   | `#f6c6b8`    | `#b4462a` |
| amber  | `#f3dcaf`    | `#8a6417` |
| olive  | `#dce7b4`    | `#5f7327` |
| green  | `#bee4ce`    | `#2c6e4f` |
| teal   | `#b7e1e4`    | `#1b6673` |
| blue   | `#c3d6f5`    | `#35559c` |
| violet | `#d6ccf3`    | `#5b3e9e` |
| pink   | `#f2c6d8`    | `#9c3963` |

Rules:

- One colour per **user**, not per socket: reconnecting, or opening the same
  board in a second tab, keeps the identity.
- The avatar chip and the cursor must use the same entry. A user seeing a blue
  avatar and a green cursor will assume they are two people.
- Never use these hues for chrome (toolbars, buttons, status).
- Excalidraw derives its own cursor colour from a hash unless it is given
  `Collaborator.color`; the fork honours the supplied value, so pass it.
- In Carbon Dark the canvas is rendered by inverting it, so cursors are
  transformed as well. Identity chips apply the same
  `invert(93%) hue-rotate(180deg)`, which is what keeps a chip and its cursor
  the same colour in both modes. The palette itself is authored for light; do
  not add a second, dark palette.

### The cursor carries the tool

A remote cursor is drawn as the tool its owner is holding — arrow for selection,
I-beam for text, a marker for freedraw, the shape they are about to draw
otherwise. Upstream always draws the arrow; the glyph set is ours
(`vendor/excalidraw/packages/excalidraw/qqdraw/cursors.ts`).

Why it is worth the divergence: on a board with four people, "where is everyone"
is answered by the name label, but "what is everyone doing" is answered by the
tool. Someone holding the text tool is about to write, not point at your work.

Rules:

- **One colour**, the user's `background`; the glyph is a stroke over a white
  halo, exactly like upstream's arrow, so it survives any canvas beneath it.
- **Same grid as the icons** (24px, round caps), but simplified: a faithful copy
  of a 24px toolbar icon is a smudge at 13px. Icons are for a 24px button; a
  cursor is for a moving hand.
- **Selection is the arrow.** It is the resting state, and the arrow is what
  says "pointer", so it stays.
- **Unknown tool, arrow.** A peer running an older build sends no tool at all;
  a newer one may send a tool this build cannot draw. Both degrade to the arrow
  rather than to nothing.

### Agents are not people

Agents draw on the canvas too — a supervisor that partitions the work and one
cursor per worker — so the cursor vocabulary has to say what they are without
breaking the rule above that a hue means a person.

The rule is one line: **agents never take a collaborator hue.** Every agent wears
the same achromatic pair (`AGENT_CURSOR_COLOR` in `@qqdraw/shared`), a light grey
fill with a near-black stroke, so it keeps the two properties the person palette
was chosen for — a light fill under the charcoal name label, and a dark enough
partner for text — while reading as obviously not pastel.

That leaves the obvious problem: identical cursors cannot be told apart. So
agents are separated on axes that are not colour:

| Axis             | How it works                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Role label       | The cursor's name label already renders; an agent's reads `checkout`, `api`, `lead` rather than a person's name.                                         |
| Tool glyph       | A supervisor holds `frame` while it carves regions; workers hold `rectangle`, `arrow`, `text`. This is what says _what_ each one is doing.               |
| Behaviour        | The supervisor roams the whole board and hands off; a worker stays inside its own region. Movement is the clearest signal of the three.                  |
| Rail, not roster | Agents appear in their own compact rail with state and progress, never as rows in **Members**. A person's chip and an agent's badge must not look alike. |

Two consequences worth writing down:

- **Never give an agent a person's hue, and never give a person the agent grey.**
  The two palettes must not overlap, which is asserted in
  `presence.test.ts`.
- **A peer that says nothing is a person.** `kind` is optional on the wire so a
  peer from an older build still arrives, and it reads as a human — the same
  lenient default the tool takes.

`colorForPeer` is the only place that decides this, so a call site cannot forget
the rule. In Carbon Dark the existing `invert(93%) hue-rotate(180deg)` applies to
agent cursors and badges exactly as it does to a person's, because they are the
same element kinds with a different pair.

---

## 7. Implementation map

### App (`apps/web`)

`src/app/globals.css` defines the tokens as `--ds-*` on `:root` and overrides them
under `:root[data-theme="dark"]`; `@theme inline` exposes them to Tailwind:

| Token          | CSS var                | Tailwind                      |
| -------------- | ---------------------- | ----------------------------- |
| canvas         | `--ds-canvas`          | `bg-canvas`                   |
| surface        | `--ds-surface`         | `bg-surface`                  |
| surfaceSubtle  | `--ds-surface-subtle`  | `bg-surface-subtle`           |
| surfaceActive  | `--ds-surface-active`  | `bg-surface-active`           |
| glass          | `--ds-glass`           | `bg-glass`                    |
| border         | `--ds-border`          | `border-line`                 |
| borderStrong   | `--ds-border-strong`   | `border-line-strong`          |
| textPrimary    | `--ds-text-primary`    | `text-ink`                    |
| textSecondary  | `--ds-text-secondary`  | `text-secondary`              |
| textMuted      | `--ds-text-muted`      | `text-muted`                  |
| selection      | `--ds-selection`       | `bg-ink` / `border-selection` |
| shadowCard     | `--ds-shadow-card`     | `shadow-card`                 |
| shadowFloating | `--ds-shadow-floating` | `shadow-floating`             |
| card radius    | —                      | `rounded-card` (2px)          |
| control radius | —                      | `rounded-control` (4px)       |
| panel radius   | —                      | `rounded-panel` (8px)         |

Theme is switched by setting `data-theme="dark"` on `<html>`; `ThemeProvider`
(`src/components/theme/theme-provider.tsx`) owns that, persists the choice to
`localStorage`, and an inline script in `layout.tsx` applies it before first paint
so there is no flash.

Canvas overlays follow the same split as the rest of the app: components in
`src/components/board/` draw, `src/lib/` holds anything worth reasoning about on
its own. The minimap is the current example — `board-minimap.tsx` only draws,
while `src/lib/board-overview.ts` owns the union/pad/fit/map↔scene maths, and
`src/lib/preferences.ts` reads per-browser flags through
`useSyncExternalStore` for the same reason the theme does (the server cannot know
them, and a default rendered first would flash).

Canvas _chrome_ is themed in two places, deliberately. The fork's token map
supplies the canvas variables and the tool island; `apps/web/src/app/b/[id]/canvas.css`
restyles the surfaces the fork composes out of its own components — the
properties panel, the colour palette, the help sheet. It is imported only by the
board route, right after the fork's `index.css`, so the ~140 KB canvas stylesheet
never ships to the landing page, the gallery or the admin. The fork is a separate
repository, so anything expressible as an override stays on this side of the
line, and that file always goes one class deeper than upstream rather than
editing it. Page-level rules follow the same rule: `src/app/landing.css` is
imported only by the landing route.

### Canvas fork (`vendor/excalidraw/packages/excalidraw/qqdraw`)

Excalidraw's chrome is driven by its own CSS variables, so the design tokens are
mapped onto them in `qqdraw/theme.scss`:

| Design token   | Excalidraw variable(s)                                                         |
| -------------- | ------------------------------------------------------------------------------ |
| canvas         | `viewBackgroundColor` passed by `excalidraw-stage.tsx`                         |
| surface        | `--island-bg-color`, `--default-bg-color`, `--input-bg-color`                  |
| surfaceSubtle  | `--color-surface-low`, `--color-surface-mid`, `--popup-secondary-bg-color`     |
| surfaceActive  | `--color-surface-high`, `--button-hover-bg`                                    |
| border         | `--default-border-color`, `--dialog-border-color`, `--qq-hairline`             |
| borderStrong   | `--color-border-outline-variant`                                               |
| textPrimary    | `--color-on-surface`, `--color-primary`, `--color-selection`, `--qq-active-bg` |
| textSecondary  | `--qq-text-secondary` (our own chrome only; upstream has no equivalent)        |
| textMuted      | `--color-muted`, `--keybinding-color`                                          |
| card radius    | `--border-radius-md`                                                           |
| control radius | `--border-radius-lg` / `--qq-radius-tool`                                      |
| floating bar   | `.App-toolbar` (glass, 8px, `shadowFloating`)                                  |

The mapping is declared on `.excalidraw, .excalidraw.theme--dark`, not on
`.excalidraw` alone. Upstream sets its dark values on `.excalidraw.theme--dark`,
which outranks a bare `.excalidraw`, so a light-only mapping silently loses in
Carbon Dark (violet primary, blue selection, `#232329` islands). The same holds
for any token `canvas.css` sets on the app side: list both selectors.

Two tokens are consumed by the canvas _renderer_ rather than by CSS, because the
background is painted into the canvas: `gridLine` and `gridDot` are the
`CANVAS_GRID` constants in `qqdraw/canvas-grid.ts`, used by
`renderer/staticScene.ts`. Only light values exist there; Carbon Dark is a CSS
inversion of the whole canvas, so the lattice inverts with the paper.

Icons live in `qqdraw/icons.tsx` on a 24px grid, stroke-only, 1.6 weight, round
caps — the same restraint as the rest of the system. Remote cursor glyphs live in
`qqdraw/cursors.ts`, authored on the same grid and derived from the same shapes.
The fork's own rule is that `theme.scss` must stay the last CSS import in
`index.tsx` (see [`fork.md`](./fork.md)).

---

## 8. Where the system lands in qqdraw

The reference shell above is the vocabulary; qqdraw applies it to the surfaces it
actually has. Nothing here re-implements the canvas — Excalidraw owns that — so
the mapping is explicit:

| System element               | qqdraw surface                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| 40px top bar                 | Gallery header (`apps/web/src/app/page.tsx`): breadcrumb, theme toggle.                   |
| 40px board bar               | `board-header.tsx`: back, editable title, mono status, presence, share, theme.            |
| Segmented / compact controls | Buttons and toggles at 28px height, 4px radius, hairline borders.                         |
| Canvas background picker     | Fork menu control (`qqdraw/CanvasGridSwatch.tsx`): 5px track, 3px inner pill, 28px tall.  |
| Floating toolbar             | The fork's tool island: glass, 8px radius, `shadowFloating`, active tool = ink pill.      |
| Inspector column             | The canvas properties panel (`App-menu__left`), restyled in `canvas.css` — see §5.        |
| Help dialog                  | Excalidraw's shortcut sheet, opened from `board-help-button.tsx`, themed in `canvas.css`. |
| Canvas cards                 | Excalidraw elements. Selection outline and handles use `selection` (ink).                 |
| Board list cards             | `board-grid.tsx`: 2px radius, hairline, `shadowCard`, mono metadata.                      |
| Collaborator chips           | `presence-bar.tsx` — the one sanctioned colour, see §6.                                   |

Things the reference mockup has that qqdraw deliberately does **not** rebuild:
its own canvas engine, its own layer list, and its own zoom HUD. Excalidraw
provides equivalents; duplicating them would put two canvases in one product.

---

## 9. Don't

- Don't introduce an accent hue "just for the active state".
- Don't use 8px radii on controls, or pills for buttons that aren't toggles.
- Don't add shadows to inline/static elements.
- Don't animate layout properties, and don't exceed 150ms.
- Don't put colour behind text or in status dots; use `textSecondary` and words.
- Don't nest a bordered card inside another bordered card.
