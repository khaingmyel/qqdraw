# The agent

Ask for a drawing or a diagram and a small team draws it on the board while you
watch.

There is one supervisor and up to five workers. The supervisor decides what the
request is made of, reserves the space, and then the workers fill it in.

## Asking from a board

A signed-in person types a request into the dock at the bottom left of the
board. The rail above it appears when a turn starts and stays until it is
dismissed: while the turn runs it shows what each agent is doing, and once the
turn ends it becomes a receipt with the one thing left to do — undo the work,
or ask again.

A guest can draw on a public board but cannot ask the agent, because a turn
costs money and takes seconds. One turn runs per room at a time: a second asker
is told the agent is still drawing rather than queueing behind someone else.

If the asker disconnects, the turn stops. What was already drawn stays.

## Three kinds of answer

The planner answers in one of three modes, and the choice is the interesting part.

A **diagram** is a system, a process or an outline: parts and the relationships
between them. It comes back as regions of nodes and edges, and code lays it out.
That is why the boxes do not overlap and the arrows leave a border instead of
disappearing under a shape.

A **sketch** is a picture: a shape, an object, a scene, a table, a few words. It
comes back as primitives — rectangle, ellipse and diamond, a grid, plus text and
arrows — and code places them. "Draw a big circle in the centre" is one ellipse,
not a flow of boxes. "Draw a cat" is a head, two ears, a body, eyes and a nose.
"Draw a periodic table" is one grid, not four boxes naming the blocks.

Asking for a circle must never produce a grid, and asking for an architecture
must never produce a scatter of shapes. The prompt states both rules, and the
schema makes the difference explicit rather than leaving it to chance.

