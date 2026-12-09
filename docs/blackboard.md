# The blackboard — recognised sketches, geometry and graphs

Two things a teaching blackboard may do that a whiteboard does not:

- **Sketch to geometry.** A rough drawing of a triangle or a cube becomes a
  clean shape, can be opened as a solid you can turn, and can show its vertices,
  edges, faces and angles on demand.
- **Handwriting to maths.** A handwritten equation or function is read, set as
  an equation, and plotted — with the plot following a variable when its value
  changes.

This file is the plan, the reasoning, and the places in the code each piece
lands. It is written to be executed in phases that each leave the app working.

> **Status:** Phases 1–4 are code-complete: the vision transport and its
> harness, the geometry path, equations with static plots, and the graph editor
> with parameter sliders over a plot you can pan, zoom and read a point from.
> The graph editor is app-level (double-click the plot) and commits on Apply, not
> per tick. Phases 5–6 are not started. There is still no live-model or browser
> end-to-end test: the route is exercised with scripted stubs and hand-written
> fixtures until a key and a browser are available.
> §9 is the order of work; §10 is what this deliberately does not attempt.

---

## 1. What already exists

More than half of this is already in the repository, in a form that can be
reused rather than rebuilt:

| Piece                               | Where                                                                                   | What it gives us                                                                                                 |
| ----------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| OpenAI-compatible planner transport | `apps/server/src/agent/planner.ts` (`fetchChatTransport`)                               | The endpoint, retry, JSON extraction and timeout. Vision is a content-shape change, not a second provider.       |
| Model configuration                 | `apps/server/src/env.ts` (`AGENT_LLM_BASE_URL`, `AGENT_LLM_API_KEY`, `AGENT_LLM_MODEL`) | DeepSeek 4.1 Flash already points here.                                                                          |
| TeX → SVG, no DOM                   | `apps/server/src/agent/math.ts` (`parseMath`, `layoutMath`)                             | The hard half of "render the equation". Already refuses `require` and `color`, already reports the failing line. |
| Element builders + files            | `apps/server/src/agent/build.ts` (`buildMath`, `mathFiles`, `buildArtifact`)            | The shape a recognised answer should land in.                                                                    |
| Room authoring + broadcast          | `apps/server/src/agent/run.ts` (`roomBoard`, `LocalOrchestrator`)                       | Not needed for this feature — see §4 — but the broadcast path is the one to imitate.                             |
| Ask gating                          | `apps/server/src/realtime/ws.ts` (`askBudget`, `aiCapabilityFor`, `askLimitFor`)        | Sign-in, platform switch, per-account allowance. Recognition must use the same gates.                            |
| Selection and export                | `apps/web/src/components/board/excalidraw-stage.tsx` (`exportScene`, `addElements`)     | How to turn strokes into a crop and how to put elements back.                                                    |
| Image shrinking                     | `apps/web/src/lib/images/shrink.ts`                                                     | Reuse for the crop, at a ceiling suited to OCR rather than to display.                                           |
| Overlay in scene coordinates        | `apps/web/src/components/board/board-comments-layer.tsx`                                | The precedent for an interactive layer that sits on the canvas without living in it.                             |

What is missing: a vision request, a recognition vocabulary, a plot, a solid,
and the interaction that sits on top of the result.

---

## 2. The load-bearing decision

Do **not** make a solid or a graph a custom canvas element. Excalidraw has no
renderer extension point, and anything drawn as an overlay is invisible to
`exportToBlob`, to other people, and to undo.

A recognised artifact is an **image element whose parameters travel in
`customData`**:

```jsonc
// element.customData.qqdraw
{
  "v": 1,
  "kind": "geometry", // or "graph"
  "spec": {/* see §5 and §6 */},
  "camera": { "yaw": 0.6, "pitch": 0.35, "zoom": 1 },
  "source": ["stroke-id-1", "stroke-id-2"],
}
```

The image is what everybody sees, what exports, and what the minimap counts. The
`customData` is what makes it reopenable and re-editable. Double-clicking the
image opens an app-level editor that reads the spec, renders live, and writes a
new snapshot back on close.

What ships today is a `recognition` object under `qqdraw` rather than one `spec`,
because the set equation and its plot share one vocabulary and are told apart by
`role`:

```jsonc
// element.customData.qqdraw.recognition
{
  "kind": "equation",
  "role": "plot", // or "equation"
  "latex": "y = a x^2 + b",
  "expression": "a*x^2 + b",
  "variables": ["a", "b"],
  "values": { "a": 1, "b": 1 },
  "view": { "xMin": -10, "xMax": 10 },
  "plot": true,
  "confidence": 0.86,
}
```

