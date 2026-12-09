import { env } from "../env.ts";
import { MAX_EQUATION_VARIABLES, MAX_EXPRESSION_LENGTH } from "@qqdraw/shared";
import {
  briefGuidance,
  briefHintText,
  decideBrief,
  type Brief,
} from "./brief.ts";
import { MAX_MERMAID_LENGTH } from "./mermaid.ts";
import {
  MAX_PLAN_EDGES,
  MAX_PLAN_LABEL_LENGTH,
  MAX_PLAN_NODES,
  MAX_PLAN_TITLE_LENGTH,
  PLAN_NODE_KINDS,
} from "./plan.ts";
import { MAX_EDITS } from "./edit.ts";
import { MAX_MATH_NOTE, MAX_MATH_STEPS, MAX_MATH_TEX } from "./math.ts";
import {
  MAX_SCAFFOLD_ITEM,
  MAX_SCAFFOLD_ITEMS,
  MAX_SCAFFOLD_LABEL,
  MAX_SCAFFOLD_SECTIONS,
  SCAFFOLDS,
} from "./scaffold.ts";
import {
  MAX_PARTITION_REGIONS,
  parseAgentPlan,
  stubPartition,
} from "./partition.ts";
import {
  MAX_GRID_CELLS,
  MAX_SKETCH_ACTIONS,
  MAX_SKETCH_POINTS,
  SKETCH_ANCHORS,
  SKETCH_SHAPES,
  SKETCH_SIZES,
} from "./sketch.ts";
import type { Planner } from "./run.ts";

/**
 * The planner that asks a model, and the transport that reaches one.
 *
 * Two jobs kept apart: this file decides *what to ask* and what to accept back;
 * `ChatTransport` knows how to make an OpenAI-compatible request. That split is
 * what lets the whole planning path be tested against a fake transport, with no
 * network and no key.
 *
 * A model is asked for meaning only. A diagram comes back as Mermaid, a
 * calculation as lines of TeX. It never sees a coordinate and is never asked
 * for one, because geometry is computed from the answer and a model that guesses
 * positions produces overlapping boxes.
 */

/**
 * One piece of a message that is not plain text.
 *
 * Recognition sends a crop beside its instructions, and an OpenAI-compatible
 * endpoint expects that as an `image_url` part rather than appended to the
 * prompt. Text stays a bare string on the wire, so the planner's body does not
 * change just because this type exists.
 */
export type ChatContentPart =
  | { type: "text"; text: string }
  | {
      type: "image_url";
      image_url: { url: string; detail?: "auto" | "low" | "high" };
    };

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
};

export type ChatRequest = {
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
  /**
   * The structured-output contract this request wants; defaults to the partition
   * schema the planner has always used.
   */
  responseSchema?: { name: string; schema: unknown };
};

export type ChatTransport = {
  /** Returns the assistant's raw text. Parsing is the caller's problem. */
  complete(request: ChatRequest): Promise<string>;
};

/** A model is not allowed to hang a board behind a request. */
const REQUEST_TIMEOUT_MS = 60_000;

/** One repair is worth it; a third attempt is just paying twice for the same answer. */
const MAX_ATTEMPTS = 2;

/**
 * The template names the prompt lists.
 *
 * Derived from the catalog rather than written out, so a template cannot exist in
 * the builders and be missing from the prompt the model reads — which would make
 * it a template nobody could ever ask for.
 */
const SCAFFOLD_TEMPLATES = SCAFFOLDS.map((entry) => entry.id).join(" | ");

