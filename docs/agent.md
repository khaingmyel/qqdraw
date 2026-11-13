# The agent

Ask for a diagram and a small team draws it on the board while you watch.

There is one supervisor and up to five workers. The supervisor decides what the
request is made of, reserves the space, and then the workers fill it in.

## Asking from a board

A signed-in person types a request into the dock at the bottom left of the
board. The rail above it appears while the turn runs and goes away when the
diagram is finished; a turn that could not finish stays until it is dismissed.

A guest can draw on a public board but cannot ask the agent, because a turn
costs money and takes seconds. One turn runs per room at a time: a second asker
is told the agent is still drawing rather than queueing behind someone else.

If the asker disconnects, the turn stops. What was already drawn stays.

## What happens in one turn

1. **Think.** The request goes to a planner. Nothing appears on the board yet.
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

Every element the builder emits carries its own fractional index, numbered in
draw order and anchored to a per-region key. That is not a detail: an element
without an index gets one from the browser, based on whatever order the batch
happened to have, and the canvas only keeps array order when both elements
already have an index. A batch of new elements therefore lands in an order
nobody chose, and a label can end up _before_ the box it labels — which the
canvas treats as a broken scene and, in development, throws on. Assigning the
order where it is known is what makes a rejoin safe.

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

The planner is asked for meaning only: what the boxes are, what kind each one is,
and how they connect. It never sees or produces coordinates, sizes, colours or
z-order. Geometry is computed in code from the plan, which is why boxes do not
overlap and arrows leave a border instead of disappearing under a shape.

The vocabulary is deliberately plain, because the same planner serves a software
architecture, a study plan, an essay outline and a recipe. A node is a `step`, a
`decision`, a `service`, a `store`, a `queue`, an `actor` or a `note`; several of
those draw as the same shape, so the label is what a reader actually reads. The
prompt is told not to assume the request is about software, and a test holds it
to that: a prompt that assumed it would bend every answer towards services and
queues.

A region gets as many nodes as it needs and no more. The prompt does not reward a
fuller diagram, because a model asked for "two to six nodes" answers six every
time — which is what the first runs of this looked like.

Answers are validated before anything is drawn. When an answer is unusable, the
model is told the exact failing path — `nodes[3].label` — and gets one chance to
correct it.

## Where agents differ from people

Agents are peers in the room, because their cursors need a name and a colour and
a late joiner should see them where they are. They are still not people:

- A cursor is achromatic. Collaborator hues mean a person, and an agent wearing
  one would make "four people are here" false.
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
prints the stages, the agents, and what each worker added.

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