`v`, `camera` and `source` above are reserved for the solid phase and are not
written yet; a geometry result carries its own `recognition` fields.

Everything else then falls out for free: collaboration (it is an ordinary
element update), undo (the swap is a captured local update), persistence (jsonb,
already), and export (the image is already in the scene).

The cost of this choice is that the artifact is _not_ live in place. That is
accepted for phases 1–5, and revisited in phase 6 if inline touch matters enough
to pay for an overlay that has to keep its own fallback image in sync.

---

## 3. The recognition turn

Recognition is a **stateless request** with three parts in and three parts out:

```
POST /api/boards/:id/recognize
{ image: dataURL, box: {x,y,width,height}, mode: "auto" | "geometry" | "math", source: [elementId] }
  → { artifact, elements, files }
```

- **In.** A PNG crop of the selection (not the viewport), the selection's bounds
  in scene coordinates, a mode, and the ids the crop came from. `auto` lets the
  model classify; the toolbar sends an explicit mode because the button already
  says which one the person wants. `source` is what the route bounds (200
  elements) and what the client tombstones; the server never trusts the ids for
  access, only for a limit.
- **Out.** The validated artifact spec, the scene elements built from it, and
  any files (an SVG for an equation, a PNG for a plot). The client deletes the
  source strokes and inserts these; the existing change scanner broadcasts the
  result.

Why a route and not a WebSocket message: recognition does not need the room, a
turn record, a cursor, or a supervision rail. It is one person's edit that
produces elements, and the elements then travel on the normal wire. Keeping it
off `/ws` also means the room's one-agent-turn slot is never held by a two-second
OCR call.

Why the server builds the elements: `build.ts` already owns ids, versions and
files, and the plotting/TeX work happens there anyway. The client should not
learn a second element vocabulary. Indices are the exception: the elements
arrive with `index: null` and the client inserts them in array order, because
the canvas assigns the keys when it takes them. The other exception is the solid
snapshot, which needs a browser (§5.3).

### 3.1 Gates

The route repeats the ask gates rather than inventing a second policy:

1. `boardForViewer` — the same authority `GET /api/boards/:id` uses.
2. `aiCapabilityFor` / `getPlatformSettings` — the platform switch and the
   account allow-list.
3. `askBudget` — shared with `ask`, because both cost a model call. A separate
   budget would be a second number to explain and a second way to overspend.

Signed-out visitors are refused, as they are for `ask`.

### 3.2 Limits

| Limit                    | Value                                                 | Why                                                                                                                                                      |
| ------------------------ | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crop longest edge        | 1280 px, WebP (PNG where the canvas cannot encode it) | Enough for OCR; four times smaller on the wire than a retina capture.                                                                                    |
| Crop image               | 4 MB decoded                                          | The route's JSON body cap is 6 MB, because base64 adds a third; a larger body is refused before parsing.                                                 |
| Source elements          | 200                                                   | A selection large enough to be a page is not a sketch.                                                                                                   |
| Vertices / edges / faces | 64 / 128 / 64                                         | A teaching solid, not a mesh.                                                                                                                            |
| Functions per graph      | 8                                                     | More is a plotter, not a sketch.                                                                                                                         |
| Expression length        | 240 characters                                        | Same reasoning as a TeX line in `math.ts`.                                                                                                               |
| Deadline                 | 15 s                                                  | The planner may take 60 s; a crop is a two-second question, and a board should not wait a minute for one. A timeout is a decline, never a partial board. |

Every limit is enforced on the **server**, in the module that validates the
model's answer — a client-side limit is a suggestion.

### 3.3 Failure

A failed recognition changes nothing. The crop is discarded, the strokes stay,
and the person is told which failure it was:

- `not-recognised` — the model saw no shape or no equation, or answered with
  something that is not one of the kinds.
- `too-complex` — a spec over the limits.
- `invalid-expression` — the maths was set but its plottable form uses a token
  this build does not draw (a member access, an `import`, an undeclared name).
  The message names the token.
- `model-unavailable` — a timeout or a 5xx. A missing key is refused at boot
  instead: a switch that promises vision and cannot reach a model is worse than
  one that is plainly off.
- `ai-disabled` / `ai-not-allowed` / `agent-rate-limited` — the existing codes.