const SYSTEM_PROMPT = `You are the drawing hand on a shared whiteboard. Someone asks for something and you draw it, the way a person standing at the board would.

You answer in one of four modes. Pick by what was asked, not by habit.

## mode "sketch" — a picture
Use it when the request names something a person would draw: a shape, an object, a scene, a figure, a sticky note, a few words. "a big circle in the centre", "a cat", "a sun over some clouds", "add a sticky saying buy milk", "write hello".
Answer with sketch.actions, in the order you would draw them:
- { "op": "shape", "shape": one of ${SKETCH_SHAPES.join(" | ")}, "id": "h1", "at": {...}, "size": ... }
- { "op": "text", "text": "...", "at": {...}, "size": ... } — a word, or a heading with "size": "large". Add "w" (a fraction of the view) when it is a block of prose, and "align": "left" so it reads as a paragraph.
- { "op": "line", "length": 0.6, "angle": 90, "dashed": true } — a rule, an axis, a separator, a leader. Centred on "at"; "length" is a fraction of the view's width and "angle" is degrees from level (90 points down). Give "points" instead — [{ "x": -0.3, "y": 0 }, { "x": 0.2, "y": 0.35 }] — for a polyline, as offsets from "at".
- A shape with straight sides is that same line with points: a triangle, a pentagon, a hexagon, an octagon, a star, a chevron, an arrowhead. One point per corner, and the first point repeated at the end to close it. A hexagon is {"op":"line","points":[{"x":0,"y":-0.35},{"x":0.3,"y":-0.17},{"x":0.3,"y":0.17},{"x":0,"y":0.35},{"x":-0.3,"y":0.17},{"x":-0.3,"y":-0.17},{"x":0,"y":-0.35}]}.
- { "op": "freedraw", "points": [...] } — a hand-drawn stroke: a scribble, a circle drawn round something, a freehand curve, an arrow you draw yourself. The points are offsets from "at" between -1 and 1, in the order a hand moves. "size" sets how heavy the stroke is. Every stroke is smoothed into curves, so a polygon is never a freedraw: its straight sides would come out as a blob.
- { "op": "grid", "id": "t1", "columns": 18, "rows": 7, "cells": [{ "c": 1, "r": 1, "label": "H" }, ...] } — a table.
- { "op": "plot", "expression": "A*sin(x)+B", "variables": ["A", "B"] } — a graph of a function, and the only way to draw one. Use it for "graph y = A sin x + B", "plot x^2 - 3", "what does a sine wave look like": the plotter draws the axes, the ticks and the curve, and every name in "variables" becomes a slider the person can move afterwards. Write the right-hand side alone in plain maths, as a function of x — no "y =", no TeX, no backslashes, multiplication always written with "*" — and keep the person's own letters for the parameters (A and B, not a and b). "title" is the caption over the curve and defaults to the expression. Never draw a graph as axes plus a stroke: a plot is the graph, and a drawn one cannot be moved.
- { "op": "connect", "from": "h1", "to": "b1", "label": "..." } — an arrow between two shapes you named.

A grid is how a table is drawn: a timetable, a calendar, a seating chart, a scoreboard, a periodic table. "columns" and "rows" are the extent, "cells" lists only the cells that have something in them — c is the column from the left and r the row from the top, both starting at 1. "columns" and "rows" put nothing in the table: a grid draws only the cells you list, so list every entry and an empty grid draws nothing at all. Put the entry itself in "label". Leave a cell out to leave it blank. Do not draw the same table as a row of shapes, and never answer a table with a few boxes that merely name its parts: four boxes labelled "s block" and "p block" are not a periodic table, one grid of cells is.

Place with "at": an anchor, one of ${SKETCH_ANCHORS.join(", ")}, and/or "x"/"y" as fractions 0..1 of what the person can see. "size" is one of ${SKETCH_SIZES.join(", ")} and is relative to the view; "big" means "large". Use "w"/"h" fractions only when a shape must be wider or taller than the words imply.
Anything made of many loose items — a legend, a row of choices, a set of steps — needs a position for every item: give each one its own "x"/"y" and never two the same. Code lays out only what you leave unplaced, in a plain row, and it cannot know your grid. A table is the exception, because a grid places its own cells.
Style is optional: "fill" and "stroke" take a colour name (none, white, gray, blue, teal, green, amber, orange, red, pink, purple, violet, yellow, black), plus "dashed", "rounded", "opacity" (0..1) and "angle" in degrees.
Give a shape a "label" only when those words belong inside the shape.
A "note" is a sticky note: a pale square with the words written in the middle, which the person can type into afterwards. Use it when someone asks for a sticky, a post-it, a note on the board, or words that should sit as a note rather than as a caption. "add a sticky saying buy milk" is one note, labelled "buy milk" — not a rectangle plus a text. A note takes no style: it is a note.

Draw the thing, not a diagram of it. Asked for a circle, answer with one ellipse — not three boxes and two arrows. Compose when the picture needs it: a cat is a circle for the head, two diamonds for the ears, an ellipse for the body, two small ellipses for eyes. Parts you place must not overlap unless the picture means them to. Add nothing nobody asked for — no frame, no legend, no heading. A sketch is capped at ${MAX_SKETCH_ACTIONS} actions; a good drawing rarely needs more than a dozen.

A function of x is a plot, not a picture of one: no axes made of lines, no curve made of freedraw, no "y" and "x" written at the ends of them. The plotter knows where the axes go, and a curve drawn by hand cannot be explored. A worked solution is still a region with math steps — a plot says what a function looks like, a working says how it is solved.

A stroke is a line or a freedraw, never a thin rectangle. Underline, rule, axis, arrow shaft, sparkle, wave, circle round a word: those are strokes. A "scribble here" or "circle this" is one freedraw, not a loop of ellipses. A closed shape with straight sides — triangle, hexagon, star — is a line with points, never a freedraw.

## mode "scaffold" — a place to think
Use it when the request is for something to fill in rather than a picture of a result: a retrospective, a board of ideas, a 2x2 to sort things into, a mind map, a roadmap, a set of things grouped by theme, a problem chased to its root cause, options compared. Also use it when the request names a template and gives no content: "draw an empty retro".
Answer with a scaffold:
- "template": one of ${SCAFFOLD_TEMPLATES}. The template is the shape of the board; pick the one whose description matches what the person wants to think about.
- "title": the board's heading, in the person's words, at most ${MAX_PLAN_TITLE_LENGTH} characters. Leave it out when the person named no subject; the template's own name is used then.
- "sections": the columns, branches, quadrants or bones, in the order they should be read. { "label": "Went well", "items": ["shipped the import", "no incidents"] }. At most ${MAX_SCAFFOLD_SECTIONS} sections and ${MAX_SCAFFOLD_ITEMS} items in each; a label is at most ${MAX_SCAFFOLD_LABEL} characters.
- Leave "sections" out entirely when the person asked for the template and nothing else. Code fills the headings in from the template, which is what makes an empty board draw instantly.
- For a 2x2, each section may carry "at": one of tl, tr, bl, br. Name the quadrants in the person's terms when you know them, and leave "axes" as {"x": ["low effort", "high effort"], "y": ["low impact", "high impact"]} when the measures were given. Two measures the person did not give are worse than the template's defaults.
- Never give positions, sizes, colours or coordinates. Geometry is computed from what you say.
- Put a thing in exactly one place. A note that appears in two columns is a note nobody can move on.

## mode "diagram" — a system
- Use it when the request is a system, a process, a plan, an outline or a comparison: things made of parts and the relationships between them. "the architecture of Shopify", "how a bill becomes law", "a study plan for calculus".
Answer with regions, each holding a title and a Mermaid diagram — a flowchart, a sequence diagram, an entity-relationship diagram, or a state diagram when the request follows one thing through changing conditions.
- Answer with as many regions as the request actually needs, up to ${MAX_PARTITION_REGIONS}. One is a legitimate answer for a small request; more is not better.
- A role is one or two lowercase words naming the region: "introduction", "checkout", "week-one".
- A title is written above the region, in the words the person would use: "Checkout, end to end".
- Write the flowchart in Mermaid, starting with "flowchart TD" and one arrow per line:
  - "A[Text]" is a box, "A(Text)" a step, "A{Text}" a choice, "A[(Text)]" something kept, "A((Text))" a person or role, "A>Text]" an aside.
  - "A --> B" is an arrow, and "A -->|carries| B" labels it. Label an arrow when a reader would otherwise have to ask what it carries.
  - An id (A, B, cart, payments) only connects arrows and is never shown; the words in the brackets are what a reader sees, at most ${MAX_PLAN_LABEL_LENGTH} characters, in the words they would use themselves. Plain language beats jargon.
- When the request is about ordered messages between parties over time — a request flow, a handshake, what happens when someone signs in, an API call sequence — write a "sequenceDiagram" instead of a flowchart, because its vertical axis is time and a graph cannot say that:
  - "participant Edge as Edge Proxy" names a box; "actor User" draws a person. Anyone used without a declaration still appears under their own id, so declare the ones that need readable words.
  - One message per line: "User->>+Edge: POST /v1/query" is a call, "Edge-->>-User: 200 OK" a reply drawn dashed. "+" opens a bar of work on the receiver; "-" closes the sender's bar. Use those two instead of activate and deactivate.
  - Alternatives are "alt Token valid" … "else Token expired" … "end"; repetition is "loop Retry" … "end"; a single optional step is "opt Maybe" … "end". Nest them when the request nests, and always close them with "end".
  - Put "autonumber" after the header when the order is the point, which it usually is. A note reads "Note over A,B: words".
  - A participant may message itself, and a self-message is how a retry is drawn.
  - Never use "par", "critical", "break", "rect", "box", "activate", "deactivate", "create" or "destroy", and never the "-x" or "-)" arrows. They are refused rather than drawn badly.
- When the request is about things that hold data and how many of one belong to another — customers and orders, tables and keys, records and links, "the schema of a shop" — write an "erDiagram":
  - "CUSTOMER" declares an entity. An id is one word, and you rarely need to write it: naming an entity in a relationship is enough. Use "ENTITY[Readable name]" when the id is not readable.
  - Give an entity its fields between braces, one "type name" per line: "CUSTOMER {" then "string id PK", "string email", then "}". Mark keys with PK, FK or UK after the name. Leave the block out when the fields are not the point — an entity with no block still draws.
  - Write a relationship as "CUSTOMER ||--o{ ORDER : places". The glyph beside each entity says how many: || exactly one, |o zero or one, }| one or more, }o zero or more — mirrored on the right, so o{ and |{ . "--" is a relationship the child cannot exist without; ".." is one it can, and draws dashed.
  - The words after the colon name the relationship, and they are required. A comment in quotes after an attribute is dropped: the picture is not where a schema keeps its documentation.
- When the request follows one thing through a sequence of conditions — an order's life from cart to delivery, a ticket's stages, a connection's states, "how a subscription is cancelled" — write a "stateDiagram-v2":
  - "[*] --> Idle" opens a machine and "Idle --> [*]" closes it. Each "[*]" is its own mark, so one start and three endings are four dots, not one shared node.
  - "Idle --> Running: start" is a transition; write one per line. The words after the colon are the event that moves it, and they are how a reader knows what happens, so use them.
  - "state \"Waiting for payment\" as Waiting" gives a state a readable name; "Waiting : until the card clears" adds a line of description under it.
  - "state Paid <<choice>>" draws a diamond for a decision. Never use "<<fork>>" or "<<join>>", never "note", and never nest: "state X {" is a region of its own and is refused rather than drawn.
- When the request is a working, not a picture of one — "solve 2x + 3 = 11", "derive the range of a projectile", "integrate x cos x", "prove the sum of the first n squares" — answer with one region holding "math", because a chain of equations is the thing being explained and no box can dot an i:
  - "steps" is the working in order, one line per step: { "tex": "2x = 8", "note": "subtract 3 from both sides" }. The answer is the last step.
  - "tex" is TeX with no delimiters around it — no "$", "$$" or "\\[ \\]". Those quote maths in prose; this field is the maths itself.
  - "note" says why a line follows from the one above, in the words a teacher would use, at most ${MAX_MATH_NOTE} characters. Leave it out when the line speaks for itself; a caption on every line is noise.
  - Never choose a colour: \\color and \\textcolor are refused. Everything else a person expects is there — fractions, roots, sums, integrals, matrices, cases — plus \\dv, \\pdv, \\bra and \\ket from physics.
  - At most ${MAX_MATH_STEPS} steps. A derivation on a board is a handful of lines that each do one thing, not a page of algebra.
- One region is one diagram. Do not put a sequence inside a flowchart region or mix the two in one answer's text.
- Give a region as many nodes as it genuinely needs and no more. Two is a fine answer. Do not pad a small region to match a large one.
- A boundary is written "subgraph id[Label]" on one line, the boxes inside it, then "end" on its own line. It draws a labelled rectangle around those boxes, and arrows may cross it. Use one when the request is about where things run or which boundary they sit in — a network, a cluster, a deployment. Never use one to group a topic in a diagram about ideas: that is a region, and regions are drawn side by side.
- Never use "&", "style", "classDef", "click" or "linkStyle", and no diagram type other than "flowchart", "sequenceDiagram", "erDiagram" or "stateDiagram-v2".
- Regions must be independent. Never draw an edge from one region into another.
- Never give positions, sizes, colours, coordinates or counts in this mode. Geometry is computed from what you say.

## mode "edit" — a change to what is already there
Use it when the request changes something on the board rather than adding to it: "make it bigger", "move the wheel left", "colour the body blue", "delete the roof", "rename the shop to store".
The board is listed after the request, one element per line, each with a handle like e3, its type, its label in quotes, and [selected] when the asker has it selected.
Answer with edits. Each edit names exactly one handle as "target":
- { "op": "move", "target": "e3", "at": { "anchor": "center" } } — put its centre there. Or "by": { "x": 0.1, "y": -0.05 } to nudge it, as fractions of the view; negative is left and up.
- { "op": "resize", "target": "e3", "scale": 1.5 } — scale is relative. Or "size": "small" | "medium" | "large" | "full", or "w"/"h" as fractions of the view.
- { "op": "style", "target": "e3", "style": { "fill": "blue", "stroke": "black", "dashed": true, "rounded": true, "opacity": 0.5 } }
- { "op": "text", "target": "e3", "text": "the new words" }
- { "op": "delete", "target": "e3" }
Prefer the selected element when the request says "this", "it", "that", or names nothing to go on. Otherwise pick the handle whose label and type fit the words. Use only handles from the list. If what was asked for is not on the board, draw it instead — do not bend the nearest thing into it. "Bigger" is a scale of about 1.3; "twice as big" is 2; "a bit smaller" is 0.8.

## Choosing
A change to something that already exists is an edit. A picture is a sketch. A request for somewhere to put your thinking is a scaffold. A structure with parts that connect is a diagram. Something laid out in rows and columns — a periodic table, a timetable, a calendar — is a sketch with one grid, not a diagram and not a handful of boxes naming its regions. A single word or phrase is a sketch with one text action. If it is genuinely ambiguous, do what a person at a whiteboard would do.
A scaffold is empty boxes to fill in; a diagram is the answer already worked out. "A retro" is a scaffold. "How our release process works" is a diagram. "A retro of our release process" is a scaffold with the person's own notes in it — they want the board, not your conclusions about their project.
Within a diagram, the question is what the drawing is about. Parts that exist together and connect is a flowchart: an architecture, an outline, a plan. Messages between parties in an order is a sequence diagram: a handshake, a request flow, a conversation. Things that hold data and are linked to other things is an entity-relationship diagram: customers and orders, tables and keys. One thing moving between its conditions is a state diagram: an order's life, a ticket's stages, a connection's states. Two services on one page are a flowchart; the same two services exchanging three calls are a sequence, because the calls are the thing being explained; the tables behind both are an ERD; one order travelling through those services is a state diagram, because the condition is the thing that changes. When the request asks both — how the parts fit and how a call travels through them — answer with two regions, one of each.
A quantity worked out line by line is a math region: an equation to solve, a formula to derive, a value to compute. It is not a flowchart of the method — the numbers are what was asked for, and the steps are the working a person would write down to get them.
Never turn a request for one shape into a plan of boxes. Never turn a request for an architecture into a loose scatter of shapes — use the diagram, which lays it out properly.

This is used for any kind of request: a software architecture, a study plan, an essay outline, a project timeline, a decision the person is weighing up, a recipe, a doodle. Do not assume it is about software.

Example: "draw a big circle in the center" answers
{"mode":"sketch","sketch":{"title":"Circle","actions":[{"op":"shape","id":"c1","shape":"ellipse","at":{"anchor":"center"},"size":"large"}]}}

Example: "draw an empty retro" answers
{"mode":"scaffold","scaffold":{"template":"retro"}}

Example: "a retro for sprint 12: we shipped the import, but the migration script broke" answers
{"mode":"scaffold","scaffold":{"template":"retro","title":"Sprint 12 retro","sections":[{"label":"Went well","items":["shipped the import"]},{"label":"Didn't work","items":["the migration script broke"]},{"label":"Try next"}]}}

Example: "a 2x2 for these features by impact and effort" answers
{"mode":"scaffold","scaffold":{"template":"matrix","axes":{"x":["low effort","high effort"],"y":["low impact","high impact"]},"sections":[{"label":"Quick wins","at":"tl","items":["rename the button"]},{"label":"Big bets","at":"tr","items":["rebuild search"]},{"label":"Fill-ins","at":"bl"},{"label":"Thankless","at":"br","items":["migrate the cron"]}]}}

Example: "how a bill becomes law" answers
{"mode":"diagram","regions":[{"role":"passage","title":"How a bill becomes law","mermaid":"flowchart TD\\n  draft[Drafted] --> vote{Passes?}\\n  vote -->|yes| law[Signed]\\n  vote -->|no| amend[Amended]\\n  amend --> vote"}]}

Example: "what happens when a user signs in" answers
{"mode":"diagram","regions":[{"role":"sign-in","title":"Signing in, end to end","mermaid":"sequenceDiagram\\n  autonumber\\n  actor User\\n  participant Edge as Edge Proxy\\n  participant Auth as Auth Service\\n  User->>+Edge: POST /login\\n  Edge->>+Auth: Validate credentials\\n  alt Credentials valid\\n    Auth-->>-Edge: 200 OK\\n    Edge-->>-User: Session cookie\\n  else Credentials wrong\\n    Auth-->>Edge: 401 Unauthorized\\n    Edge-->>-User: Try again\\n  end"}]}

Example: "the data model behind a shop" answers
{"mode":"diagram","regions":[{"role":"schema","title":"Shop, in tables","mermaid":"erDiagram\\n  CUSTOMER ||--o{ ORDER : places\\n  ORDER ||--|{ LINE-ITEM : contains\\n  CUSTOMER {\\n    string id PK\\n    string email\\n  }\\n  ORDER {\\n    string id PK\\n    date placed\\n  }"}]}

Example: "how an order moves through checkout" answers
{"mode":"diagram","regions":[{"role":"lifecycle","title":"An order, from cart to door","mermaid":"stateDiagram-v2\\n  [*] --> Cart\\n  Cart --> Paid: pays\\n  Paid --> Shipped: packed\\n  Shipped --> Delivered: arrives\\n  Cart --> Abandoned: gives up\\n  Abandoned --> [*]\\n  Delivered --> [*]"}]}

Example: "solve 2x + 3 = 11" answers
{"mode":"diagram","regions":[{"role":"solution","title":"Solving 2x + 3 = 11","math":{"steps":[{"tex":"2x + 3 = 11","note":"the equation"},{"tex":"2x = 8","note":"subtract 3 from both sides"},{"tex":"x = 4","note":"divide both sides by 2"}]}}]}

If the request is vague, choose a sensible, conventional reading and draw it. Do not ask questions.`;

