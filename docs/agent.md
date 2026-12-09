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

## Four kinds of answer

The planner answers in one of four modes, and the choice is the interesting part.

A **diagram** is a system, a process or an outline: parts and the relationships
between them. It comes back as regions of nodes and edges, and code lays it out.
That is why the boxes do not overlap and the arrows leave a border instead of
disappearing under a shape. The arrows are routed at right angles: each one
turns inside the empty band between ranks, and a back-edge or a rank-skipping
edge travels down a channel outside the boxes rather than cutting across them.

A diagram is drawn one of four ways, and the difference is what the picture is
about. A **flowchart** is parts that exist together and connect: an architecture,
an outline, a plan. A **sequence diagram** is messages between parties in an
order: a handshake, a request flow, a conversation. An **entity-relationship
diagram** is things that hold data and are linked: customers and orders, tables
and keys. A **state diagram** is one thing moving between its conditions: an
order's life, a ticket's stages, a connection's states. Two services are a
flowchart; the same two services exchanging three calls are a sequence, because
the calls are the thing being explained; the tables behind both are an ERD; one
order travelling through them is a state diagram, because the condition is what
changes. The flowchart and the sequence have separate IRs and separate layouts,
because a graph has no way to say "after"; the other two need only a reader,
because an ERD and a state machine are graphs already.