The transport names these `unreadable`, `unavailable` and `bad-image`
(`apps/server/src/agent/vision.ts`); the route translates them into the
person-facing names above, so a transport error never reaches the board as a
string.

A malformed answer is retried once with the same image and a repair instruction
(the pattern `planner.ts` already uses), then declined. Never draw a partial
solid.

---

## 4. The swap, and why undo still works

The client performs the edit locally:

1. `exportToBlob` on the selected elements at the selection's exact bounds
   (`getCommonBounds`, no export padding) and downscale to a 1280 px longest edge.
   Exact bounds matter twice: the crop's pixels and the box the server maps into
   must be the same rectangle, and a stroke's `x`/`y` is its first point rather
   than its top-left.
2. `POST` the crop and the union box.
3. On success, `api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY })`
   with the source strokes tombstoned and the new elements appended.
4. `scanLocalChanges(...)` — the same call `addElements` makes — so the room
   receives it.

Because the update is captured, `Cmd+Z` restores the strokes and removes the
artifact. Because it is local, `merge` treats it like any other edit: no turn
record, no agent cursor, no second undo system.

The `agent` flag is not available to a client `elements` message at all (it is
set by the server on the messages it authors), so the result lands as an ordinary
edit. This was the person's action; the model chose the vertices.

---

## 5. Geometry

### 5.1 What the model is asked for

One JSON object, strictly typed, coordinates **normalised to the crop's box**
(`0..1`, origin top-left). Normalising is what lets a recognised sketch be
replayed at any zoom and placed at the same spot as the ink it replaces.

```jsonc
{
  "kind": "geometry",
  "shape": "polygon" | "solid",
  "solid": "cube" | "cuboid" | "prism" | "pyramid" | "cylinder" | "cone" | "sphere",
  "vertices": [{ "x": 0.1, "y": 0.8, "z": 0.0, "label": "A" }],
  "edges": [[0, 1], [1, 2]],
  "faces": [[0, 1, 2, 3]],
  "labels": { "vertices": true, "edges": false, "angles": true },
  "confidence": 0.0
}
```

`z` is optional for a 2D drawing; for a solid it is the model's inferred depth
and is what makes the cube a cube rather than a hexagon. The server refuses an
edge or a face that names a vertex it does not have, or a face with fewer than
three sides.

The prompt is written as a designer's brief, not an OCR instruction: _"Complete
the drawing into the shape it is clearly meant to be. A hand-drawn triangle
becomes a triangle. A box with three visible faces becomes a cuboid. Do not
invent a shape that is not there; if it is not recognisable, answer
`{ \"kind\": \"none\" }`."_

### 5.2 The 2D result

`polygon` builds one Excalidraw `line` (closed points) or a `rectangle` where
the fit is exact, with vertex letters as free text labels — a corner label has no
container to bind to. This is the "completes a rough drawing into a clean shape"
half, and it is the cheap half: it needs no 3D and no new interaction, which is
why it ships first.

Angles are computed in `geometry.ts` from adjacent edges and written as text at
the vertex. Only a triangle or quadrilateral gets them, in whole degrees,
skipping corners under 5° or over 175°: a many-sided polygon's angles are noise,
and `37.4°` is harder to read than the shape it labels.

### 5.3 The solid

`solid` builds:

- an image element — the snapshot — plus
- `customData.qqdraw.spec` — the vertices, edges, faces and labels.

The snapshot is rendered **in the browser**, in the editor, at commit time
(`canvas.toBlob` → `addFiles` → image element). The server has no canvas; asking
it to rasterise would mean a native dependency for one image.

### 5.4 The viewer

`apps/web/src/components/board/artifact-3d.tsx`, opened by double-click:

- **Projection.** Orthographic by default, perspective behind a toggle. A
  hand-rolled matrix (yaw, pitch, zoom) over `vertices` produces screen points;
  no `three` for a dozen edges. Add `three` only if shading is later wanted.
- **Turn.** Drag rotates; wheel/pinch zooms. Camera is written back to
  `customData` on close, so reopening resumes the view.
- **Highlight.** Tap a projected face, edge or vertex (point-in-polygon against
  the projected face, nearest edge within 8 px, nearest vertex within 10 px,
  topmost first). The hit is highlighted, its label appears, and its neighbours
  dim.
- **Angles.** Selecting a vertex shows every angle at it; selecting an edge
  shows its length.
- **Close.** Snapshot the current camera into the image element. Escape cancels
  and restores the previous snapshot.