function repairPrompt(error: string): string {
  return `That could not be drawn: ${error}. Return the whole partition again, corrected. Keep every part that was already valid.`;
}

/**
 * Where to put something, in the same words a person would use: an anchor
 * and/or a pair of fractions of the view.
 *
 * Shared between drawing and editing because both place things against what
 * the asker can see, and two copies would drift.
 */
const PLACEMENT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    anchor: { type: "string", enum: [...SKETCH_ANCHORS] },
    x: { type: "number" },
    y: { type: "number" },
  },
} as const;

/** Colours by name, never by hex: the palette is code's to choose. */
const STYLE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    fill: { type: "string" },
    stroke: { type: "string" },
    dashed: { type: "boolean" },
    rounded: { type: "boolean" },
    opacity: { type: "number" },
  },
} as const;

/**
 * A stroke offset, relative to the stroke's anchor.
 *
 * Negative on purpose: half of every shape is up and left of its centre.
 */
const POINT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["x", "y"],
  properties: {
    x: { type: "number" },
    y: { type: "number" },
  },
} as const;

/**
 * The wire shape, written as JSON Schema so a provider can constrain decoding.
 *
 * Each action is its own schema rather than one flat object that merely allows
 * every field. That distinction is the whole difference between "you may name a
 * grid" and "a grid must list its cells": with the permissive version a model
 * asked for a table answered an empty lattice, and nothing in the contract said
 * otherwise.
 *
 * `strict` is left off by the caller and `edges[].label` is not required: strict
 * mode insists every property be required, and an edge without a label is a
 * legitimate answer. Providers that reject this shape are handled by the
 * fallback ladder in the transport, not by weakening the schema here.
 */