An **edit** is a change to what is already there: bigger, moved, blue, renamed,
deleted. See [Editing](#editing) below.

A sketch turn is one worker, drawing one action at a time: the cursor travels to
where the next primitive goes, that primitive lands, then it moves on. A drawing
that appears in one frame is a paste; the same drawing, made part by part, is
someone working.

### What a sketch may say

The model still never sees a coordinate. It says what to draw and roughly where:

- `shape` — `rectangle`, `ellipse`, `diamond`
- `text` — words, at a size that is a word rather than a number
- `grid` — a table: `columns`, `rows`, and a cell per entry, addressed by
  column and row
- `connect` — an arrow between two shapes it named
- `line` — a straight rule or a polyline: an axis, a separator, an underline,
  a leader
- `freedraw` — a hand-drawn stroke: a scribble, a curve, a circle drawn round
  something

Placement is an anchor (`center`, `top-left`, `right`…) and/or `x`/`y` as
fractions of the view. Size is `small`, `medium`, `large` or `full`, relative to
what the asker can see; "big" means `large`. Style is a named colour plus
`dashed`, `rounded`, `opacity` and `angle`. Everything stays inside the view: a
shape is fitted to it, and a stroke that would hang off it is moved back in
rather than squashed.

### Strokes

A stroke is its own primitive for the same reason a grid is: the alternative is a
thin rectangle or a run of tiny ellipses, which is not what a person drawing a
line produces.

`line` is either a rule — `length` as a fraction of the view's width, centred on
its anchor, `angle` in degrees from level — or a polyline, given as `points`.
`freedraw` is a hand-drawn stroke: its `points` are offsets from the anchor
between -1 and 1, in the order a hand would move, and `size` sets how heavy the
stroke is.

Both store their geometry as a bounding box with the points rebased onto its top
corner. That is not cosmetic: a stroke that goes left or up from its origin would
otherwise be stored with a negative width, and every box drawn around it — the
frame, the selection, the undo target — would sit on the wrong side of it.

```json
{ "op": "line", "length": 0.6, "angle": 90, "dashed": true }
```

### Headings and prose

`text` is a heading by default: the box hugs the words, and `size: "large"` is a
real heading. Give it a width (`w`, a fraction of the view) when it is a block of
prose, and `align` (`left`, `center`, `right`) to set how it sits in that block.
With a width the element is a fixed-width text element that wraps; without one it
is whatever the words measure.

There is no bold in the canvas, so "make it a heading" is a matter of size and
position rather than weight.

A group of items the model leaves unplaced is laid out by code in rows around its
anchor, rather than every one resolving to the same point. That is what stops a
table arriving as eighteen labels stacked inside a box the size of one cell. The
rule is deliberately cautious: a single unplaced shape still goes in the middle
("draw a circle"), a rotated shape is never moved, and a pair that names an
anchor keeps it — overlapping is how a drawing is composed.

### Grids

A table is its own primitive, and it exists because of a specific failure. Asked
for "a periodic table", the model had no way to say "eighteen columns of cells",
so it answered with four rectangles labelled "s block", "p block", "d block" and
"f block" — a diagram _of_ the table rather than the table. Adding the primitive
is better than adding more prompt.

```json
{
  "op": "grid",
  "id": "tbl",
  "columns": 18,
  "rows": 7,
  "cells": [
    { "c": 1, "r": 1, "label": "H" },
    { "c": 18, "r": 1, "label": "He" }
  ]
}
```

Cells are addressed by column and row, both starting at 1, and only the cells
that hold something are listed — an omitted cell is a gap, which is what the
staircase of the periodic table is. Cells are drawn square, sized from the grid's
extent and the view, and each one's words are bound inside it.

A grid is one action but many elements, so it is drawn a row at a time rather
than a cell at a time: a hundred and eighteen cells revealed individually would
take minutes. A wide row lands in halves, because a whole row in one stop walked
the cursor straight down the middle of the table — which, with the supervisor
parked on the same spot, read as a single cursor that was not moving. Halves make
the worker cross the table, the way a hand does. It also gets its own size scale
(`GRID_SPAN`), because a table at a shape's "medium" would be illegible.

For the same reason the supervisor holds the sketch frame's corner rather than
its centre: a cursor sitting in the middle of the work is a cursor you cannot see,
and it is exactly where the worker starts.

## Editing

The agent can change anything on the board, not only add to it. "Make it
bigger", "move the wheel left", "colour the body blue", "rename the shop to
store", "delete the roof" are all turns of their own, and they revise the
elements that are there rather than drawing a second copy beside them.

Before the planner is asked, the board is numbered: every element gets a handle
such as `e3`, and the planner receives one line per element — type, the words
inside it, and `[selected]` when the asker has it selected:

```text
e2  rectangle "Shop"  [selected]
e3  ellipse
e4  arrow
```

Bound labels are not listed. A label belongs to its container, so moving or
deleting the box has to carry the words with it; offering them as separate
targets would let a model move half a shape. The list is capped, and the asker's
selection is always in it.

Five operations, all addressed by handle:

| Operation | The model says                      | Code does                                              |
| --------- | ----------------------------------- | ------------------------------------------------------ |
| `move`    | an anchor, or a nudge in fractions  | moves the element, its label, and a frame's children   |
| `resize`  | `scale`, a named `size`, or `w`/`h` | scales around the centre, and re-fits the label        |
| `style`   | named colours, `dashed`, `rounded`  | sets the fill and stroke; the label follows the stroke |
| `text`    | the new words                       | rewrites the bound label, or a text element            |
| `delete`  | nothing else                        | tombstones the element, its label and its arrows       |

Geometry is still code's job. The model says "centre" or "twice as big" and
this resolves it against what the asker can see, exactly as in a sketch. Edits
compose in the order they were asked for, so "move it up, then colour it blue"
works.

Two decisions are worth knowing:

- **The selection is preferred.** "This", "it", "that" mean the thing the asker
  is holding. The handles are listed selected-first so that is easy to see.
- **An edit does not stamp agent provenance.** Reverting a turn removes the
  elements it created; an edited element belongs to whoever drew it, and a revert
  must not tombstone their work. An edit is simply a newer version.

An edit turn shows one cursor, labelled `editing`, that travels to each target in
turn. The supervisor does not appear, because an edit reserves no space and
there is no frame for it to hold.

## Undoing a turn

Every element an agent draws carries the turn that produced it. That is what
makes undo exact rather than approximate: `undo` on a finished turn tombstones
the elements of that turn — the frame, the nodes, the labels bound into them — and
touches nothing else. "Everything near where the agent worked" would take a
person's drawing with it, and an agent draws on top of what is already there.

Two rules follow from the provenance:

- **An undo is refused while a turn is running.** Half a turn would be tombstoned
  and the other half would then land.
- **An edit is not undone by a revert.** An edit changes an element someone else
  drew; that element does not carry the turn's provenance, so the revert leaves it
  alone. It is a newer version of their work, not the agent's.

Undo travels as ordinary tombstones, so it needs no second write path and reaches
everyone the way any other deletion does. It deliberately is _not_ paced like a
worker's batch: a withdrawal should land at once, not be revealed behind a cursor
that has already gone. If a browser is still revealing that turn when the undo
arrives, the queued elements are dropped rather than delivered after the
tombstones.

A turn that was stopped part-way keeps whatever it drew, so it can be undone too.
A failed turn, or one already undone, offers `retry` instead, for the person who
asked — asking again is the useful thing there, and undoing work that no longer
exists is not.

## What happens in one turn

1. **Think.** The request goes to a planner, which also decides whether this is
   a sketch, a diagram or an edit. Nothing appears on the board yet.
2. **Partition.** The planner answers with up to five _regions_ — independent
   parts of one diagram, each with a short role such as `checkout` or `data`.
3. **Reserve.** The supervisor draws one frame per region. The frame is the
   reservation: it tells you where the agents are about to work before anything
   lands there.
4. **Draw.** Workers start in a staggered wave, one per region, each sliding its
   cursor in from the supervisor and filling its own frame. No worker ever
   touches another region, so nothing has to be locked and a failure costs one
   region rather than the whole turn.

A diagram that could not be drawn leaves nothing behind: the failed region's
frame is removed. Whatever was already drawn stays, so stopping early leaves you
something to keep editing rather than an empty board.

The room sends a worker's region as one batch, because authorising a whole region
in one go is what keeps writes from colliding. The browser then hands that batch
to the canvas a little at a time — frame, node, its label, edge, its label — so a
region reads as being drawn rather than pasted. Only agent batches are paced: a
person's own edit arrives as the small change they just made, and delaying it
would be a lie about their own canvas. The server says which is which, because
the id alone cannot: a guest chooses their own id.

Both sides pace from one number. The browser spreads a batch so it finishes
appearing inside `AGENT_REVEAL_MS`, and the orchestrator rests at least that long
at a stop before moving its cursor on. Those were two independent settings once —
the drawing took 540 ms to paint while the cursor rested 100 ms — and the result
was a cursor that finished a row and moved on while the row was still appearing,
which reads as the cursor being faster than the drawing.

Every element the builder emits carries its own fractional index, numbered in
draw order and anchored to a per-region key. That is not a detail: an element
without an index gets one from the browser, based on whatever order the batch
happened to have, and the canvas only keeps array order when both elements
already have an index. A batch of new elements therefore lands in an order
nobody chose, and a label can end up _before_ the box it labels — which the
canvas treats as a broken scene and, in development, throws on. Assigning the
order where it is known is what makes a rejoin safe.

In diagram mode, style is decided in code from `kind`, never asked of the
model, so the same plan always looks the same. Each node kind has its own pale
fill and shape — `service`, `step` and `store` draw as rounded cards, `decision`
and `queue` as diamonds, `actor` as an ellipse, `note` dashed — and each region
opens with its own title and accent rule. The colours are pale on purpose: the
charcoal label bound inside has to stay legible on top of them. In sketch mode
the model may name a fill, but from a fixed palette, so a drawing still reads as
one board rather than a bag of colours.

## Where a turn lands

A turn is drawn where its asker is looking. The browser sends the rectangle it
currently shows, and the supervisor puts the top-left corner of the diagram just
inside it. This matters more than it sounds: an agent working at the scene origin
draws off-screen for anyone who has panned, and a cursor nobody can see is not a
collaborator — it is a diagram that appeared from nowhere.

Two fallbacks follow the same reasoning. A client that does not send bounds is
placed at its pointer instead, and an ask with neither goes past the right edge of
what is already on the board rather than to the origin, so a second ask cannot
land on top of the first.

The known tradeoff: asking while looking at existing content still draws over it.
The agent does not nudge around what is there or pan the asker's view — both are
more intrusive than the overlap they would prevent. Draw somewhere clear, or
scroll the new plan aside afterwards.

## What the model is and is not asked

The planner is asked for meaning only. In diagram mode that means what the boxes
are, what kind each one is, and how they connect; in sketch mode it means what
to draw and roughly where, in words; in edit mode it means which handle to
change and in what way. It never sees or produces a coordinate, a
size in pixels, a colour value or a z-order. Geometry is computed in code, which
is why boxes do not overlap and arrows leave a border instead of disappearing
under a shape — and why a sketch cannot be scattered off-screen.

The vocabulary is deliberately plain, because the same planner serves a software
architecture, a study plan, an essay outline and a recipe. A node is a `step`, a
`decision`, a `service`, a `store`, a `queue`, an `actor` or a `note`; several of
those draw as the same shape, so the label is what a reader actually reads. The
prompt is told not to assume the request is about software, and a test holds it
to that: a prompt that assumed it would bend every answer towards services and
queues.

A region gets as many nodes as it needs and no more. The prompt does not reward a
fuller diagram, because a model asked for "two to six nodes" answers six every
time — which is what the first runs of this looked like. The same rule is why a
sketch is capped: asked for a circle, a model that is allowed to be "helpful"
will draw a circle, an arrow, a label and a legend.

Answers are validated before anything is drawn. When an answer is unusable, the
model is told the exact failing path — `nodes[3].label` — and gets one chance to
correct it.

## Where agents differ from people

Agents are peers in the room, because their cursors need a name and a colour and
a late joiner should see them where they are. They are still not people:

- A cursor is achromatic. Collaborator hues mean a person, and an agent wearing
  one would make "four people are here" false.
- A cursor is the same pointer a person's is, and the label it wears is its task
  — `checkout`, `data`, `lead` — because that is what it is doing, not a name it
  chose. It does not wear a toolbar glyph: at cursor size a glyph is a smudge,
  and it made an agent look like a tool rather than a colleague.
- Agents never appear in the members list. Their turn has its own place.
- A worker stays inside one frame; the supervisor roams and holds the whole turn.

## Configuration

Two different models do two different jobs, and their settings are separate:

| Variable                  | Job                                                    | Default                                                  |
| ------------------------- | ------------------------------------------------------ | -------------------------------------------------------- |
| `TYPESAFE_API_KEY`        | What a person's label means                            | none; labels are then resolved in code only              |
| `TYPESAFE_MODEL`          | The judgement model, pinned                            | `jev-latest`                                             |
| `TYPESAFE_SYSTEM_ONE_URL` | The judgement endpoint (a full path)                   | `https://api.typesafe.ai/v1/systemone`                   |
| `AGENT_LLM_API_KEY`       | The planner (an OpenAI-compatible chat model)          | none                                                     |
| `AGENT_LLM_BASE_URL`      | The planner host root; `/chat/completions` is appended | `https://api.openai.com/v1`                              |
| `AGENT_LLM_MODEL`         | The planner model                                      | `gpt-4o-mini`                                            |
| `AGENT_PLANNER`           | `stub` or `llm`                                        | follows the key: `llm` when one is set, `stub` otherwise |
| `AGENT_DEBUG`             | Log the planner's raw answer to stderr                 | off                                                      |

`AGENT_PLANNER=stub` draws a fixed three-region diagram and never calls a model,
which is the fastest way to watch the wave and to tell a drawing bug apart from a
prompting one.

One account may start `AGENT_ASKS_PER_HOUR` turns an hour, 12 by default. It is
counted on the account rather than the board, so opening another board does not
buy more, and a refusal says when there will be room again.

`AGENT_DELAY_SCALE` sets how slow a turn is drawn. It multiplies the waits and
divides the cursor's speed: 2 draws at half speed. The cursor's _cadence_ is not
scaled, because the canvas draws whatever waypoint it last heard — a slower
cursor is one that takes smaller hops at the same rate, not one that jumps
further apart. Getting that backwards is what made the first version look like a
teleport with a trail: it moved 3500 units a second, where a hand dragging a
pointer across a board moves at a few hundred.

The planner's base URL is a host root while the judgement URL is a full endpoint.
That is not an inconsistency to fix: Jev's SDK appends its own path, and the
OpenAI convention has the client append one, so each variable is shaped by the
API it points at.

## Trying it without a browser

```sh
bun run --cwd apps/server agent:draw "the architecture of Shopify"
```

That runs a real turn against a board that records instead of broadcasting, and
prints the stages, the agents, and what each worker added. It has no board to
edit, so it exercises drawing only; an edit turn needs a board with elements on
it, which means the browser or the WS probe.

```sh
bun run --cwd apps/server agent:probe
```

That is the other half: it asks the judgement model about a fixed set of hard
labels and prints each answer, so a wrong call is visible as a wrong call.

## Repairing an old board

Boards drawn before indices were explicit can still hold that broken order, and
one of them can fail to open. `repair:indices` reports which boards are affected
and, with `--apply`, rewrites them:

```sh
bun run --cwd apps/server repair:indices
bun run --cwd apps/server repair:indices --apply
bun run --cwd apps/server repair:indices --apply --board <uuid>
```

It moves only what violates the invariant: a label that sorts before its own
container is dropped in right after it, and the batch keeps the keys it already
had. That is why the repair cannot disturb a person's elements — it never
touches the scene's index sequence, only the element-to-key mapping inside one
worker's batch — and why running it twice is a no-op.

Restart the API before applying one. A live room holds its own copy of the scene
and would flush over the repair on its next write; rooms are rebuilt from
Postgres on the next join, so an idle or restarted server is the safe moment.