Not every request is a picture. "Solve 2x + 3 = 11", "derive the range of a
projectile", "integrate x cos x" are a **calculation**: a few lines of working,
set as real maths. It lives in the same mode and the same pipeline as a diagram,
because it answers the same kind of question — show me the thing itself, laid
out — but its material is different: the lines are typeset rather than drawn, so
the board receives an image. [What a calculation may say](#what-a-calculation-may-say)
has the detail.

The answer is written in Mermaid, because that is the diagram language a model is
fluent in: `A -->|label| B` is a shape it has seen a million times, and the plan
JSON is not. The text is never _rendered_ by Mermaid — its parser needs a DOM and
its layout is dagre's — so `apps/server/src/agent/mermaid.ts` reads it back into
the same `DiagramPlan` the JSON path produces. One source of geometry for the
whole board, and a reader that is testable in Bun with no browser.

A **sketch** is a picture: a shape, an object, a scene, a table, a few words. It
comes back as primitives — rectangle, ellipse and diamond, a note, a grid, plus
text and arrows — and code places them. "Draw a big circle in the centre" is one
ellipse, not a flow of boxes. "Draw a cat" is a head, two ears, a body, eyes and
a nose. "Draw a periodic table" is one grid, not four boxes naming the blocks.

Asking for a circle must never produce a grid, and asking for an architecture
must never produce a scatter of shapes. The prompt states both rules, and the
schema makes the difference explicit rather than leaving it to chance.

A **scaffold** is a place to think rather than a picture of a result: a retro's
three columns, a board of ideas, a 2×2 to sort a backlog into, a mind map, a
roadmap, a fishbone. It comes back as a template and, optionally, the content to
fill it with; code owns the headings and the geometry. That split is what makes
an empty template instant and a filled one cheap — and it is what stops a
retrospective's columns landing at coordinates a model invented.
[When the request is a plan, not a diagram](#when-the-request-is-a-plan-not-a-diagram)
has the catalogue and the rules.

An **edit** is a change to what is already there: bigger, moved, blue, renamed,
deleted. See [Editing](#editing) below.

A sketch turn is one worker, drawing one action at a time: the cursor travels to
where the next primitive goes, that primitive lands, then it moves on. A drawing
that appears in one frame is a paste; the same drawing, made part by part, is
someone working.

### What a diagram may say

A region carries a `role`, a `title` and a `mermaid` flowchart:

```json
{
  "role": "checkout",
  "title": "Checkout, end to end",
  "mermaid": "flowchart TD\n  web[Storefront] --> api[Checkout API]\n  api -->|writes| db[(Orders)]"
}
```

The subset is small on purpose — this is a reader, not a renderer:

- `flowchart TD` or `graph LR`. The direction is accepted and ignored: the layout
  ranks top to bottom, and a transposed layout is work nobody has needed yet.
- Arrows `-->`, `---`, `-.->`, `==>`, `===`, `<-->`, `--o`, `--x`, labelled as
  `A -->|carries| B` or `A -- carries --> B`.
- Shapes `A[box]`, `A(step)`, `A([step])`, `A((person))`, `A{choice}`,
  `A{{choice}}`, `A[(kept)]`, `A[[box]]`, `A[/step/]`, `A>aside]`.
- Boundaries `subgraph vpc[VPC]` … `end`, nested as deep as four levels, drawn as
  a labelled rectangle behind everything inside them. An arrow may cross a
  boundary, which is the point of drawing one: two subnets are two places, and
  the request between them is the interesting line.
- Chains (`A --> B --> C`), `;` separators, `%%` comments, a `--- title: … ---`
  header, `accTitle:`, and the styling a model likes to add (`classDef`, `style`,
  `class`, `linkStyle`, `click`, `direction`) — read, then ignored.

Shape is a hint, as `kind` was: `A[box]` and `A[[box]]` both draw as a card, and
the label is what a reader reads. What cannot be honoured is refused by name,
with a line number — `&`, an arrow that points at nothing, a shape that is never
closed, a boundary left open, an `end` that closes nothing, and any dialect other
than a flowchart. Refusing beats flattening: a dropped boundary would silently
lose the containment that was the whole point of the answer.

A boundary is not a region. A region is the unit of work — one frame, one cursor,
one revert — and regions sit side by side. A boundary is drawn inside one region
and says where something runs; it cannot be split across workers, because an
arrow crosses it. The distinction only matters when a request is about
deployment, which is why it is the judged domain below that asks for one.

Two losses are known and deliberate. A dotted or thick arrow draws solid, and
`<-->` draws in one direction, because `PlanEdge` has no field for either yet.
Adding them is a later, smaller change than teaching the compiler to pretend.

### What a sequence diagram may say

A region may hold a sequence instead of a flowchart, in the same
`role`/`title`/`mermaid` fields. The reader picks by the first statement, so
`sequenceDiagram` is unambiguous:

```json
{
  "role": "sign-in",
  "title": "Signing in, end to end",
  "mermaid": "sequenceDiagram\n  autonumber\n  actor User\n  participant Edge as Edge Proxy\n  User->>+Edge: POST /login\n  Edge-->>-User: 200 OK"
}
```

It gets its own IR and its own layout because its vertical axis is time. Ranking
`User → Edge` and `Edge → User` by connection puts the reply above or beside the
call, when what makes it a reply is that it came after.

| Written                                    | Drawn                                           |
| ------------------------------------------ | ----------------------------------------------- |
| `participant X` / `participant X as Words` | a box, labelled                                 |
| `actor X as Words`                         | a person, as an ellipse                         |
| `A->>B: text` / `A->B: text`               | a solid arrow                                   |
| `A-->>B: text` / `A-->B: text`             | a dashed reply                                  |
| `A->>+B:` / `A-->>-B:`                     | a bar opens on the receiver / the sender's ends |
| `Note over A[,B]: text`, `Note left of A:` | a note in a row of its own                      |
| `alt G` … `else H` … `end`                 | a box around those involved, with a divider     |
| `loop G` … `end`, `opt G` … `end`          | the same box, labelled                          |
| `autonumber` / `autonumber off`            | `1.`, `2.` in front of each label               |
| `accTitle:`, a `--- title: … ---` header   | the frame's heading                             |

A participant exists from its first use, so `participant Edge as Edge Proxy` may
come before or after the first message to `Edge`. A declaration upgrades whatever
it finds, which is how an id first seen as `Edge` becomes "Edge Proxy".

Refused by name, with a line number: `par`, `critical`, `break`, `rect`, `box`,
`activate`, `deactivate`, `create`, `destroy`, `links`, `properties`, the `-x` and
`-)` arrows, an `else` outside an `alt`, a fragment never closed with `end`, a
note over more than a pair, and a note with no words. Activation is written with
`+`/`-` on a message, so the statements that do it by hand are refused rather
than ignored: a dropped `activate` changes who is working, and the picture would
then be wrong rather than merely smaller.

Limits: 4 000 characters of text, 12 participants, 60 items, 96 characters per
label. Past those the answer is a refusal naming the line, not a truncated
drawing.

Two behaviours are worth knowing, both taken from Mermaid. The sign on a message
is read against the **sender**: `John-->>-Alice` ends the work John was activated
to do, and a reply has no way to end the work of the box it answers. And a bar
that is never closed runs to the bottom of the diagram, because a period of work
that never says it stopped has not stopped.

### What an entity-relationship diagram may say

A third reader, because an ERD is a graph: entities and the relations between
them. It compiles to the same `DiagramPlan` a flowchart does — nodes of kind
`entity`, and edges that may carry a cardinality at each end — so it is laid out
and drawn by the same code, and a region holding one is presented like any other
region.

```json
{
  "role": "schema",
  "title": "Shop, in tables",
  "mermaid": "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  CUSTOMER {\n    string id PK\n    string email\n  }"
}
```

| Written                       | Drawn                                             |
| ----------------------------- | ------------------------------------------------- |
| `CUSTOMER`                    | an entity box, named                              |
| `CUSTOMER { string id PK … }` | the name, then one row per attribute              |
| `p[Person]`                   | an entity whose box says Person                   |
| `"ORDER ITEM"`                | a name with spaces, which needs the quotes        |
| `A \|\|--o{ B : places`       | a solid relation, 1 at A and 0..* at B            |
| `A }o..\|\| B : may`          | the same, dashed, because `..` is non-identifying |
| `string id PK, FK`            | a row that keeps the keys it was given            |

Cardinality is written against the entity it counts and mirrored on the right,
as Mermaid writes it: `|o` on the left is `o|` on the right, `}|` is `|{`. The
four it reads are exactly one (`||`), zero or one (`|o`), one or more (`}|`) and
zero or more (`}o`). It is drawn as a short phrase — `1`, `0..1`, `1..*`, `0..*`
— beside the end it belongs to, because the number of rows is the meaning and its
position is not.

An attribute row keeps its type, its name and any `PK`/`FK`/`UK`; a quoted
comment after it is **dropped**. That is the one loss, and it is deliberate: the
picture is not where a schema keeps its documentation, and a comment long enough
to be useful is taller than the diagram it sits in.

Refused by name, with a line number: a block written on one line, an attribute
that is not `type name`, a relationship with no words after the colon, an
attribute block never closed with `}`, a brace that closes nothing, more than 12
attributes on one entity (list the keys, not the schema), and more than 40
entities.

An entity exists from its first mention, so a relationship may name one that is
declared further down, and a declaration then adds its fields. A bare id upgraded
later by `p[Person]` takes the readable words, exactly as a sequence participant
does.

### What a state diagram may say

A fourth reader, and the same bargain as the ERD: a state machine is a graph of
conditions and the events between them, so it compiles to the same `DiagramPlan`
— nodes of kind `state`, plus `start` and `end` marks — and is laid out and
drawn by the same code.

```json
{
  "role": "lifecycle",
  "title": "An order, from cart to door",
  "mermaid": "stateDiagram-v2\n  [*] --> Cart\n  Cart --> Paid: pays\n  Paid --> Shipped: packed\n  Shipped --> Delivered: arrives\n  Cart --> Abandoned: gives up\n  Abandoned --> [*]\n  Delivered --> [*]"
}
```

| Written                           | Drawn                                          |
| --------------------------------- | ---------------------------------------------- |
| `[*] --> Idle`                    | a filled dot, then an arrow into Idle          |
| `Idle --> [*]`                    | a ring: the machine may stop here              |
| `Idle --> Running: start`         | a rounded card, and the event on the arrow     |
| `Idle --> Running: press` (again) | one arrow, labelled `press / hold`             |
| `state "Waiting" as Waiting`      | a card whose name is the words after `state`   |
| `Waiting : until it clears`       | the condition name, then that line beneath it  |
| `state Check <<choice>>`          | a diamond, because that is what a choice draws |

Every `[*]` is its own mark, not one shared node: a machine begins in one place
but may finish in several, and three endings are three rings rather than one dot
reused. The same glyph is a start when it sends an arrow and an end when it
receives one, so the side of the line is what decides.

Two events written on one transition are still one arrow, labelled with both —
`press / hold` — because the pair would otherwise collide on one arrow id, and
"either of these moves you" is what the text says.

Refused by name, with a line number: a nested `state X { … }` (a nested machine
is a region of its own), `note`, the `<<fork>>` and `<<join>>` stereotypes, a
`[*]` standing on its own, and any line that is neither a state nor a transition.
`<<choice>>` is the one stereotype kept, and it maps to a diamond, because that
is exactly what it draws.

`direction`, `classDef` and the other styling statements are read and ignored, as
they are in a flowchart: they change how Mermaid would draw a thing, not what it
says.

### What a calculation may say

A region may hold a worked calculation instead of Mermaid. The title is the
region's, as for every other kind; the working goes in `math`:

```json
{
  "role": "solution",
  "title": "Solving 2x + 3 = 11",
  "math": {
    "steps": [
      { "tex": "2x + 3 = 11", "note": "the equation" },
      { "tex": "2x = 8", "note": "subtract 3 from both sides" },
      { "tex": "x = 4", "note": "divide both sides by 2" }
    ]
  }
}
```

The canvas has no maths of its own. An Excalidraw text element is a font and a
string, and there is no way to say "this is a fraction" in one; `$…$` on a board
is four characters, not a formula. So the server sets the answer itself — TeX in,
SVG out — and the board receives an image. `image` was already a shape the agent
could draw; a calculation is the first artifact whose pixels are not element data.

`apps/server/src/agent/math.ts` does the setting, with `mathjax-full`. Its TeX→SVG
path in Node needs no DOM and no fonts on disk, which is what lets a calculation
stay in the same synchronous `layout → build` pipeline a diagram uses — and what
lets every line be checked before the first cursor is seated.

A step is one line of working and, optionally, why it follows from the one above:

| Field  | Meaning                                                              |
| ------ | -------------------------------------------------------------------- |
| `tex`  | the line, in TeX, with no `$…$` or `\[…\]` around it                 |
| `note` | the reason in a few words, at most 72 characters, set above the line |

The last step is the answer. A `note` on every line is noise; one where the step
is not obvious is what a teacher would write.

The TeX available is what a person expects — fractions, roots, sums, integrals,
matrices, cases — plus `\dv`, `\pdv`, `\bra` and `\ket` from the `physics`
package. Two things are not: `require`, because an answer should not load code,
and `color`/`\textcolor`, because the palette is code's to choose everywhere
else on the board. An unknown command is refused by name with the step it failed
at, rather than drawn as the red glyph MathJax uses to mark one.

The limits are twelve lines of at most 240 characters, because a derivation on a
board is a handful of lines that each do one thing, not a page of algebra. Every
line is set before the first cursor is seated, so a broken environment is a
repair turn rather than a red smear.

Each line lands as one action: its caption and its equation together, with the
cursor resting on the equation rather than the caption. The bytes go to the room
before the element that points at them — an image element with no file behind it
is a box with nothing in it — and each SVG is self-contained, so a browser needs
no font and no network to paint it. The `viewBox` gives the size the layout uses,
the glyphs are paths inside the file, and the ink colour is written in rather
than inherited, because `currentColor` in a standalone image resolves to nothing
predictable.

The maths is centred and the captions are left-aligned, which is how a worked
example is set on a page: the reasoning reads as a column, and the lines it
produces sit in the middle where the eye goes.

### Which kind a request gets

Four diagrams and four tools, one judgement, made before the planner is asked.

`apps/server/src/agent/brief.ts` sends Jev one question set and reads every
answer it gets back:

| question   | kind   | what it settles                                                              |
| ---------- | ------ | ---------------------------------------------------------------------------- |
| `tool`     | Choice | which of the five drawable tools this is                                     |
| `strategy` | Choice | what the answer is _for_ — generate, choose, sort, order, criticise, explain |
| `template` | Choice | which scaffold, when the tool turns out to be one                            |
| `dialect`  | Choice | which diagram, when the tool turns out to be one                             |
| `cloud`    | Noul   | whether the request is about deployed infrastructure                         |

All five are asked every turn, in one request. That used to be two requests — a
dialect and a domain — and they were merged for three reasons. The answer is one
act of reading a sentence, and splitting it let a request be judged a sequence by
one call and a deployment by another that had never seen the first. The tools a
turn can reach for are a set, not a flag. And it is one round trip on the
critical path of a drawing that promises to land inside five seconds, which is
the only part of that budget a model sits on.

The answers become text, and each is gated on its own confidence because they
fail differently:

| answer     | threshold | what a doubtful answer loses                         |
| ---------- | --------- | ---------------------------------------------------- |
| `tool`     | 0.50      | everything: no brief at all, and the planner chooses |
| `strategy` | 0.50      | the paragraph about how to fill the answer           |
| `template` | 0.45      | the named template, so the planner picks one         |
| `dialect`  | 0.65      | the diagram hint                                     |
| `cloud`    | 0.70      | the cloud section                                    |

A wrong tool bends the entire answer, so it is the one with no fallback: below
its threshold there is no brief and the planner behaves exactly as it did without
a judge. A wrong strategy paragraph bends only the content, a wrong domain section
bends only the vocabulary, so those degrade to silence one layer at a time.

Only the answers the chosen tool can use are carried: a scaffold has no dialect,
a diagram has no template, and a sketch has neither. That is decided in code, not
by asking the model to leave a field blank.

The vocabulary is only what the builders can draw, so it grows with them: a tool
nobody can draw is an answer the server would have to refuse. Entity-relationship
diagrams were the first dialect added this way, and they cost a reader; state
diagrams followed on exactly those terms. What is still absent from Mermaid's
state vocabulary is deliberate — nested machines, notes, and the fork and join
bars are refused by name rather than approximated by a shape they are not.

A request that names its own answer — "an ERD for the shop", "a retro for sprint
12" — is settled in code with no weight given to the Choice, and code takes it
over the model's answer. A request that names two — "a flowchart for the retro" —
is left to the judgement rather than resolved by precedence, because two names is
a request that means both.

A failed judgement is not a failure to draw: the planner is asked anyway, and
`AGENT_DEBUG` prints why the brief was lost, because a bad key would otherwise be
indistinguishable from a request with no judgement. Without `TYPESAFE_API_KEY`
there is no brief at all and the planner chooses exactly as it did before.

### When the request is a cloud architecture

A network diagram is a flowchart by dialect, and the dialect hint alone produces
a flowchart-shaped answer: boxes and arrows, no boundaries, and a shape for every
box that is the same as every other shape. That is not what someone asking for
their AWS estate means by a picture.

So the same judgement is made about the _domain_, separately, in
`apps/server/src/agent/domain.ts`: one Noul asking whether the request describes
deployed infrastructure — what runs where, and inside which network, cluster or
account — rather than the parts inside one program, a process people follow, or
the data a system keeps. At 0.7 or above, code appends a section to the
planner's **system** prompt. It goes there rather than beside the request because
it changes the vocabulary the answer is written in, which is a standing
instruction rather than something to weigh against one sentence.

A request that names infrastructure outright — AWS, Azure, GCP, Kubernetes, a
VPC, a subnet, Terraform — is settled in code with no call at all.

What the section adds is a way of drawing rather than a list of products:

- Boundaries, by `subgraph`, using the words the person used. Group by _where a
  thing runs_, not by what it is: a subnet holds the services in it, and it is
  not "the databases".
- Nothing has to be grouped. A customer, a client, the internet and a
  third-party API usually sit outside every boundary, and that is what makes a
  boundary mean something.
- A label on every arrow that crosses a boundary, saying what it carries —
  `HTTPS`, `gRPC`, `SQL`, `events` — because the crossing is what a reader is
  looking for.
- The shape vocabulary as a statement about the thing: a box for compute, a
  cylinder for anything that holds or buffers data, a diamond for a gateway or an
  authorisation check, a circle for a person. The product name goes in the label.
- Restraint: six to twelve services, no legend, no title block, no invented
  icons and no decoration. The heading the builder draws is the title.

The section ends by telling the planner to ignore all of it when the request is
not really about deployment. A judgement can be wrong, and a section that bends a
study plan towards subnets would be worse than no section at all.

The layout then has to honour it, which is the harder half. Boxes are placed by
descending the boundary tree rather than by walking a flat rank, so each boundary
is given **one column range for the whole diagram**: a rank that happens to lack
one of two sibling subnets leaves its slot empty rather than closing it up. The
rectangles themselves are measured after their contents, deepest first, so a
parent encloses its children by construction; padding shrinks with depth, so two
lines never sit on top of each other. Two boundaries inside one region are drawn
with a wider gap than two boxes, because each rectangle pushes out past what it
holds.

### When the request is a plan, not a diagram

"Draw a retro", "a board of ideas", "a 2×2 for these features", "a mind map of the
launch" are not requests for a picture of an answer. They are requests for
somewhere to put the thinking. A diagram of a retrospective is a flowchart
wearing the wrong name, which is why this is a mode of its own rather than a
dialect.

The catalogue is `SCAFFOLDS` in `@qqdraw/shared` (the gallery offers the same
list); `apps/server/src/agent/scaffold.ts` holds the geometry. A template says
what the request describes, which family of geometry draws it, what a blank one
opens with, and how a person would run it.

| template     | title                   | family  | blank headings or corners                                   |
| ------------ | ----------------------- | ------- | ----------------------------------------------------------- |
| `brainstorm` | Brainstorm              | columns | Ideas, Build on, Park                                       |
| `retro`      | Retrospective           | columns | Went well, Didn't work, Try next                            |
| `startstop`  | Start · Stop · Continue | columns | Start, Stop, Continue                                       |
| `kanban`     | Kanban                  | columns | Backlog, Ready, Doing, Review, Done                         |
| `roadmap`    | Now · Next · Later      | columns | Now, Next, Later                                            |
| `journey`    | Customer journey        | columns | Discover, Evaluate, Sign up, Use, Come back                 |
| `review`     | Design critique         | columns | Works, Questions, Problems, Fix                             |
| `premortem`  | Pre-mortem              | columns | It failed because…, Early warnings, Prevent it by           |
| `themes`     | Affinity map            | columns | Unsorted, Theme A, Theme B, Theme C                         |
| `why`        | Five whys               | columns | Problem, Why?, Why?, Why?, Root cause                       |
| `compare`    | Compare options         | columns | Criteria, Option A, Option B, Option C                      |
| `sprint`     | Design sprint           | columns | Map, Sketch, Decide, Prototype, Test                        |
| `matrix`     | Impact / effort         | axes    | Quick wins, Big bets, Fill-ins, Money pit                   |
| `priorities` | Urgent / important      | axes    | Do now, Schedule, Delegate, Drop                            |
| `swot`       | SWOT                    | axes    | Strengths, Opportunities, Weaknesses, Threats               |
| `mindmap`    | Mind map                | radial  | Goals, Ideas, Questions, Risks, People                      |
| `fishbone`   | Fishbone                | spine   | People, Process, Tools, Materials, Measurement, Environment |

`name` and `description` are what the judge reads; `title` and `summary` are what
a person reads, on the gallery card and the frame's tab. Keeping them apart is
what lets the frame say "Retrospective" while the judge still matches on plain
lowercase criteria.

A blank board is meant to be used, not admired, so it carries three things a
heading alone does not:

- **A guide**, one muted line along the top on how to run it ("Write alone for 5
  minutes · group duplicates · vote on the top three"). Drawn only while the
  board is empty: once there are notes, the notes say what the board is for.
- **A prompt under each heading**, saying what goes there. Drawn only under the
  catalogue's own heading in its own place — an answer that renamed a column has
  said what goes in it, and the old prompt would contradict the new name.
- **Room.** A blank column is four notes tall, not a 100px strip, and the mind
  map's centre and the fishbone's head ask for the topic ("Central topic", "The
  problem") instead of repeating the template's name.

Areas are drawn as washes with a hairline in their own hue (`TONES`), not a grey
2px box around a colour: the colour is the area's shape.

Four families rather than seventeen layouts, because people recognise the family
and not the instance: a retro and a kanban are the same columns with different
headings, and adding a third is one line in the catalogue.

**Columns** is a board of lists. Every column is the same height, which is the one
thing that makes three lists read as one board rather than as a ragged set.
**Axes** is the 2×2: two lines crossing in the gutters between four tinted
quadrants, four end labels in a gutter, and notes in the corner they were given. **Radial** is the mind map: a centre, branches on a
ring, and the ring's radius chosen from the fullest branch so a branch with four
points does not run into its neighbour. **Spine** is the fishbone: a head holding
the effect, a spine, and categories hung off alternating bones, each with its
causes in one card — a bone long enough to hold four legible causes is a bone
nobody can follow.

The rule that holds all four together is the same one that holds the diagrams:
**the model gives meaning, code gives geometry**. A scaffold answer carries a
template, a title, and sections of short notes. It carries no coordinates, no
sizes and no colours. A 2×2 answer says which corner a thing belongs in, never
where that corner is.

What makes a template usable is that the content is optional. `{"template":
"retro"}` is a complete answer, and the server draws three empty columns with
their headings in a few hundred milliseconds, with no tokens spent. Someone who
wants a board to start writing on should not have to wait for a model to invent
notes for it. When there is content, the worker draws it a note at a time — a
column lands, then the notes in it arrive one by one.

A 2×2's corners are named in three layers. An answer that names a corner wins.
Otherwise the catalogue's `corners` ("Quick wins", "Strengths") apply — but only
while the catalogue's own axes stand: someone who asked for cheap against vital
would be contradicted by "Quick wins", so a person's axes drop the corner names
and every corner is named by its reading instead ("vital, cheap"). The reading is
drawn under a name too, as a reminder of where you are.

SWOT and Eisenhower are templates of their own rather than words the generic
matrix answers to: before they were, "a SWOT" came out as an unnamed
impact/effort plot.

### What a sketch may say

The model still never sees a coordinate. It says what to draw and roughly where:

- `shape` — `rectangle`, `ellipse`, `diamond`, `note`
- `text` — words, at a size that is a word rather than a number
- `grid` — a table: `columns`, `rows`, and a cell per entry, addressed by
  column and row
- `connect` — an arrow between two shapes it named
- `line` — a straight rule or a polyline: an axis, a separator, an underline,
  a leader
- `freedraw` — a hand-drawn stroke: a scribble, a curve, a circle drawn round
  something
- `plot` — a graph of a function: the axes, the ticks and the curve, with a
  slider per parameter

Placement is an anchor (`center`, `top-left`, `right`…) and/or `x`/`y` as
fractions of the view. Size is `small`, `medium`, `large` or `full`, relative to
what the asker can see; "big" means `large`. Style is a named colour plus
`dashed`, `rounded`, `opacity` and `angle`. Everything stays inside the view: a
shape is fitted to it, and a stroke that would hang off it is moved back in
rather than squashed.

`note` is a sticky note, and it is deliberately not just "a rectangle with a
label": it is built by `noteElements()` in `@qqdraw/shared`, the same builder the
board's note button uses. "Add a sticky saying buy milk" therefore produces the
object a person would have made, down to the pale fill and the words centred in
it — and either can be typed into afterwards by double-clicking. A note takes no
style, because a note that is not a note is a rectangle.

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

The points themselves are `[x, y]` **pairs**, never `{x, y}` objects. The canvas
reads them positionally, and because it computes bounds for the whole scene at
once, one object-shaped point throws "object is not iterable" before a single
frame is painted — for every client in the room, not just the line's own. The
room's door (`renderableElements`) reads both forms and repairs an element that
arrived wrong, so a board saved by a buggy builder heals on load instead of dying;
but a builder should write pairs.

```json
{ "op": "line", "length": 0.6, "angle": 90, "dashed": true }
```

### Graphs

A function of x is a `plot`, never axes with a stroke on them. A drawn graph is a
picture of a graph: nothing on it can be moved, and a person asking what a
parameter does is left to redraw the whole thing.

`plot` is the same element a recognised curve becomes — an SVG in a file, plus the
expression, its parameters and the window on the element's `customData` — so
double-clicking either opens the same sliders. `expression` is the right-hand side
alone in the shared expression language: no `y =`, no TeX, and multiplication
written as `*`. Only the parameters the expression actually uses get a slider, and
`x` is refused as a parameter because it is the variable being plotted.

```json
{ "op": "plot", "expression": "A*sin(x)+B", "variables": ["A", "B"] }
```

An expression the plotter will not evaluate is refused when the answer is read,
naming the token, and so is one that has no finite value over the window. That is
the same repair path a malformed answer takes: the model is told what was wrong
once, rather than the board being given an empty box.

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

## When a turn does not finish

A board has one agent slot, so a turn that never ends would block every later
request. Three mechanisms, in the order a person meets them:

**Stop.** While a turn is running the rail offers `stop`. It aborts the turn on
this connection — the only one a connection can be running — and the run unwinds
at its next checkpoint: cursors are unseated, the turn reports `cancelled`, and
whatever it had already drawn stays on the board and can be undone from the same
row. A person is the fastest judge of "this is not coming back".

**The deadline.** A turn gets `TURN_DEADLINE_MS` (three minutes), sized from the
slowest legitimate turn: a judgement, two planner attempts, and the drawing
budget. When it passes, the watchdog aborts the run _and_ ends the turn itself,
because a promise wedged somewhere the abort cannot reach would otherwise never
settle.

**Staleness.** `turnInFlight` is false for a turn older than that deadline, even
if nothing ended it. The clock starts at the turn's _first_ publish and is not
restarted by progress, so a turn that keeps reporting cannot keep itself alive —
which is exactly how a wedged turn hid before.

Two distinctions matter here, and both were once bugs:

- **"There is a turn" is not "an agent is busy".** The room keeps the last
  turn — finished ones included — so a late joiner sees what just happened. Every
  surface that gates on busy asks `isTurnInFlight()`, never `turn !== null`.
- **Slow is not stuck.** A drawing is paced to five seconds, but the model in
  front of it is not the same budget: `thinking` may legitimately last a minute on
  a slow provider. The five-second ceiling is a promise about drawing, not about
  waiting for an answer.

A stopped or lost turn keeps its provenance, so it reverts like any other. A
turn that ends without drawing anything offers `retry`, which re-sends the last
prompt — the person who asked is the one who knows whether the request was still
wanted.

## What happens in one turn

1. **Think.** The request goes to a planner, which also decides whether this is
   a sketch, a scaffold, a diagram, a calculation or an edit. Nothing appears on
   the board yet.
2. **Partition.** The planner answers with up to five _regions_ — independent
   parts of one diagram, each with a short role such as `checkout` or `data`.
3. **Reserve.** The supervisor draws one frame per region. The frame is the
   reservation: it tells you where the agents are about to work before anything
   lands there.
4. **Draw.** Workers start in a staggered wave, one per region, each sliding its
   cursor in from the supervisor and filling its own frame one action at a time.
   No worker ever touches another region, so nothing has to be locked and a
   failure costs one region rather than the whole turn.

A region that fails before it draws anything leaves nothing behind: its frame is
removed. Once something has landed the frame stays, because a half-drawn region
with a frame is work you can keep editing, and work without one is a pile of
shapes loose on the board.

The room is sent one batch per action — a box with its label, an arrow with its
label and cardinalities, the region's heading — each written only after the
cursor has arrived. The browser hands each batch to the canvas a little at a
time, one element per 45 ms slice, so a box never appears after the text bound
inside it. Only agent batches are paced: a person's own edit arrives as the small
change they just made, and delaying it would be a lie about their own canvas. The
server says which is which, because the id alone cannot: a guest chooses their
own id.

Both sides pace from one number. The browser spreads a batch so it finishes
appearing inside `AGENT_REVEAL_MS`, and the orchestrator rests at least one reveal
tick at a stop before moving its cursor on. Those were two independent settings
once — the drawing took 540 ms to paint while the cursor rested 100 ms — and the
result was a cursor that finished a row and moved on while the row was still
appearing, which reads as the cursor being faster than the drawing.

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

## How a drawing appears

A turn is two animations that have to agree: a cursor that moves, and elements that
land under it. They are paced from one number, `AGENT_REVEAL_MS`, because two
independent settings is what produced a cursor that finished a row while the row
was still painting.

### Who moves

- **The supervisor** is seated as `lead` at the centre of the packed area. It drops
  every region's frame in one batch and never travels: the frames are the
  reservation, not the drawing.
- **Workers** sit one per region and are seated at the supervisor's own
  coordinates — they literally emerge from it — then travel to their region's first
  action. They start `staggerMs` apart (450 ms), which is what makes a wave read as
  a wave rather than four cursors appearing at once.
- **A sketch** is one worker labelled `drawing`, travelling to each action in turn.
  **An edit** is one labelled `editing` with no supervisor, because it reserves no
  space and has no frame to hold.

A seat carries a tool hint on the wire — a frame for the supervisor, a rectangle for
a worker — but an agent's cursor is always drawn as the plain arrow. A glyph at
cursor size reads as a smudge, and the label, not the glyph, is what says what the
agent is doing.

A seat is also a first waypoint. The room is told the peer arrived and where it is,
in that order, so a cursor appears the moment an agent sits down — which matters
most for the supervisor, whose only other signal is the frames it drops.

### A cursor's journey

`travel()` walks a straight line and emits a waypoint every `cursorStepMs` (40 ms,
so 25 a second), covering `speed × cursorStepMs` each time: 26 units a hop at the
hand pace of 650 units/s, and never more than 120 hops.

A diagram's cursor travels faster than a sketch's, because a diagram has a stop
for every box and every arrow rather than a handful of actions: `DIAGRAM_PACE`
multiplies the speed by 2.5, and `MAX_CURSOR_SPEED` (2 600 units/s) is the point
past which a hop stops reading as a move. Both are still speeds, so cadence is
untouched: a faster cursor takes longer hops, never rarer ones.

A sketch keeps the hand pace until its own wave would not fit the ceiling below,
and only then moves faster. That matters most for a table: its rows are long hops
across the view, and at 650 units/s the travel alone is most of five seconds.

Cadence and speed are separate settings on purpose. `AGENT_DELAY_SCALE` divides the
speed, so a slower turn takes smaller hops at the same rate — never the same hops
further apart. [Configuration](#configuration) has the long version of why that
distinction is load-bearing.

### The clock

`DEFAULT_TIMINGS` in `run.ts` is the whole of it, and only the last column's
multiplier is exposed to an operator:

| Knob           | Default | What it does                                      |
| -------------- | ------- | ------------------------------------------------- |
| `staggerMs`    | 450     | gap between workers starting, so a wave is a wave |
| `cursorStepMs` | 40      | how often a waypoint goes out                     |
| `cursorSpeed`  | 650     | scene units per second                            |
| `settleMs`     | 850     | how long a finished stop is held                  |
| `packWidth`    | 1 600   | where packed regions wrap onto another shelf      |

The reveal's two numbers live on the other side of the wire, in
`packages/shared/src/agent.ts`: `AGENT_REVEAL_MS` (200, the window both sides
honour) and `AGENT_REVEAL_STEP_MS` (45, how often the browser hands over a slice).
They are in the shared package precisely because the orchestrator has to rest for
the same window the browser paints over.

### How 25 waypoints a second become motion

A packet is a _target_, not a position: the browser commits presence on one
animation frame (with a timer fallback, so a hidden tab is never stale) and the
fork's `InteractiveCanvas` walks the drawn cursor toward that target —
`1 - exp(-dt / 70 ms)`, snapping past 220 px because a jump that size is a
teleport rather than a move, settling below 0.4 px, in scene coordinates so a
local pan cannot drag the animation off it.

The [README](../README.md#how-collaboration-works) covers that layer for every kind
of motion — cursors, element geometry, a followed viewport. The agent-specific part
is only that it sends positions and never animation, so its cursor is as smooth at
25 packets a second as at 250.

### How long a cursor stays

A batch is spread by the browser in 45 ms slices, sized `ceil(backlog / 4)` so it
finishes appearing inside one 200 ms window (see
[What happens in one turn](#what-happens-in-one-turn)). The rest is therefore what
has to outlast the spreading — but only far enough that the thing being drawn has
started to appear:

| Mode     | Rest between stops                                          | Batch                 |
| -------- | ----------------------------------------------------------- | --------------------- |
| diagram  | `clamp(revealDurationMs(n), 90, 120)`                       | one action            |
| sketch   | `max(revealDurationMs(n), min(settleMs / 2, 2000 / total))` | one action's elements |
| scaffold | `max(revealDurationMs(n), min(settleMs / 2, 2000 / total))` | one panel or one note |
| edit     | `max(90, settleMs / 2)`                                     | one target's change   |

Those are what each wave asks for, not what it always gets: every rest is
shortened together when the wave would otherwise run past the ceiling below, and
never below one reveal tick.

A sketch rests longer on a heavy action — a grid row is many elements — and is
never spread so thin that the cursor looks stuck. A scaffold paces exactly like a
sketch: a panel is one action and a note is another, so a wall of notes arrives
one at a time instead of in a paste. An edit is quicker throughout: it changes
something that already exists, and a hand reaching for a box does not linger over
it.

A diagram rests about two reveal ticks at each action, because it has forty of
them and a resting cursor is not drawing. When even that does not fit the ceiling
below, the rests are the first thing to go after the pace, and never below one
tick — under that the browser has not handed over the first element of a batch
before the cursor leaves.

### The five-second ceiling

A person watching an agent draw is deciding, the whole time, whether it understood
them — and that decision does not survive a long wait. So no wave is paced by a
fixed speed; each is paced against `DRAW_BUDGET_MS` (5 000 ms), which covers its
stagger, every hop, every rest, and the `settleMs` park before the cursor leaves.
That is true of a region, a sketch, a scaffold, a table and an edit alike: a table
is fourteen long hops across the view, and a scaffold at the caps is ninety-six
notes, and an edit turn may change thirty things.

The concessions are made in order of what they cost the viewer:

1. **Walk less.** Arrows are drawn nearest-first once every box is down. Plan order
   crosses a grid of tables and back for each relationship, and on a hospital
   schema that was a third of the wave's whole distance. Boxes keep their reading
   order, because that order is the story. This is a diagram's own concession; the
   other three are shared by every wave.
2. **Move faster.** `paceWave` raises the speed until the wave fits, up to
   `MAX_CURSOR_SPEED`. A longer hop still shows where the cursor went.
3. **Rest less.** Only at the ceiling does it shorten the stops, together rather
   than some and not others, down to one reveal tick.
4. **Take actions together.** If even the floor of one hop and one tick per stop is
   over budget, neighbouring actions are paired until it fits (`mergeStops` for a
   diagram, `pairUp` for a sketch or an edit). A block of forty boxes cannot be
   walked box by box in five seconds however fast the cursor goes, and a coarser
   drawing is more honest than a cursor nobody can follow.

`PACING_MARGIN_MS` (400) is held back from the budget because timers are not exact:
a `setTimeout(40)` costs about 41 ms, and the reveal work between waypoints costs a
little more again. A wave paced to the exact millisecond lands around 2% over,
which on a seventy-element region measured 165 ms — so the margin sits well above
that. The ceiling is a promise, not an average.

### What a flowchart contributes

A flowchart decides where the cursor goes next. The worker visits each box in
`layoutPlan`'s rank order — top rank first, then left to right, so the drawing
reads downwards — and then each arrow, taking the nearest one next because a
connection is not part of the story the way a box is.

A Mermaid flowchart contributes its own node order to that, and one more thing that
is easy to miss: its back-edges are ignored when ranking. A cycle such as
`retry --> api` is still drawn, but it weighs nothing, so a flow with a loop does
not stretch its artifact and send the cursor on a longer tour to say the same thing.

Nothing else about the text survives. The compile happens before the first cursor is
seated, so the animation cannot tell a flowchart from a plan — which is also what
makes the two paths look the same to a viewer.

### What a sequence diagram contributes

A sequence is the one artifact that still arrives whole, and the diagram's rule is
why: a sequence is read as one timeline, so its rows are laid out together rather
than under a cursor walking a lifeline for its own sake. The compiler runs before
the first seat, the worker travels to the region's centre, and the artifact fills
under it in emission order — heading, participants, fragments, lifelines, bars,
then messages. That order is what makes a conversation read as being laid out
rather than as arrows landing in an empty frame.

### Present, or trace

A flowchart is traced, a sequence presented. The flowchart's cursor walks its
stops in reading order, which is what makes it read as a colleague laying out
work; a sequence is read as one timeline, so it arrives whole under a cursor that
is not walking a lifeline for its own sake. Both are bounded by the same
five-second ceiling, which is what keeps a large region a walk rather than a
wait.

The trace is a property of `drawRegion` alone, and `travel` is the template: the
plan is complete before anything moves, so pacing never changes what is drawn.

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

Looking somewhere is a preference, not an instruction to draw over it. Once the
turn's size is known, its top-left corner is moved clear of every live element,
leaving `PLACEMENT_GAP` — sixty scene units — between the new drawing and
anything it would have touched. The drawing steps past the nearest thing in the
way, so one small shape under the corner moves the plan beside it rather than to
the far side of the board. This runs after planning, because only then does the
drawing have a size, and it reads the board again rather than the inventory the
model was shown, because people keep drawing while a model thinks.

A sketch is placed by moving the view it is anchored to: "centre" and "large"
are fractions of what the asker can see, so shifting the elements alone would
leave every anchor where it was and the drawing would not move at all. Shifting
the view and resolving again keeps the sketch identical, just somewhere it covers
nothing.

Tombstones hold no space. An undone turn gave that ground back, and the next ask
is free to use it. If the walk ever cannot settle, the drawing goes to the right
of everything, which is where a second ask went before placement existed.

## What the model is and is not asked

The planner is asked for meaning only. In diagram mode that means what the boxes
are and how they connect, written as Mermaid — or, when the request is a working
rather than a picture, the lines of TeX themselves; in sketch mode it means
what to draw and roughly where, in words; in scaffold mode it means which
template and what goes in each heading, never where a heading sits; in edit mode
it means which handle to change and in what way. It never sees or produces a
coordinate, a size in pixels, a colour value or a z-order. Geometry is computed
in code, which is why boxes do not overlap and arrows leave a border instead of
disappearing under a shape — and why neither a sketch nor a scaffold can be
scattered off-screen.

The vocabulary is deliberately plain, because the same planner serves a software
architecture, a study plan, an essay outline and a recipe. Mermaid's brackets say
what a box is — `A[Text]` a box, `A(Text)` a step, `A{Text}` a choice,
`A[(Text)]` something kept, `A((Text))` a person or role, `A>Text]` an aside — and
those compile to the node kinds the builder draws, several of which share a
shape. The label is what a reader actually reads. The prompt is told not to
assume the request is about software, and a test holds it to that: a prompt that
assumed it would bend every answer towards services and queues.

A region gets as many nodes as it needs and no more. The prompt does not reward a
fuller diagram, because a model asked for "two to six nodes" answers six every
time — which is what the first runs of this looked like. The same rule is why a
sketch is capped: asked for a circle, a model that is allowed to be "helpful"
will draw a circle, an arrow, a label and a legend.

Answers are validated before anything is drawn. When an answer is unusable, the
model is told exactly what failed — `line 4: the arrow after "cart" points at
nothing` for a flowchart, `nodes[3].label` for a plan — and gets one chance to
correct it.

## One model, two producers

The board has surfaces a person drives directly — open a template, jump to a
section, drop a note, download the result — and the rule that keeps them from
drifting is that **none of them is a second implementation**. Each one is the
agent's own machinery, reached without asking a model:

| Surface   | A person                          | The agent                             | One implementation                                 |
| --------- | --------------------------------- | ------------------------------------- | -------------------------------------------------- |
| Templates | picks one from the gallery        | chooses one from a described request  | `SCAFFOLDS`, in `@qqdraw/shared`                   |
| Sections  | reads the outline, clicks to jump | draws a frame per region and names it | `frameOutline()` reads the frames it already makes |
| Notes     | presses the note button           | fills a column of them in a scaffold  | `noteElements()`, in `@qqdraw/shared`              |
| Export    | downloads PNG, SVG or the scene   | —                                     | client-side only, by nature                        |

The catalog and the note recipe live in `@qqdraw/shared` rather than in the
server, because both sides have to agree on them. A gallery offering a layout the
agent cannot draw, or a note that does not sit next to an agent's note, would be
two products sharing a canvas.

### A plan, not a prompt

A blank template is a deterministic picture: a retro is three empty columns, and
no model needs to be asked which. So the gallery sends the ask with a **plan**:

```json
{
  "t": "ask",
  "prompt": "retrospective",
  "plan": { "mode": "scaffold", "scaffold": { "template": "retro" } }
}
```

The turn is otherwise identical — it seats cursors, draws a frame, lands the
columns one at a time, and reverts as one request. Two differences are deliberate:

- **No planner is called.** `run()` draws the plan it was handed instead of asking
  for one, so a template costs no tokens and cannot be misrouted by a model that
  reads "retro" as something else.
- **No "thinking" state.** That state means "waiting for a model". A plan arrives
  already decided, so the rail goes straight to drawing rather than claiming time
  is being spent somewhere it is not.

The client's plan is validated before it travels and again on arrival. The wire
parser checks only what needs no context — that the mode is `scaffold` and that
the template is one this build can draw, so a tab left open across a deploy is
refused rather than silently drawing something else. The server then reads it
with the same `parseAgentPlan` it uses on a model's answer: neither side is
trusted more than the other.

A plan-carrying ask still needs a prompt. The prompt is what the turn is recorded
and replayed as; it is simply never sent to a model.

### Notes are cards

A note is not an element type. It is a rectangle with a text element bound to it,
which is what makes resize, edit, undo and collaboration work without teaching the
canvas anything new. `noteElements()` in `@qqdraw/shared` is the one builder: the
note button calls it with a pale fill and centred words, a scaffold's card calls
it with a white fill and left-aligned words. What a producer chooses is only what
makes it that producer's — the fill, the size, the alignment.

Every note carries `customData.qqdraw.note`, beside `agent` when an agent drew it,
so "is this a note" is answerable from an element alone and does not depend on
matching a colour.

### Export is the one exception

The board can be downloaded as PNG, as SVG (with the scene embedded, so it opens
again here editable) or as a `.excalidraw` scene file. There is no agent
equivalent, and there cannot be: the bytes come from **this tab's renderer**, and
the server holds elements rather than pictures. An agent that announced "I
exported your board" would be describing a file it has no way to produce or
hand over. So export is documented as a person's surface, not quietly given a
fake agent twin.

Two details are worth knowing. Export always renders the light board: the canvas
is authored light in both themes and Carbon Dark inverts it with a CSS filter, so
a dark export would be inverted twice. And the export covers the _whole board_,
not the viewport — what is downloaded is the drawing, not the camera.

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
- A worker stays inside one frame; the supervisor holds the turn from the centre of
  the work.

## Configuration

Two different models do two different jobs, and their settings are separate:

| Variable                  | Job                                                                                  | Default                                                  |
| ------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `TYPESAFE_API_KEY`        | What a request is for: the tool, its strategy, the template, the dialect, the domain | none; the planner chooses every one itself               |
| `TYPESAFE_MODEL`          | The judgement model, pinned                                                          | `jev-latest`                                             |
| `TYPESAFE_SYSTEM_ONE_URL` | The judgement endpoint (a full path)                                                 | `https://api.typesafe.ai/v1/systemone`                   |
| `AGENT_LLM_API_KEY`       | The planner (an OpenAI-compatible chat model)                                        | none                                                     |
| `AGENT_LLM_BASE_URL`      | The planner host root; `/chat/completions` is appended                               | `https://api.openai.com/v1`                              |
| `AGENT_LLM_MODEL`         | The planner model                                                                    | `gpt-4o-mini`                                            |
| `AGENT_PLANNER`           | `stub` or `llm`                                                                      | follows the key: `llm` when one is set, `stub` otherwise |
| `AGENT_DEBUG`             | Log the planner's raw answer to stderr                                               | off                                                      |

`AGENT_PLANNER=stub` draws a fixed three-region diagram and never calls a model,
which is the fastest way to watch the wave and to tell a drawing bug apart from a
prompting one.

One account may start `AGENT_ASKS_PER_HOUR` turns an hour, 12 by default. It is
counted on the account rather than the board, so opening another board does not
buy more, and a refusal says when there will be room again.

The variable is this deployment's **default**, not its policy. The `/admin`
settings page has a **Turns per hour** field backed by
`platform_settings.agent_asks_per_hour`; a value there applies to the next ask,
without a redeploy. The column is nullable on purpose: `null` means "follow
`AGENT_ASKS_PER_HOUR`", so an untouched deployment still obeys its environment
file, and copying the variable into the row would turn a default into a value
that outlives the deploy that set it.

Accounts on the agent allow-list are exempt from the budget: they get unlimited
turns, and an exempt ask is not recorded, so unlisting an account hands it a
fresh budget rather than a debt. Under **Only whitelisted** access that means the
budget never applies at all — everyone who may ask is listed — which is the
intended trade, because the list is already an administrator vouching for those
accounts one at a time.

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

`repair:svg` repairs a picture the browser refuses to parse. An SVG shown through
an `<img>` is parsed as XML, so a namespace prefix used without a declaration is
a parse error — Excalidraw logs "Invalid SVG" and paints an empty box. Equation
files written by one build used `xlink:href` without carrying `xmlns:xlink` over
from MathJax's own root tag, so every one of them was unreadable:

```sh
bun run --cwd apps/server repair:svg
bun run --cwd apps/server repair:svg --apply
```

It adds the missing declaration and stores the corrected bytes as a new blob, so
the old bytes become orphans for `repair:files` to collect. Element ids, file ids
and versions are untouched, because the picture is the same picture. Restart the
server afterwards: a room that is already open keeps the files it loaded.

`repair:linear` repairs lines the canvas refuses to edit. A linear element is
stored as an absolute origin plus offsets from it, and Excalidraw's linear editor
insists the first offset is `[0, 0]` — a connector stored against its bounding box
logs "Linear element is not normalized" whenever it is selected, and shifts the
first time somebody drags it. Connectors and strokes written before the builders
rebased on the first point are stored that way:

```sh
bun run --cwd apps/server repair:linear
bun run --cwd apps/server repair:linear --apply
bun run --cwd apps/server repair:linear --apply --board <uuid>
```

It moves the origin to the first point and every offset with it, so the stroke is
the same stroke in the same place; points stored as `{x, y}` objects are rewritten
as pairs in the same pass, because those throw in the renderer rather than merely
looking odd. Tombstones are left alone, a second run is a no-op, and the usual
warning applies: restart the API first, or a live room flushes over the repair.