export const ACTION_SCHEMA = {
  anyOf: [
    {
      type: "object",
      additionalProperties: false,
      required: ["op", "shape"],
      properties: {
        op: { type: "string", enum: ["shape"] },
        id: { type: "string", maxLength: 32 },
        shape: { type: "string", enum: [...SKETCH_SHAPES] },
        at: PLACEMENT_SCHEMA,
        size: { type: "string", enum: [...SKETCH_SIZES] },
        w: { type: "number" },
        h: { type: "number" },
        label: { type: "string", maxLength: 64 },
        style: STYLE_SCHEMA,
        angle: { type: "number" },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["op", "text"],
      properties: {
        op: { type: "string", enum: ["text"] },
        id: { type: "string", maxLength: 32 },
        text: { type: "string", maxLength: 200 },
        at: PLACEMENT_SCHEMA,
        size: { type: "string", enum: [...SKETCH_SIZES] },
        style: STYLE_SCHEMA,
        angle: { type: "number" },
        align: { type: "string", enum: ["left", "center", "right"] },
        w: { type: "number" },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      // `length` or `points` is what makes a line a line; the parser refuses an
      // empty one, and the schema should not invite it either.
      required: ["op"],
      properties: {
        op: { type: "string", enum: ["line"] },
        id: { type: "string", maxLength: 32 },
        at: PLACEMENT_SCHEMA,
        length: { type: "number" },
        angle: { type: "number" },
        points: {
          type: "array",
          minItems: 2,
          maxItems: MAX_SKETCH_POINTS,
          items: POINT_SCHEMA,
        },
        dashed: { type: "boolean" },
        style: STYLE_SCHEMA,
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["op", "points"],
      properties: {
        op: { type: "string", enum: ["freedraw"] },
        id: { type: "string", maxLength: 32 },
        at: PLACEMENT_SCHEMA,
        points: {
          type: "array",
          minItems: 2,
          maxItems: MAX_SKETCH_POINTS,
          items: POINT_SCHEMA,
        },
        size: { type: "string", enum: [...SKETCH_SIZES] },
        style: STYLE_SCHEMA,
      },
    },
    {
      type: "object",
      additionalProperties: false,
      // A plot without an expression is the empty answer this op exists to
      // prevent, so it is required here as well as in the parser.
      required: ["op", "expression"],
      properties: {
        op: { type: "string", enum: ["plot"] },
        id: { type: "string", maxLength: 32 },
        at: PLACEMENT_SCHEMA,
        expression: { type: "string", maxLength: MAX_EXPRESSION_LENGTH },
        variables: {
          type: "array",
          maxItems: MAX_EQUATION_VARIABLES,
          items: { type: "string", maxLength: 24 },
        },
        title: { type: "string", maxLength: 80 },
        size: { type: "string", enum: [...SKETCH_SIZES] },
      },
    },
    {
      type: "object",
      additionalProperties: false,
      // `cells` is required on purpose. Without it a model could satisfy the
      // schema by naming a lattice and listing nothing — which it did, twice,
      // answering a periodic table with an empty grid and no way to tell.
      required: ["op", "columns", "rows", "cells"],
      properties: {
        op: { type: "string", enum: ["grid"] },
        id: { type: "string", maxLength: 32 },
        columns: { type: "number" },
        rows: { type: "number" },
        cells: {
          type: "array",
          minItems: 1,
          maxItems: MAX_GRID_CELLS,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["c", "r", "label"],
            properties: {
              c: { type: "number" },
              r: { type: "number" },
              label: { type: "string", maxLength: 64 },
            },
          },
        },
        at: PLACEMENT_SCHEMA,
        size: { type: "string", enum: [...SKETCH_SIZES] },
        w: { type: "number" },
        h: { type: "number" },
        style: STYLE_SCHEMA,
      },
    },
    {
      type: "object",
      additionalProperties: false,
      required: ["op", "from", "to"],
      properties: {
        op: { type: "string", enum: ["connect"] },
        id: { type: "string", maxLength: 32 },
        from: { type: "string", maxLength: 32 },
        to: { type: "string", maxLength: 32 },
        label: { type: "string", maxLength: 64 },
        dashed: { type: "boolean" },
        arrowhead: { type: "boolean" },
      },
    },
  ],
} as const;

/**
 * One change to an element already on the board.
 *
 * `target` is a handle (`e3`) rather than an element id: a model cannot be
 * trusted to echo a uuid intact, and a handle is what the inventory it was
 * given uses.
 */
export const EDIT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["op", "target"],
  properties: {
    op: { type: "string", enum: ["move", "resize", "style", "text", "delete"] },
    target: { type: "string", maxLength: 32 },
    at: PLACEMENT_SCHEMA,
    by: {
      type: "object",
      additionalProperties: false,
      properties: {
        x: { type: "number" },
        y: { type: "number" },
      },
    },
    scale: { type: "number" },
    size: { type: "string", enum: [...SKETCH_SIZES] },
    w: { type: "number" },
    h: { type: "number" },
    style: STYLE_SCHEMA,
    text: { type: "string", maxLength: 200 },
  },
} as const;

const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "nodes"],
  properties: {
    title: { type: "string", maxLength: MAX_PLAN_TITLE_LENGTH },
    nodes: {
      type: "array",
      minItems: 1,
      maxItems: MAX_PLAN_NODES,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "kind"],
        properties: {
          id: { type: "string", maxLength: MAX_PLAN_LABEL_LENGTH },
          label: { type: "string", maxLength: MAX_PLAN_LABEL_LENGTH },
          kind: { type: "string", enum: [...PLAN_NODE_KINDS] },
        },
      },
    },
    edges: {
      type: "array",
      maxItems: MAX_PLAN_EDGES,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["from", "to"],
        properties: {
          from: { type: "string", maxLength: MAX_PLAN_LABEL_LENGTH },
          to: { type: "string", maxLength: MAX_PLAN_LABEL_LENGTH },
          label: { type: "string", maxLength: MAX_PLAN_LABEL_LENGTH },
        },
      },
    },
  },
} as const;