Hit-testing must respect depth order, or a back face steals taps from a front
one. That is one sort by centroid z, and it is the only subtle part.

---

## 6. Maths and graphs

### 6.1 What the model is asked for

```jsonc
{
  "kind": "equation",
  "latex": "y = 2x + 3",
  "expression": "2x + 3",
  "variables": [],
  "plot": true,
}
```

Two output fields rather than one: `latex` is for setting the equation,
`expression` is for plotting. They are not the same language, and asking one
field to be both is how a plot of `\frac{1}{2}` breaks.

A function with parameters returns them named:

```jsonc
{
  "kind": "equation",
  "latex": "y = a x^2 + b",
  "expression": "a*x^2 + b",
  "variables": ["a", "b"],
  "plot": true,
}
```

### 6.2 Validation before anything is drawn

`expression` is parsed on the server by the same parser the client will use
(`mathjs`), against a whitelist: arithmetic, powers, roots, trig, log/exp, abs,
min/max, and the named parameters. There are no comparison operators, no
assignment, no member access, no function definition, no `import`. A refusal
names the offending token the way `math.ts` names an offending TeX command.
`ln` is allowed and supplied as `Math.log` at evaluation time, because mathjs
names the natural log `log`.

A declared parameter is legal as a symbol. It is drawn immediately with a
starting value of 1, and the graph editor's sliders move it; an undeclared name
is still refused, because it is a name nobody defined.

This is the one place a model's output is executable in spirit, so the rule is
the same as the rest of the repository: parse into an AST we own, evaluate with
a bounded evaluator, never `eval`.

### 6.3 What lands on the board

| Part         | Built by             | Shape                                                      |
| ------------ | -------------------- | ---------------------------------------------------------- |
| The equation | `math.ts` (existing) | SVG file → image element                                   |
| The plot     | new `plot.ts`        | SVG → image element                                        |
| The spec     | `customData`         | kind, role, latex, expression, variables, plot, confidence |

The plotter is small and deterministic: sample 600 points across a fixed
`[-10, 10]` view, split the polyline where the function is undefined or jumps,
draw axes and ticks, and emit an SVG. Sampling also gives the y-range for an
auto-fit. It runs in Node for the initial plot and in the browser for slider
updates, from one module in `packages/shared/src/plot.ts` so the two cannot
disagree. There is no grid yet; Phase 4 can add one with the graph artifact.

Whether the response's `artifact.plot` is true comes from the same place the
elements do: a curve was actually sampled. Compiling an expression is not
enough — some allowed expressions (say `sqrt(-|x| - 1)`) never yield a finite
sample, and must report no plot rather than an empty one.

### 6.4 Variables that move

Double-click the plot image → `graph-editor.tsx`:

- a slider per parameter, over a fixed `[-10, 10]` window for now (inferring a
  range from the equation's other constants is still open);
- the curve re-samples locally on `input` (cheap: 600 points, one path), using
  the same shared `renderGraph` the server used for the first draw;
- **commit on Apply**, not per tick — a slider drag must not write 60 element
  versions or 60 broadcasts;
- the same plot element is updated (new `version`, new `versionNonce`, new file),
  so collaborators see the curve move rather than a second graph appear, and
  undo steps back one value.

The plot is also the window: drag it to pan, scroll to zoom about the pointer,
and double-click to reset. `−`, `+` and `fit` do the same without a trackpad, and
`fit` asks the fitter to run again. A pan or zoom stores `view.xMin/xMax` and,
for the first time, `view.yMin/yMax` — an element with no y range is one nobody
has zoomed, which is what keeps the first draw, and every element written before
this, auto-fitting instead of clipping a curve to a window it never chose. The
controls are `PLOT_PADDING`-aware, so a hovered pointer maps to the same scene
point the curve was drawn through; the readout evaluates through `graphValueAt`
for the same reason a slider uses `renderGraph` — the number under the pointer
and the line under it cannot disagree.

The set equation image stays as written (`y = a x^2 + b`); only the curve and the
stored `values` change. Substituting the numbers into the typeset line would
mean a browser-side TeX renderer, which is deferred.

The parameters and their current values travel on the plot element:
`customData.qqdraw.recognition = { kind:"equation", role:"plot", expression,
variables, values, view, … }`. Reopening reads them back through
`graphSpecFromCustomData`.

### 6.5 Graphs the agent draws

A graph asked for in words is the same element as a graph recognised from a
photo. `{"op":"plot","expression":"A*sin(x)+B","variables":["A","B"]}` in a
sketch becomes an SVG file and an image element carrying the spec above, so
double-clicking it opens the sliders a recognised curve opens. The other answer —
axes drawn as lines with the curve as a freedraw — is a picture of a graph, and
nothing on it can be moved.

The sketch parser is the gate for that path: an expression outside the allow-list
is refused with the offending token named, one that never mentions `x` is refused
as "not a function of x", and one with no finite sample anywhere over `[-10, 10]`
is refused rather than drawn as an empty box. Each of those is a sentence the
model's one repair attempt can act on. A parameter the expression never uses is
accepted and simply gets no slider.

---

## 7. Where the pieces live

| Piece                                              | File                                                  |
| -------------------------------------------------- | ----------------------------------------------------- |
| Vision request (image parts, JSON schema, timeout) | `apps/server/src/agent/vision.ts`                     |
| Geometry prompt, schema, limits, validation        | `apps/server/src/agent/recognize.ts`                  |
| Equation prompt, schema, validation wrapper        | `apps/server/src/agent/equation.ts`                   |
| Equation + plot elements and files                 | `apps/server/src/agent/equation-build.ts`             |
| Geometry maths (angles, adjacency, normalisation)  | `packages/shared/src/geometry.ts`                     |
| Expression allow-list + evaluation                 | `packages/shared/src/expression.ts`                   |
| Plot sampling + SVG                                | `packages/shared/src/plot.ts`                         |
| Graph spec, render, element customData             | `packages/shared/src/graph.ts`                        |
| Artifact spec types, parsers, version              | `packages/shared/src/artifact.ts`                     |
| Route (gates, budget, body)                        | `apps/server/src/routes/recognize.ts`                 |
| Selection crop + request/apply                     | `apps/web/src/lib/recognition.ts`                     |
| Selection action (Clean up, Graph, preview)        | `apps/web/src/components/board/selection-actions.tsx` |
| Graph preview + SVG data URL                       | `apps/web/src/lib/artifact/graph.ts`                  |
| Graph editor (sliders, pan/zoom, hover, commit)    | `apps/web/src/components/board/graph-editor.tsx`      |
| 3D projection + hit-testing                        | `apps/web/src/lib/artifact/solid.ts`                  |
| 3D editor                                          | `apps/web/src/components/board/artifact-3d.tsx`       |
| Env (vision model override)                        | `apps/server/src/env.ts`                              |

The fork is not touched. If a phase seems to need `vendor/excalidraw`, re-read
`docs/fork.md` §4 first — the imperative API has answered every question so far
(the minimap is the precedent).

### 7.1 Configuration

| Variable               | Default           | Meaning                                                                                                      |
| ---------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------ |
| `AGENT_VISION_MODEL`   | `AGENT_LLM_MODEL` | The model that reads crops. Separate so the planner can stay text-only and cheap.                            |
| `AGENT_VISION_ENABLED` | follows the key   | `0` stops recognition without removing the key; `1` without a key is a boot error, like `AGENT_PLANNER=llm`. |

---

## 8. What a person sees

**Clean up a drawing.** Select the strokes → a "Clean up" action appears →
choose _Shape_ or _3D_ → the strokes are replaced, in place, by a clean shape or
a solid. `Cmd+Z` puts the ink back.

**Turn a sketch into a graph.** Select handwriting → _Graph_ → the equation and
its curve land beside the ink, which is removed. Double-click the curve → drag
`a` → the curve changes shape → Apply → everyone sees the new curve. Escape or
Cancel leaves the board untouched.

**Nothing is recognised.** The action reports which failure it was and leaves
the board untouched. There is no half-drawn solid to delete.

---

## 9. Phases

Each phase ends with the app working and the suite green.

### Phase 1 — Vision transport and fixtures

`vision.ts` + `AGENT_VISION_MODEL` + a recorded-fixture harness. No UI, no route.

- Widen the chat content type to carry `image_url` parts; keep the existing
  text path byte-identical.
- A fixture directory holds crops and the answers recorded against them, so the
  suite never calls the network.
- **Accept:** a replay test feeds every checked-in fixture through
  `parseCropReading` and holds it to its `expect`; a manual run
  (`bun run --cwd apps/server vision:probe <png>`) prints the model, the
  reading, the raw answer and the elapsed time. `--record <name>` turns a real
  answer into a fixture; the checked-in ones are hand-written until a key is
  available, and say so.

### Phase 2 — Clean 2D shapes

`recognize.ts`, `packages/shared/geometry.ts`, the route, and the selection
action. `mode: "geometry"`, `shape: "polygon"` only.

- **Accept:** a hand-drawn triangle becomes a three-point closed line at the
  ink's bounds; a rectangle becomes a rectangle; a scribble is declined with
  `not-recognised`. Undo restores the strokes. A second tab receives the result
  without a reload.

### Phase 3 — Equations and static plots

`expression` validation, `plot.ts`, `buildMath` reuse, preview-before-commit.

**Status: code-complete.** No live model key in this environment, so the model
calls are exercised through hand-written fixtures and a scripted `Vision`; the
end-to-end path against a real model is untested.

- **Accept:** `2x + 3` becomes a set equation and a plot; a matrix sets but is
  not plotted, and says so; an expression outside the whitelist is refused by
  token, not drawn. A parameterised line (`a*x^2 + b`) plots with default values,
  which Phase 4's sliders then move.

### Phase 4 — Graph artifact

`customData`, the graph editor with sliders, commit on Apply.

**Status: code-complete.** Double-clicking a plot opens `graph-editor.tsx`; the
curve re-samples in the tab while a slider moves or the window is panned, and
only Apply writes a new element version and file. The route-level harness stubs
the model, so the slider-to-broadcast path is typechecked and unit-tested but not
driven in a browser.

- **Accept:** reopening a graph restores its expression, parameter values and
  view; dragging `a` and pressing Apply writes one new version, not sixty;
  another tab sees the curve move; export contains the committed snapshot. A pan
  or zoom is part of that view: it survives reopen and arrives as the same one
  update, and `fit` returns the graph to auto-fitting.
- **Deferred:** inferring a slider's range from the equation's other constants;
  substituting the values into the typeset equation line (needs a browser TeX
  renderer).

### Phase 5 — Solid artifact

`artifact-3d.tsx`, projection, hit-testing, snapshot on close.

- **Accept:** a cube is rotatable; tapping a face highlights only that face; a
  back face cannot be tapped through a front one; the camera survives reopen;
  the exported PNG matches the last committed view.

### Phase 6 — Inline touch (only if phase 5 says it is worth it)

An overlay that draws the solid from `customData` directly on the board, with
the image as its export fallback. This is the phase that buys "highlight by
touch without opening anything", and it is the phase that costs: two sources of
truth for where the ink is, and pointer conflicts with canvas drag.

- **Accept:** tapping a face on the board highlights it; panning still pans;
  selecting still selects; export is unchanged.

---

## 10. Deliberately not in this plan

- **Arbitrary mesh reconstruction.** "Sketch any object, get a 3D model" is a
  research problem. The solid catalog is the product.
- **Live recognition while drawing.** One vision call per stroke is slow and
  expensive, and a board that reflows under the pen is not a blackboard.
- **A step-by-step solver.** Recognition reads what is written; it does not do
  the algebra. The existing agent's `math` mode already writes worked steps when
  asked.
- **Handwriting that is not maths.** Notes stay notes.
- **Perspective-correct textures and materials.** Wireframe with face wash is
  the teaching idiom, and it is what exports cleanly.

---

## 11. Decisions to take

| #   | Question                                 | Recommendation                                                                                            |
| --- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| D1  | Route or WebSocket?                      | HTTP route. No room, no turn slot, no cursor.                                                             |
| D2  | Who builds elements?                     | The server, except the solid snapshot (browser).                                                          |
| D3  | Modal or inline first?                   | Modal. Inline is phase 6 and is the expensive one.                                                        |
| D4  | `mathjs` or our own parser?              | `mathjs`, lazily imported, with a whitelist. Writing a safe parser is a week we should spend on accuracy. |
| D5  | One budget or two?                       | One. Both actions cost a model call; two numbers is a support question.                                   |
| D6  | Does recognition count as an agent turn? | No. It is a local edit; undo is `Cmd+Z`, not "undo turn".                                                 |

---

## 12. Privacy and cost

The crop leaves the server for the model provider. That is a new fact about the
product and it belongs in the same place the agent's behaviour is described
(`docs/agent.md`), not buried in a settings screen. The existing platform switch
already decides whether a deployment talks to a model at all; recognition must
be covered by it, not beside it.

Cost is one call per action, a few thousand input tokens at the crop's ceiling.
The hourly allowance already exists and should bound it. Because a person can
trigger this far more often than they ask the agent, the budget check must run
**before** the crop is uploaded, not after the answer comes back.