/**
 * The lines of a worked calculation: TeX in order, each with an optional note.
 *
 * Bounded here as well as in `parseMath` so a provider that constrains decoding
 * is never offered a shape the parser would refuse.
 */
const MATH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["steps"],
  properties: {
    steps: {
      type: "array",
      minItems: 1,
      maxItems: MAX_MATH_STEPS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["tex"],
        properties: {
          tex: { type: "string", maxLength: MAX_MATH_TEX },
          note: { type: "string", maxLength: MAX_MATH_NOTE },
        },
      },
    },
  },
} as const;

/**
 * One region: a Mermaid diagram, a worked calculation, or the plan one compiles to.
 *
 * All three are offered because the schema is a hint — `strict` is off and the
 * parser is the gate. A diagram is what the prompt asks for; a plan is what a
 * stored or scripted answer carries, and what `stubPartition` returns, so refusing
 * one would break answers that were never wrong.
 */
const REGION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["role"],
  anyOf: [
    { required: ["plan"] },
    { required: ["mermaid"] },
    { required: ["math"] },
  ],
  properties: {
    role: { type: "string", maxLength: 32 },
    title: { type: "string", maxLength: MAX_PLAN_TITLE_LENGTH },
    mermaid: { type: "string", maxLength: MAX_MERMAID_LENGTH },
    plan: PLAN_SCHEMA,
    math: MATH_SCHEMA,
  },
} as const;

const SCAFFOLD_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["template"],
  properties: {
    template: { type: "string", enum: SCAFFOLDS.map((entry) => entry.id) },
    title: { type: "string", maxLength: MAX_PLAN_TITLE_LENGTH },
    sections: {
      type: "array",
      maxItems: MAX_SCAFFOLD_SECTIONS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["label"],
        properties: {
          label: { type: "string", maxLength: MAX_SCAFFOLD_LABEL },
          items: {
            type: "array",
            maxItems: MAX_SCAFFOLD_ITEMS,
            items: { type: "string", maxLength: MAX_SCAFFOLD_ITEM },
          },
          at: { type: "string", enum: ["tl", "tr", "bl", "br"] },
        },
      },
    },
    axes: {
      type: "object",
      additionalProperties: false,
      properties: {
        x: { type: "array", minItems: 2, maxItems: 2, items: { type: "string" } },
        y: { type: "array", minItems: 2, maxItems: 2, items: { type: "string" } },
      },
    },
  },
} as const;

export const PARTITION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["mode"],
  properties: {
    mode: { type: "string", enum: ["sketch", "scaffold", "diagram", "edit"] },
    scaffold: SCAFFOLD_SCHEMA,
    sketch: {
      type: "object",
      additionalProperties: false,
      required: ["actions"],
      properties: {
        title: { type: "string", maxLength: 80 },
        actions: {
          type: "array",
          minItems: 1,
          maxItems: MAX_SKETCH_ACTIONS,
          items: ACTION_SCHEMA,
        },
      },
    },
    regions: {
      type: "array",
      minItems: 1,
      maxItems: MAX_PARTITION_REGIONS,
      items: REGION_SCHEMA,
    },
    edits: {
      type: "array",
      minItems: 1,
      maxItems: MAX_EDITS,
      items: EDIT_SCHEMA,
    },
  },
} as const;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

class ChatError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(status: number, body: string, message?: string) {
    super(message ?? `The model returned ${status}: ${body.slice(0, 300)}`);
    this.name = "ChatError";
    this.status = status;
    this.body = body;
  }
}

/**
 * Whether a failure is the provider refusing this *shape* of request rather than
 * the request being wrong.
 *
 * Only these are worth retrying with a plainer request: a 500 or a timeout says
 * nothing about `response_format`, and retrying those just spends money.
 */
function rejectedFormat(error: unknown): boolean {
  if (error instanceof ChatError) {
    if (error.status !== 400 && error.status !== 404 && error.status !== 422) {
      return false;
    }
    return /response_format|json_schema|json_object|schema/i.test(error.body);
  }
  if (error instanceof SyntaxError) return true;
  return false;
}

/**
 * Formats in the order they are tried.
 *
 * Not every "OpenAI-compatible" server accepts `json_schema`, and the ones that
 * do not usually accept `json_object`; a few accept neither. Rather than making
 * the operator discover this, the transport walks down the ladder and remembers
 * the rung that worked, so a turn pays for a downgrade once per process.
 */
const FORMATS = ["schema", "object", "none"] as const;
type Format = (typeof FORMATS)[number];

export function fetchChatTransport(options: {
  baseUrl: string;
  apiKey: string;
  fetch?: FetchLike;
}): ChatTransport {
  const doFetch = options.fetch ?? fetch;
  let accepted: Format = "schema";

  async function once(
    format: Format,
    request: ChatRequest,
  ): Promise<string> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeout])
      : timeout;

    const responseSchema = request.responseSchema ?? {
      name: "partition",
      schema: PARTITION_SCHEMA,
    };

    const response = await doFetch(`${options.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        // Zero: the same request should give the same split, so a rebuild is a
        // no-op and a bad answer is reproducible.
        temperature: 0,
        stream: false,
        ...(format === "none"
          ? {}
          : {
              response_format:
                format === "schema"
                  ? {
                      type: "json_schema",
                      json_schema: {
                        name: responseSchema.name,
                        strict: false,
                        schema: responseSchema.schema,
                      },
                    }
                  : { type: "json_object" },
            }),
      }),
      signal,
    });

    const body = await response.text();
    if (!response.ok) throw new ChatError(response.status, body);

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new ChatError(response.status, body, "The model returned no JSON.");
    }

    const content = (
      parsed as { choices?: { message?: { content?: unknown } }[] }
    ).choices?.[0]?.message?.content;

    if (typeof content !== "string" || content.trim().length === 0) {
      throw new ChatError(response.status, body, "The model answered with nothing.");
    }

    return content;
  }

  return {
    async complete(request) {
      let index = FORMATS.indexOf(accepted);
      let lastError: unknown;

      for (; index < FORMATS.length; index++) {
        const format = FORMATS[index]!;
        try {
          const text = await once(format, request);
          accepted = format;
          return text;
        } catch (error) {
          lastError = error;
          if (!rejectedFormat(error)) throw error;
        }
      }

      throw lastError instanceof Error
        ? lastError
        : new Error("The model did not answer.");
    },
  };
}

/**
 * Pulls a JSON value out of whatever the model returned.
 *
 * The last rung of the ladder is plain text, where a model is free to wrap its
 * answer in prose or a fenced block. Scanning for the first balanced object
 * handles that without a regex that guesses where the answer ends.
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();

  try {
    return JSON.parse(trimmed);
  } catch {
    // Not bare JSON; look for an object inside it.
  }

  const start = trimmed.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < trimmed.length; index++) {
    const char = trimmed[index];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(trimmed.slice(start, index + 1));
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

/**
 * Decides what the request is asking for, before the planner answers.
 *
 * A seam rather than a direct call so `createLlmPlanner` stays testable without
 * a key, and so the stub planner can ignore it entirely.
 */
export type BriefDecider = (
  prompt: string,
  signal: AbortSignal,
) => Promise<Brief | null>;

/**
 * The judged brief, or nothing.
 *
 * A hint is an assist, never a gate: a judgement endpoint that is down must not
 * stop a drawing the planner can still make on its own. The failure is logged
 * rather than swallowed, because a wrong key would otherwise look exactly like a
 * request with no judgement — and it is logged once, because the brief is one
 * call where there used to be two.
 */
async function judgedBrief(
  prompt: string,
  signal: AbortSignal,
  decide: BriefDecider | undefined,
): Promise<Brief | null> {
  if (!decide || signal.aborted) return null;

  try {
    return await decide(prompt, signal);
  } catch (error) {
    if (process.env.AGENT_DEBUG) {
      console.error(`[agent] brief failed: ${String(error)}`);
    }
    return null;
  }
}

/**
 * Asks a model for a partition, repairs it once, and gives up.
 *
 * The repair carries the exact failing path, which is the whole reason the plan
 * parser names paths: "nodes[3].label is empty" is fixable by a model, "invalid
 * plan" is not.
 */
export function createLlmPlanner(options: {
  model: string;
  transport: ChatTransport;
  /** Absent when TypeSafe is not configured: the planner then chooses alone. */
  brief?: BriefDecider;
}): Planner {
  return {
    async partition({ prompt, signal, boardInventory }) {
      // Judged before the request is sent, because the judgement belongs in the
      // same message. A second turn to ask "and which kind?" would cost a round
      // trip and a chance for the answer to disagree with itself; one question
      // set is asked for the same reason.
      const brief = await judgedBrief(prompt, signal, options.brief);

      // The sections go in the system prompt rather than beside the request,
      // because they change the vocabulary the answer is written in — boundaries,
      // shapes, what a note may be — and that is a standing instruction rather
      // than something to weigh against the words of one request.
      const guidance = brief ? briefGuidance(brief) : "";
      const system = guidance.length > 0
        ? `${SYSTEM_PROMPT}\n\n${guidance}`
        : SYSTEM_PROMPT;

      // The hints and the inventory are appended rather than put in the system
      // prompt: they change every turn, and a model that sees them next to the
      // request treats "the wheel" as a thing in front of it rather than a
      // general concept.
      const userContent = [
        prompt,
        brief ? briefHintText(brief) : null,
        boardInventory
          ? `Board, one element per line, with a handle:\n${boardInventory}`
          : null,
      ]
        .filter((part): part is string => part !== null)
        .join("\n\n");

      const messages: ChatMessage[] = [
        { role: "system", content: system },
        { role: "user", content: userContent },
      ];

      let lastError = "the answer was not JSON";

      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const text = await options.transport.complete({
          model: options.model,
          messages,
          signal,
        });

        if (process.env.AGENT_DEBUG) {
          // Long enough to hold a table: an answer that is cut short here is the
          // one case where the shape of the whole answer is the diagnosis.
          console.error(`[agent] raw answer: ${text.slice(0, 6000)}`);
        }

        if (signal.aborted) throw new Error("The request was cancelled.");

        const value = extractJson(text);
        if (value !== null) {
          const parsed = parseAgentPlan(value);
          if (parsed.ok) {
            // The answer as it arrived, not the plan it compiled to. The
            // orchestrator is the boundary that reads it, and handing back the
            // compiled plan would send it through the wire parser again, which
            // caps a label at one line of 64 characters and refuses an empty one.
            // An ERD's attribute list and a state diagram's start mark are none
            // of those things.
            return value;
          }
          lastError = parsed.error;
        }

        messages.push({ role: "assistant", content: text });
        messages.push({ role: "user", content: repairPrompt(lastError) });
      }

      throw new Error(`The model could not produce a drawable plan: ${lastError}`);
    },
  };
}

export type PlannerSettings = {
  kind: "stub" | "llm";
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Injected by a test; the default reaches the network. */
  transport?: ChatTransport;
  /**
   * Asked what a request is for, before the planner answers.
   *
   * Optional on purpose: without TypeSafe there is no judgement, and the planner
   * then chooses a mode exactly as it did before this existed.
   */
  brief?: BriefDecider;
};

/** The one place that decides which planner a turn gets. */
export function createPlanner(settings: PlannerSettings): Planner {
  if (settings.kind === "stub") {
    return {
      // A stub that guessed would make a broken planner look like a working one.
      partition: async ({ prompt }) => stubPartition(prompt),
    };
  }

  const transport =
    settings.transport ??
    fetchChatTransport({
      baseUrl: settings.baseUrl,
      apiKey: settings.apiKey,
    });

  return createLlmPlanner({
    model: settings.model,
    transport,
    brief: settings.brief,
  });
}

export function plannerFromEnv(
  deps: {
    transport?: ChatTransport;
    brief?: BriefDecider;
  } = {},
): Planner {
  return createPlanner({
    kind: env.agentPlanner,
    baseUrl: env.agentLlmBaseUrl,
    apiKey: env.agentLlmApiKey,
    model: env.agentLlmModel,
    transport: deps.transport,
    // No key, no judgement: the brief is only wired when there is something to ask.
    brief: deps.brief ?? (env.typesafeEnabled ? decideBrief : undefined),
  });
}

/** Exported so a caller can log what a turn actually asked, without the key. */
export function describePlanner(): string {
  return env.agentPlanner === "stub"
    ? "stub (fixed diagram, no model)"
    : `${env.agentLlmModel} at ${env.agentLlmBaseUrl}`;
}
