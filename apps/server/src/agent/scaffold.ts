import { generateNKeysBetween } from "fractional-indexing";
import type { SceneElement } from "@qqdraw/shared";
import { frameIdFor, frameIndexFor } from "./build.ts";

/**
 * A planning scaffold: the box a thought goes in.
 *
 * A diagram answers "what are the parts". A scaffold answers "where does my
 * thinking go" — a retro with three columns, a 2×2 to sort a backlog into, a
 * mind map with a middle to branch from. The model's job is the content; the
 * geometry, the headings and the empty state are decided here, which is what
 * lets a bare template draw in a few hundred milliseconds with no tokens spent.
 *
 * Templates are the vocabulary. Like `DIALECTS`, this list may only name things
 * that have a builder: a template with no geometry is a card that draws nothing,
 * and code cannot tell by looking at it.
 *
 * Four families rather than thirteen layouts, because people recognise the
 * family and not the instance: a retro and a kanban are the same columns with
 * different headings, and adding a third is a line in the catalog.
 */

export type ScaffoldTemplate =
  | "brainstorm"
  | "retro"
  | "kanban"
  | "roadmap"
  | "journey"
  | "review"
  | "themes"
  | "why"
  | "compare"
  | "sprint"
  | "matrix"
  | "mindmap"
  | "fishbone";

export type ScaffoldFamily = "columns" | "axes" | "radial" | "spine";

/** Where a section sits in a 2×2. Only the `axes` family reads it. */
export type Quadrant = "tl" | "tr" | "bl" | "br";

export type ScaffoldOption = {
  id: ScaffoldTemplate;
  /** The Choice's criteria, and the name the hint uses. */
  name: string;
  description: string;
  family: ScaffoldFamily;
  /**
   * The headings a blank template opens with.
   *
   * Required, because a template that cannot draw without a model is not a
   * template: "draw an empty retro" must work with no content at all.
   */
  sections: readonly string[];
  /** The two ends of each axis, low then high. Only `axes` reads it. */
  axes?: { x: [string, string]; y: [string, string] };
};

export const SCAFFOLDS: readonly ScaffoldOption[] = [
  {
    id: "brainstorm",
    name: "sticky-note wall",
    description:
      "A pile of ideas to generate before judging any of them: options for a name, features to consider, everything we could try. The picture is a wide space of separate short notes.",
    family: "columns",
    sections: ["Ideas", "Build on", "Park"],
  },
  {
    id: "retro",
    name: "retrospective",
    description:
      "A look back at work that has already happened: what went well, what did not, what to change next time. The picture is three columns of notes.",
    family: "columns",
    sections: ["Went well", "Didn't work", "Try next"],
  },
  {
    id: "kanban",
    name: "kanban board",
    description:
      "Work in flight, moving through stages: to do, doing, done; backlog, in progress, shipped. The picture is columns that stand for a status.",
    family: "columns",
    sections: ["Backlog", "Doing", "Done"],
  },
  {
    id: "roadmap",
    name: "roadmap",
    description:
      "Work ordered by when it happens: now, next, later; this quarter, next quarter; phase one to three. The picture is columns that stand for a period of time.",
    family: "columns",
    sections: ["Now", "Next", "Later"],
  },
  {
    id: "journey",
    name: "story map",
    description:
      "What a person does, in the order they do it: sign up, browse, buy, return; discover, decide, use, come back. The picture is stages read left to right.",
    family: "columns",
    sections: ["Discover", "Decide", "Use", "Return"],
  },
  {
    id: "review",
    name: "critique",
    description:
      "A structured pass over something that exists, finding what to keep and what to fix: a design review, a read-through, a critique of a plan. The picture separates what works from what does not.",
    family: "columns",
    sections: ["Keep", "Problems", "Fix"],
  },
  {
    id: "themes",
    name: "grouping by theme",
    description:
      "Loose material sorted into named groups: everything said in a workshop, the findings of a study, a wall of notes to cluster. The picture is one column per theme.",
    family: "columns",
    sections: ["Theme", "Evidence", "Next step"],
  },
  {
    id: "why",
    name: "five whys",
    description:
      "One problem chased down through its causes: why it happened, why that happened, until the root cause. The picture is a chain of questions ending in one conclusion.",
    family: "columns",
    sections: ["Problem", "Why", "Why", "Root cause"],
  },
  {
    id: "compare",
    name: "comparison",
    description:
      "Two or three options weighed against shared criteria: which database, which supplier, which design. The picture is a criterion per row and an option per column.",
    family: "columns",
    sections: ["Criterion", "Option A", "Option B"],
  },
  {
    id: "sprint",
    name: "design sprint",
    description:
      "A fixed run of workshop days: understand, sketch, decide, prototype, test. The picture is the days in order, each holding what happens in it.",
    family: "columns",
    sections: ["Understand", "Sketch", "Decide", "Prototype", "Test"],
  },
  {
    id: "matrix",
    name: "2×2 matrix",
    description:
      "Things sorted by two measures at once: impact against effort, urgency against importance, cost against value. The picture is four quadrants around a crossing pair of axes.",
    family: "axes",
    // No headings: a 2×2's four corners are named by its axes, so a blank matrix
    // that shipped with "Quick wins" hard-coded would contradict the first person
    // to ask for a different pair of measures.
    sections: [],
    axes: {
      x: ["low effort", "high effort"],
      y: ["low impact", "high impact"],
    },
  },
  {
    id: "mindmap",
    name: "mind map",
    description:
      "One idea opening into branches, each with its own points: a topic explored outward, a plan broken into areas, notes radiating from a centre. The picture is a centre with branches around it.",
    family: "radial",
    sections: ["Branch", "Branch", "Branch"],
  },
  {
    id: "fishbone",
    name: "fishbone",
    description:
      "One effect with the causes that produced it, sorted into categories: why a launch failed, what makes a process slow, the reasons for a defect. The picture is a spine, a head and bones.",
    family: "spine",
    sections: ["People", "Process", "Tooling", "Environment"],
  },
];

export function scaffoldOption(id: ScaffoldTemplate): ScaffoldOption {
  return SCAFFOLDS.find((entry) => entry.id === id)!;
}

export function isScaffoldTemplate(value: string): value is ScaffoldTemplate {
  return SCAFFOLDS.some((entry) => entry.id === value);
}

/** Caps, so a model answering a workshop into one section cannot fill a board. */
export const MAX_SCAFFOLD_SECTIONS = 8;
export const MAX_SCAFFOLD_ITEMS = 12;
export const MAX_SCAFFOLD_LABEL = 48;
export const MAX_SCAFFOLD_ITEM = 120;
export const MAX_SCAFFOLD_TITLE = 80;

export type ScaffoldSection = {
  label: string;
  items: string[];
  /** Where it sits, for the `axes` family. Absent everywhere else. */
  at: Quadrant | null;
};

export type ScaffoldPlan = {
  template: ScaffoldTemplate;
  /** Blank when the answer gave none; the frame then carries the template name. */
  title: string;
  sections: ScaffoldSection[];
  /** Overrides the catalog's axis ends when the person's words differ. */
  axes: { x: [string, string]; y: [string, string] } | null;
};

export type ScaffoldParse =
  | { ok: true; scaffold: ScaffoldPlan }
  | { ok: false; error: string };

const QUADRANTS: readonly Quadrant[] = ["tl", "tr", "bl", "br"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clip(value: string, limit: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, limit);
}

/**
 * Reads a scaffold off the wire.
 *
 * Strict about structure and lax about words: an unknown template is a repair
 * turn, because drawing a kanban for someone who asked for a mind map is the
 * failure this mode exists to prevent. A long item is clipped, because a model
 * that wrote a sentence into a sticky note has not misunderstood the request.
 *
 * An empty `sections` array is a legitimate answer, and it is the one that makes
 * a blank retro instant: code fills the headings from the catalog.
 */
export function parseScaffold(value: unknown): ScaffoldParse {
  if (!isRecord(value)) {
    return { ok: false, error: "scaffold must be an object" };
  }

  if (typeof value.template !== "string") {
    return { ok: false, error: "scaffold.template must be a string" };
  }
  if (!isScaffoldTemplate(value.template)) {
    return {
      ok: false,
      error: `scaffold.template "${value.template}" is not one of ${SCAFFOLDS.map((entry) => entry.id).join(", ")}`,
    };
  }

  if (value.title !== undefined && typeof value.title !== "string") {
    return { ok: false, error: "scaffold.title must be a string" };
  }

  const sections: ScaffoldSection[] = [];

  if (value.sections !== undefined) {
    if (!Array.isArray(value.sections)) {
      return { ok: false, error: "scaffold.sections must be an array" };
    }
    if (value.sections.length > MAX_SCAFFOLD_SECTIONS) {
      return {
        ok: false,
        error: `scaffold.sections has ${value.sections.length} entries, at most ${MAX_SCAFFOLD_SECTIONS}`,
      };
    }

    for (const [index, raw] of value.sections.entries()) {
      if (!isRecord(raw)) {
        return { ok: false, error: `scaffold.sections[${index}] must be an object` };
      }
      if (typeof raw.label !== "string" || raw.label.trim().length === 0) {
        return {
          ok: false,
          error: `scaffold.sections[${index}].label must be a non-empty string`,
        };
      }

      const items: string[] = [];
      if (raw.items !== undefined) {
        if (!Array.isArray(raw.items)) {
          return {
            ok: false,
            error: `scaffold.sections[${index}].items must be an array`,
          };
        }
        if (raw.items.length > MAX_SCAFFOLD_ITEMS) {
          return {
            ok: false,
            error: `scaffold.sections[${index}].items has ${raw.items.length} entries, at most ${MAX_SCAFFOLD_ITEMS}`,
          };
        }
        for (const [position, item] of raw.items.entries()) {
          if (typeof item !== "string") {
            return {
              ok: false,
              error: `scaffold.sections[${index}].items[${position}] must be a string`,
            };
          }
          if (item.trim().length > 0) items.push(clip(item, MAX_SCAFFOLD_ITEM));
        }
      }

      let at: Quadrant | null = null;
      if (raw.at !== undefined) {
        if (
          typeof raw.at !== "string" ||
          !QUADRANTS.includes(raw.at as Quadrant)
        ) {
          return {
            ok: false,
            error: `scaffold.sections[${index}].at must be one of ${QUADRANTS.join(", ")}`,
          };
        }
        at = raw.at as Quadrant;
      }

      sections.push({ label: clip(raw.label, MAX_SCAFFOLD_LABEL), items, at });
    }
  }

  let axes: ScaffoldPlan["axes"] = null;
  if (value.axes !== undefined) {
    if (!isRecord(value.axes)) {
      return { ok: false, error: "scaffold.axes must be an object" };
    }
    const parsed = (name: "x" | "y"): [string, string] | null => {
      const ends = value.axes && (value.axes as Record<string, unknown>)[name];
      if (ends === undefined) return null;
      if (
        !Array.isArray(ends) ||
        ends.length !== 2 ||
        typeof ends[0] !== "string" ||
        typeof ends[1] !== "string"
      ) {
        return null;
      }
      return [
        clip(ends[0], MAX_SCAFFOLD_LABEL),
        clip(ends[1], MAX_SCAFFOLD_LABEL),
      ];
    };

    const x = parsed("x");
    const y = parsed("y");
    if (!x) return { ok: false, error: "scaffold.axes.x must be two strings" };
    if (!y) return { ok: false, error: "scaffold.axes.y must be two strings" };
    axes = { x, y };
  }

  return {
    ok: true,
    scaffold: {
      template: value.template,
      title:
        typeof value.title === "string"
          ? clip(value.title, MAX_SCAFFOLD_TITLE)
          : "",
      sections,
      axes,
    },
  };
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };

/** One place the cursor stops, and what lands there. */
export type ScaffoldStop = {
  at: Point;
  elements: SceneElement[];
  /** Cards and panels only: a connector is furniture, not a thing to read. */
  drawables: number;
};

export type ResolvedScaffold = { bounds: Rect; stops: ScaffoldStop[] };

export type ScaffoldOptions = {
  requestId: string;
  /** The person who asked, stamped on every element. */
  by: string;
  /** Top-left of the scaffold in scene coordinates. */
  origin: Point;
  /** The worker id the frame and its contents share. */
  workerId?: string;
  now?: number;
};

/** Room between the frame's edge and everything inside it. */
const FRAME_PAD = 28;

const COLUMN_WIDTH = 300;
const COLUMN_GAP = 32;
/** The band at the top of a column that holds its heading. */
const COLUMN_HEADER = 44;
const COLUMN_INNER = 16;
const CARD_GAP = 12;
const CARD_MIN_HEIGHT = 64;

/** The two by two: a plot with a label gutter on the left and below. */
const AXIS_GUTTER = 104;
const AXIS_LABEL_HEIGHT = 26;
const MIN_QUADRANT_WIDTH = 240;
const MIN_QUADRANT_HEIGHT = 190;
const QUADRANT_GAP = 24;
const QUADRANT_PAD = 12;

/** The mind map's rings. The radius grows with the branches, and only then stops. */
const MAP_CENTRE_WIDTH = 220;
const MAP_CENTRE_HEIGHT = 64;
const MAP_BRANCH_WIDTH = 180;
const MAP_BRANCH_HEIGHT = 44;
const MAP_ITEM_HEIGHT = 30;
const MAP_ITEM_GAP = 6;
const MAP_MIN_RADIUS = 300;
/**
 * The ceiling on the ring, set from the caps rather than from taste.
 *
 * Eight branches of twelve points need about 900 to clear each other, so a lower
 * ceiling was not a tidier map — it was two branches drawn on top of one another.
 * The spacing rule below is what decides the radius; this only stops a degenerate
 * input from asking for a radius of a million.
 */
const MAP_MAX_RADIUS = 900;

/** The fishbone: a spine with alternating bones and a head at the end. */
const BONE_RISE = 118;
const BONE_RUN = 66;
const BONE_CARD_WIDTH = 180;
const BONE_CARD_GAP = 20;
const BONE_CARD_MIN = 56;
const HEADER_WIDTH = 220;
const HEADER_HEIGHT = 68;

const FONT_FAMILY = 2;
const CARD_FONT = 13;
const PANEL_FONT = 14;
const HEAD_FONT = 15;
const CAPTION_FONT = 12;
const LINE_HEIGHT = 1.25;

const PANEL_STROKE = "#868e96";
const CARD_STROKE = "#adb5bd";
const TEXT_COLOR = "#1e1e1e";
const CAPTION_COLOR = "#868e96";
const CONNECTOR_STROKE = "#868e96";

const CARD_FILL = "#ffffff";
/** One wash per column, so a board of three columns reads as three areas. */
const PANEL_FILLS = [
  "#e7f5ff",
  "#fff3bf",
  "#f3d9fa",
  "#d3f9d8",
  "#ffe8cc",
  "#e3fafc",
  "#ffdeeb",
  "#f1f3f5",
];

/** A card's words are inset from its edge on both sides. */
const CARD_INSET = 12;
const CARD_TEXT_INSET = CARD_INSET * 2;

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}

function customDataFor(requestId: string, workerId: string, by: string) {
  return { qqdraw: { agent: { requestId, workerId, by } } };
}

type ShapeInput = {
  id: string;
  type: "rectangle" | "ellipse";
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor: string;
  backgroundColor: string;
  rounded?: boolean;
  /** The text bound inside it, known before the text is built. */
  bound?: string;
  frameId: string | null;
  customData: Record<string, unknown>;
  now: number;
};

function shape(input: ShapeInput): SceneElement {
  return {
    id: input.id,
    type: input.type,
    x: input.x,
    y: input.y,
    width: input.width,
    height: input.height,
    angle: 0,
    strokeColor: input.strokeColor,
    backgroundColor: input.backgroundColor,
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    roundness: input.rounded ? { type: 3 } : null,
    seed: hash(input.id),
    version: 1,
    versionNonce: hash(`${input.id}:nonce`),
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: input.frameId,
    boundElements: input.bound
      ? [{ type: "text" as const, id: input.bound }]
      : null,
    updated: input.now,
    link: null,
    locked: false,
    customData: input.customData,
  };
}

type LabelInput = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fontSize: number;
  align?: "left" | "center";
  /** The shape the words sit in, or null for a caption that stands alone. */
  containerId: string | null;
  strokeColor?: string;
  frameId: string | null;
  customData: Record<string, unknown>;
  now: number;
};

function label(input: LabelInput): SceneElement {
  return {
    id: input.id,
    type: "text",
    x: input.x,
    y: input.y,
    width: input.width,
    height: input.height,
    angle: 0,
    strokeColor: input.strokeColor ?? TEXT_COLOR,
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 1,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    roundness: null,
    seed: hash(input.id),
    version: 1,
    versionNonce: hash(`${input.id}:nonce`),
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: input.frameId,
    boundElements: null,
    updated: input.now,
    link: null,
    locked: false,
    customData: input.customData,
    fontSize: input.fontSize,
    fontFamily: FONT_FAMILY,
    text: input.text,
    originalText: input.text,
    textAlign: input.align ?? "center",
    verticalAlign: input.containerId ? "middle" : "top",
    containerId: input.containerId,
    autoResize: input.containerId === null,
    lineHeight: LINE_HEIGHT,
  };
}

type Segment = {
  id: string;
  from: Point;
  to: Point;
  strokeColor: string;
  arrowhead?: "arrow";
  frameId: string | null;
  customData: Record<string, unknown>;
  now: number;
};

/**
 * A straight connector.
 *
 * Built from `from` and one relative point rather than from a bounding box,
 * because that is how a line's coordinates work in the scene: its origin is the
 * first point and everything else is an offset. Rebasing it on the bounding box
 * puts half the line at a negative offset, which the renderer draws but the
 * editor normalises away on the next commit.
 */
function segment(input: Segment): SceneElement {
  const minX = Math.min(input.from.x, input.to.x);
  const minY = Math.min(input.from.y, input.to.y);

  return {
    id: input.id,
    type: "line",
    x: minX,
    y: minY,
    width: Math.abs(input.to.x - input.from.x),
    height: Math.abs(input.to.y - input.from.y),
    angle: 0,
    strokeColor: input.strokeColor,
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 1.5,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    roundness: null,
    seed: hash(input.id),
    version: 1,
    versionNonce: hash(`${input.id}:nonce`),
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: input.frameId,
    boundElements: null,
    updated: input.now,
    link: null,
    locked: false,
    customData: input.customData,
    // Points are offsets from the box's top-left, not from the first point: a
    // line that runs up and to the left still sits inside its own bounds, which
    // is what the editor expects when it re-commits the element.
    points: [
      { x: input.from.x - minX, y: input.from.y - minY },
      { x: input.to.x - minX, y: input.to.y - minY },
    ],
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    startArrowhead: null,
    endArrowhead: input.arrowhead ?? null,
  } as SceneElement;
}

/** How many lines a label needs at a given width, hard breaks included. */
function lineCount(text: string, width: number, fontSize: number): number {
  const perLine = Math.max(1, Math.floor(width / (fontSize * 0.56)));
  return text
    .split("\n")
    .reduce(
      (total, line) => total + Math.max(1, Math.ceil(line.length / perLine)),
      0,
    );
}

function textHeight(text: string, width: number, fontSize: number): number {
  return lineCount(text, width, fontSize) * fontSize * LINE_HEIGHT;
}

/** A card tall enough for its words, and never shorter than the family's minimum. */
function cardHeight(text: string, width: number, minimum: number): number {
  // Measured at the width the words actually get, not the width of the card:
  // twelve points of inset on each side is a whole word on a narrow column.
  return Math.max(
    minimum,
    textHeight(text, width - CARD_TEXT_INSET, CARD_FONT) + 28,
  );
}

function centreOf(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** The extent of a set of elements, which is the frame the scaffold needs. */
function boundsOf(elements: readonly SceneElement[]): Rect {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const item of elements) {
    const x = Number(item.x);
    const y = Number(item.y);
    const width = Number(item.width);
    const height = Number(item.height);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + (Number.isFinite(width) ? Math.abs(width) : 0));
    maxY = Math.max(maxY, y + (Number.isFinite(height) ? Math.abs(height) : 0));
  }

  // A scaffold always emits at least one rectangle, so these are finite.
  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }

  return {
    x: minX - FRAME_PAD,
    y: minY - FRAME_PAD,
    width: maxX - minX + FRAME_PAD * 2,
    height: maxY - minY + FRAME_PAD * 2,
  };
}

/**
 * The headings a scaffold will actually draw.
 *
 * The answer's sections win when it gave any; otherwise the catalog's defaults
 * fill in, which is what makes `{"template":"retro"}` a complete answer. A
 * `columns` template asked for more sections than it has headings simply grows a
 * column, because dropping one would silently lose a model's content.
 */
function sectionsFor(
  plan: ScaffoldPlan,
  option: ScaffoldOption,
): ScaffoldSection[] {
  // Only when the answer gave none. Appending the catalog to a partly filled
  // answer would add three empty columns to a retro that already has its three.
  if (plan.sections.length > 0) {
    return plan.sections.map((section) => ({
      label: section.label,
      items: section.items,
      at: section.at,
    }));
  }

  return option.sections
    .slice(0, MAX_SCAFFOLD_SECTIONS)
    .map((heading) => ({ label: heading, items: [], at: null }));
}

/**
 * Turns a scaffold plan into elements and the stops a cursor draws them with.
 *
 * Deterministic and content-independent in its geometry: the same plan always
 * produces the same picture, which is what makes a turn replayable and revertible
 * by request id alone. Nothing here reads the prompt, so a blank template costs
 * no model tokens at all.
 */
export function resolveScaffold(
  plan: ScaffoldPlan,
  options: ScaffoldOptions,
): ResolvedScaffold {
  const workerId = options.workerId ?? "scaffold";
  const now = options.now ?? Date.now();
  const customData = customDataFor(options.requestId, workerId, options.by);

  const frameId = frameIdFor(options.requestId, workerId);
  const prefix = `${options.requestId}-${workerId}`;

  const option = scaffoldOption(plan.template);
  const sections = sectionsFor(plan, option);

  const built = buildFamily(option.family, {
    sections,
    plan,
    option,
    origin: options.origin,
    prefix,
    frameId,
    customData,
    now,
  });

  const elements = built.stops.flatMap((stop) => stop.elements);
  if (elements.length === 0) {
    return { bounds: { ...options.origin, width: 1, height: 1 }, stops: [] };
  }

  // The contents are numbered after the frame, in the order they were built, so
  // a heading always sorts before the cards under it. Left null, the browser
  // would assign keys from array order it happens to have and a label could land
  // before the box it labels.
  const keys = generateNKeysBetween(
    frameIndexFor(options.requestId, workerId),
    null,
    elements.length,
  );
  for (const [position, item] of elements.entries()) {
    item.index = keys[position]!;
  }

  return { bounds: boundsOf(elements), stops: built.stops };
}

type FamilyInput = {
  sections: ScaffoldSection[];
  plan: ScaffoldPlan;
  option: ScaffoldOption;
  origin: Point;
  prefix: string;
  frameId: string;
  customData: Record<string, unknown>;
  now: number;
};

function buildFamily(
  family: ScaffoldFamily,
  input: FamilyInput,
): { stops: ScaffoldStop[] } {
  if (family === "axes") return axesFamily(input);
  if (family === "radial") return radial(input);
  if (family === "spine") return spine(input);
  return columns(input);
}

/** A card with its words bound inside it: the unit every family stacks. */
function card(
  input: FamilyInput,
  key: string,
  rect: Rect,
  text: string,
): { shape: SceneElement; label: SceneElement } {
  const shapeId = `${input.prefix}-c-${key}`;
  const labelId = `${input.prefix}-c-${key}-t`;
  const inner = Math.max(1, rect.width - CARD_TEXT_INSET);
  const height = textHeight(text, inner, CARD_FONT);

  return {
    shape: shape({
      id: shapeId,
      type: "rectangle",
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      strokeColor: CARD_STROKE,
      backgroundColor: CARD_FILL,
      rounded: true,
      bound: labelId,
      frameId: input.frameId,
      customData: input.customData,
      now: input.now,
    }),
    label: label({
      id: labelId,
      x: rect.x + CARD_INSET,
      y: rect.y + (rect.height - height) / 2,
      width: inner,
      height,
      text,
      fontSize: CARD_FONT,
      align: "left",
      containerId: shapeId,
      frameId: input.frameId,
      customData: input.customData,
      now: input.now,
    }),
  };
}

/**
 * Columns: a retro, a kanban, a roadmap, a wall of notes.
 *
 * Every column is the same height, which is the one thing that makes a board of
 * cards read as a board rather than as a ragged set of lists. Cards are built one
 * per stop, because a column landing in one batch is a paste and the whole point
 * of watching is that the notes arrive one at a time.
 */
function columns(input: FamilyInput): { stops: ScaffoldStop[] } {
  const sections = input.sections;

  const width = COLUMN_WIDTH;
  const inner = width - COLUMN_INNER * 2;

  // Heights first, so the tallest column sets the shared height.
  const heights = sections.map((section) =>
    section.items.reduce(
      (total, item, index) =>
        total +
        cardHeight(item, inner, CARD_MIN_HEIGHT) +
        (index > 0 ? CARD_GAP : 0),
      0,
    ),
  );
  const tallest = Math.max(0, ...heights);

  const panelHeight = COLUMN_HEADER + COLUMN_INNER + tallest + COLUMN_INNER;

  const stops: ScaffoldStop[] = [];

  for (const [index, section] of sections.entries()) {
    const x = input.origin.x + index * (width + COLUMN_GAP);
    const y = input.origin.y;

    const panelId = `${input.prefix}-p-${index}`;
    const headingId = `${input.prefix}-p-${index}-t`;
    const fill = PANEL_FILLS[index % PANEL_FILLS.length]!;

    const panel = shape({
      id: panelId,
      type: "rectangle",
      x,
      y,
      width,
      height: panelHeight,
      strokeColor: PANEL_STROKE,
      backgroundColor: fill,
      rounded: true,
      bound: headingId,
      frameId: input.frameId,
      customData: input.customData,
      now: input.now,
    });

    const heading = label({
      id: headingId,
      x: x + COLUMN_INNER,
      y: y + COLUMN_INNER,
      width: inner,
      height: COLUMN_HEADER - COLUMN_INNER * 2 + 8,
      text: section.label,
      fontSize: PANEL_FONT,
      align: "left",
      containerId: panelId,
      strokeColor: "#343a40",
      frameId: input.frameId,
      customData: input.customData,
      now: input.now,
    });

    stops.push({
      at: centreOf({ x, y, width, height: panelHeight }),
      elements: [panel, heading],
      drawables: 1,
    });

    let cursor = y + COLUMN_HEADER + COLUMN_INNER;

    for (const [position, item] of section.items.entries()) {
      const height = cardHeight(item, inner, CARD_MIN_HEIGHT);
      const rect = {
        x: x + COLUMN_INNER,
        y: cursor,
        width: inner,
        height,
      };
      const built = card(input, `${index}-${position}`, rect, item);

      stops.push({
        at: centreOf(rect),
        elements: [built.shape, built.label],
        drawables: 1,
      });

      cursor += height + CARD_GAP;
    }
  }

  return { stops };
}

/**
 * The 2×2.
 *
 * The model never gives a coordinate: it says which quadrant a thing belongs in,
 * and the bands become a place. Quadrants are sized from their contents so a
 * corner with six notes is not a corner with three notes and an overflow, and a
 * blank matrix still draws the axes and the corner names — which is the whole
 * artefact when someone asks for "a 2x2 to sort these into".
 */
function axesFamily(input: FamilyInput): { stops: ScaffoldStop[] } {
  const ends = input.plan.axes ??
    input.option.axes ?? {
      x: ["low", "high"] as [string, string],
      y: ["low", "high"] as [string, string],
    };

  // Quadrants in reading order; an answer that named one keeps it, and the rest
  // fall in order so a four-section answer needs no `at` at all. Only the
  // answer's own sections are read: a corner is named by the axes otherwise,
  // which is what stops the catalog's words contradicting the person's.
  const byQuadrant = new Map<Quadrant, ScaffoldSection>();

  for (const section of input.plan.sections) {
    const at = section.at ?? QUADRANTS.find((entry) => !byQuadrant.has(entry));
    if (!at || byQuadrant.has(at)) continue;
    byQuadrant.set(at, section);
  }

  const itemsIn = (at: Quadrant): string[] => byQuadrant.get(at)?.items ?? [];

  const cardWidth = MIN_QUADRANT_WIDTH - QUADRANT_PAD * 2;

  const extent = (items: readonly string[]): number =>
    items.reduce(
      (total, item, index) =>
        total +
        cardHeight(item, cardWidth, 44) +
        (index > 0 ? 8 : 0),
      0,
    ) +
    // The caption band, or a full quadrant spills past its plot and lands on the
    // axis labels below it.
    CAPTION_FONT * LINE_HEIGHT +
    8 +
    QUADRANT_PAD * 2;

  const heightOf = (quadrants: readonly Quadrant[]): number =>
    Math.max(MIN_QUADRANT_HEIGHT, ...quadrants.map((at) => extent(itemsIn(at))));

  // One height for both rows, so the crossing stays in the middle: four unequal
  // bands read as a stack of sections rather than as one shared space.
  const rowHeight = Math.max(
    heightOf(["tl", "tr"]),
    heightOf(["bl", "br"]),
  );

  const plotWidth = 2 * MIN_QUADRANT_WIDTH + QUADRANT_GAP;
  const plotHeight = 2 * rowHeight + QUADRANT_GAP;

  const plotX = input.origin.x + AXIS_GUTTER;
  const plotY = input.origin.y;

  const stops: ScaffoldStop[] = [];

  // The axes first, so they read as the frame's ink and everything else as notes.
  const axisY = plotY + plotHeight / 2;
  const axisX = plotX + plotWidth / 2;

  stops.push({
    at: { x: plotX, y: plotY + plotHeight / 2 },
    elements: [
      segment({
        id: `${input.prefix}-ax-x`,
        from: { x: plotX, y: axisY },
        to: { x: plotX + plotWidth, y: axisY },
        strokeColor: CAPTION_COLOR,
        arrowhead: "arrow",
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
      segment({
        id: `${input.prefix}-ax-y`,
        from: { x: axisX, y: plotY + plotHeight },
        to: { x: axisX, y: plotY },
        strokeColor: CAPTION_COLOR,
        arrowhead: "arrow",
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
      ...axisEnds(input, ends, { plotX, plotY, plotWidth, plotHeight }),
    ],
    drawables: 0,
  });

  const rects: Record<Quadrant, Rect> = {
    tl: { x: plotX, y: plotY, width: MIN_QUADRANT_WIDTH, height: rowHeight },
    tr: {
      x: plotX + MIN_QUADRANT_WIDTH + QUADRANT_GAP,
      y: plotY,
      width: MIN_QUADRANT_WIDTH,
      height: rowHeight,
    },
    bl: {
      x: plotX,
      y: plotY + rowHeight + QUADRANT_GAP,
      width: MIN_QUADRANT_WIDTH,
      height: rowHeight,
    },
    br: {
      x: plotX + MIN_QUADRANT_WIDTH + QUADRANT_GAP,
      y: plotY + rowHeight + QUADRANT_GAP,
      width: MIN_QUADRANT_WIDTH,
      height: rowHeight,
    },
  };

  for (const at of QUADRANTS) {
    const rect = rects[at];
    const section = byQuadrant.get(at);
    const caption =
      section?.label ??
      `${ends.y[at.startsWith("t") ? 1 : 0]}, ${ends.x[at.endsWith("r") ? 1 : 0]}`;

    const captionId = `${input.prefix}-q-${at}`;
    const captionElement = label({
      id: captionId,
      x: rect.x + QUADRANT_PAD,
      y: rect.y + QUADRANT_PAD - 4,
      width: rect.width - QUADRANT_PAD * 2,
      height: CAPTION_FONT * LINE_HEIGHT,
      text: caption,
      fontSize: CAPTION_FONT,
      align: "left",
      containerId: null,
      strokeColor: CAPTION_COLOR,
      frameId: input.frameId,
      customData: input.customData,
      now: input.now,
    });

    stops.push({
      at: { x: rect.x + rect.width / 2, y: rect.y + QUADRANT_PAD },
      elements: [captionElement],
      drawables: 0,
    });

    let cursor = rect.y + QUADRANT_PAD + CAPTION_FONT * LINE_HEIGHT + 8;

    for (const [position, item] of (section?.items ?? []).entries()) {
      const height = cardHeight(item, cardWidth, 44);
      const cardRect = {
        x: rect.x + QUADRANT_PAD,
        y: cursor,
        width: cardWidth,
        height,
      };
      const built = card(input, `${at}-${position}`, cardRect, item);

      stops.push({
        at: centreOf(cardRect),
        elements: [built.shape, built.label],
        drawables: 1,
      });

      cursor += height + 8;
    }
  }

  return { stops };
}

/** The four words at the ends of the axes, in a gutter rather than rotated. */
function axisEnds(
  input: FamilyInput,
  ends: { x: [string, string]; y: [string, string] },
  plot: { plotX: number; plotY: number; plotWidth: number; plotHeight: number },
): SceneElement[] {
  const { plotX, plotY, plotWidth, plotHeight } = plot;
  const gutter = AXIS_GUTTER - 16;

  const end = (
    key: string,
    x: number,
    y: number,
    width: number,
    text: string,
  ): SceneElement =>
    label({
      id: `${input.prefix}-axis-${key}`,
      x,
      y,
      width,
      height: CAPTION_FONT * LINE_HEIGHT,
      text,
      fontSize: CAPTION_FONT,
      align: "left",
      containerId: null,
      strokeColor: CAPTION_COLOR,
      frameId: input.frameId,
      customData: input.customData,
      now: input.now,
    });

  return [
    // High on the y axis is the top, so it sits above the plot's left edge; low
    // sits at the bottom. Both live in the gutter, so neither touches a note.
    end("y-high", input.origin.x, plotY, gutter, ends.y[1]),
    end(
      "y-low",
      input.origin.x,
      plotY + plotHeight - CAPTION_FONT * LINE_HEIGHT,
      gutter,
      ends.y[0],
    ),
    end("x-low", plotX, plotY + plotHeight + 8, gutter, ends.x[0]),
    end(
      "x-high",
      plotX + plotWidth - 140,
      plotY + plotHeight + 8,
      140,
      ends.x[1],
    ),
  ];
}

/**
 * A mind map: a centre, branches on a ring, and points under each branch.
 *
 * The radius is chosen from the fullest branch rather than fixed, because a
 * branch with four points is three cards taller than one with none and would
 * otherwise run into its neighbour. The ring is the only arrangement that keeps
 * a map's branches equidistant from the middle, which is what makes it read as a
 * map rather than as a tree that fell over.
 */
function radial(input: FamilyInput): { stops: ScaffoldStop[] } {
  const sections = input.sections;
  const count = Math.max(1, sections.length);

  const itemHeight = (text: string): number =>
    cardHeight(text, MAP_BRANCH_WIDTH, MAP_ITEM_HEIGHT);

  const blockHeight = (section: ScaffoldSection): number =>
    MAP_BRANCH_HEIGHT +
    (section.items.length > 0
      ? section.items.reduce(
          (total, item) => total + itemHeight(item) + MAP_ITEM_GAP,
          0,
        ) - MAP_ITEM_GAP
      : 0);

  const tallest = Math.max(MAP_BRANCH_HEIGHT, ...sections.map(blockHeight));

  // Adjacent branches on a circle are separated by `2R sin(pi/n)` across the
  // ring. Solving for the radius that clears the tallest block is what stops two
  // branches colliding, and is why this is not a fixed number.
  const separation = 2 * Math.sin(Math.PI / count);
  const radius = Math.min(
    MAP_MAX_RADIUS,
    Math.max(
      MAP_MIN_RADIUS,
      Math.ceil(tallest / Math.max(0.2, separation)),
    ),
  );

  const centre: Point = { x: input.origin.x + radius, y: input.origin.y + radius };

  const stops: ScaffoldStop[] = [];

  const centreId = `${input.prefix}-map-centre`;
  const centreTextId = `${centreId}-t`;
  const centreRect: Rect = {
    x: centre.x - MAP_CENTRE_WIDTH / 2,
    y: centre.y - MAP_CENTRE_HEIGHT / 2,
    width: MAP_CENTRE_WIDTH,
    height: MAP_CENTRE_HEIGHT,
  };
  const centreText = input.plan.title || input.option.name;

  stops.push({
    at: centre,
    elements: [
      shape({
        id: centreId,
        type: "ellipse",
        x: centreRect.x,
        y: centreRect.y,
        width: centreRect.width,
        height: centreRect.height,
        strokeColor: PANEL_STROKE,
        backgroundColor: "#e7f5ff",
        bound: centreTextId,
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
      label({
        id: centreTextId,
        x: centreRect.x + 14,
        y: centreRect.y + 12,
        width: centreRect.width - 28,
        height: textHeight(centreText, centreRect.width - 28, HEAD_FONT),
        text: centreText,
        fontSize: HEAD_FONT,
        containerId: centreId,
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
    ],
    drawables: 1,
  });

  for (const [index, section] of sections.entries()) {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;

    const block = blockHeight(section);
    // The block is centred on the ray, so a branch's points grow symmetrically
    // outwards rather than hanging off one side of it.
    const branchCentre: Point = {
      x: centre.x + Math.cos(angle) * radius,
      y: centre.y + Math.sin(angle) * radius - block / 2 + MAP_BRANCH_HEIGHT / 2,
    };

    const branchRect: Rect = {
      x: branchCentre.x - MAP_BRANCH_WIDTH / 2,
      y: branchCentre.y - MAP_BRANCH_HEIGHT / 2,
      width: MAP_BRANCH_WIDTH,
      height: MAP_BRANCH_HEIGHT,
    };

    const branchId = `${input.prefix}-map-${index}`;
    const branchTextId = `${branchId}-t`;

    // The connector stops at each box's border rather than at its centre, so it
    // does not show through the card it joins.
    const from = edgePoint(centre, branchCentre, {
      width: MAP_CENTRE_WIDTH,
      height: MAP_CENTRE_HEIGHT,
    });
    const to = edgePoint(branchCentre, centre, {
      width: MAP_BRANCH_WIDTH,
      height: MAP_BRANCH_HEIGHT,
    });

    const elements: SceneElement[] = [
      segment({
        id: `${input.prefix}-map-${index}-l`,
        from,
        to,
        strokeColor: CONNECTOR_STROKE,
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
      shape({
        id: branchId,
        type: "rectangle",
        x: branchRect.x,
        y: branchRect.y,
        width: branchRect.width,
        height: branchRect.height,
        strokeColor: PANEL_STROKE,
        backgroundColor: PANEL_FILLS[index % PANEL_FILLS.length]!,
        rounded: true,
        bound: branchTextId,
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
      label({
        id: branchTextId,
        x: branchRect.x + 12,
        y: branchRect.y + 8,
        width: branchRect.width - 24,
        height: MAP_BRANCH_HEIGHT - 16,
        text: section.label,
        fontSize: CARD_FONT,
        containerId: branchId,
        strokeColor: "#343a40",
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
    ];

    let cursor = branchRect.y + MAP_BRANCH_HEIGHT + MAP_ITEM_GAP;

    for (const [position, item] of section.items.entries()) {
      const height = itemHeight(item);
      const rect = {
        x: branchCentre.x - MAP_BRANCH_WIDTH / 2,
        y: cursor,
        width: MAP_BRANCH_WIDTH,
        height,
      };
      const built = card(input, `${index}-i-${position}`, rect, item);
      elements.push(built.shape, built.label);
      cursor += height + MAP_ITEM_GAP;
    }

    stops.push({ at: branchCentre, elements, drawables: 1 + section.items.length });
  }

  return { stops };
}

/**
 * Where a line from `at` towards `towards` leaves a box around `at`.
 *
 * Half-extent divided by the direction, which is the standard way to clip a
 * segment to a rectangle; the guard keeps a vertical or horizontal run from
 * dividing by zero.
 */
function edgePoint(
  at: Point,
  towards: Point,
  size: { width: number; height: number },
): Point {
  const dx = towards.x - at.x;
  const dy = towards.y - at.y;
  if (dx === 0 && dy === 0) return { ...at };

  const scale = Math.min(
    Math.abs(dx) > 0
      ? size.width / 2 / Math.abs(dx)
      : Number.POSITIVE_INFINITY,
    Math.abs(dy) > 0
      ? size.height / 2 / Math.abs(dy)
      : Number.POSITIVE_INFINITY,
  );

  return { x: at.x + dx * scale, y: at.y + dy * scale };
}

/**
 * A fishbone: one effect, a spine, and causes hung off alternating bones.
 *
 * The head is the request itself, so the frame's own title doubles as the effect
 * and an answer never has to say the same thing twice. Causes are grouped into
 * one card per bone rather than scattered along it: a bone long enough to hold
 * four legible causes is a bone nobody can follow, and a card at its end is both
 * readable and the thing a person would actually write.
 */
function spine(input: FamilyInput): { stops: ScaffoldStop[] } {
  const bones = input.sections;

  const half = Math.max(1, Math.ceil(bones.length / 2));
  const spineWidth = Math.max(600, half * (BONE_CARD_WIDTH + BONE_CARD_GAP) * 2);

  const headRect: Rect = {
    x: input.origin.x + spineWidth,
    y: input.origin.y,
    width: HEADER_WIDTH,
    height: HEADER_HEIGHT,
  };

  const stops: ScaffoldStop[] = [];

  const headId = `${input.prefix}-head`;
  const headTextId = `${headId}-t`;
  const headText = input.plan.title || input.option.name;

  stops.push({
    at: centreOf(headRect),
    elements: [
      shape({
        id: headId,
        type: "rectangle",
        x: headRect.x,
        y: headRect.y,
        width: headRect.width,
        height: headRect.height,
        strokeColor: TEXT_COLOR,
        backgroundColor: "#ffdeeb",
        rounded: true,
        bound: headTextId,
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
      label({
        id: headTextId,
        x: headRect.x + 14,
        y: headRect.y + 14,
        width: headRect.width - 28,
        height: textHeight(headText, headRect.width - 28, HEAD_FONT),
        text: headText,
        fontSize: HEAD_FONT,
        containerId: headId,
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
    ],
    drawables: 1,
  });

  const spineY = input.origin.y + HEADER_HEIGHT / 2;

  stops.push({
    at: { x: input.origin.x, y: spineY },
    elements: [
      segment({
        id: `${input.prefix}-spine`,
        from: { x: input.origin.x, y: spineY },
        to: { x: headRect.x, y: spineY },
        strokeColor: TEXT_COLOR,
        arrowhead: "arrow",
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
    ],
    drawables: 0,
  });

  for (const [index, bone] of bones.entries()) {
    const above = index % 2 === 0;
    const attachX =
      input.origin.x + (spineWidth * (index + 1)) / (bones.length + 1);

    const tip: Point = {
      x: attachX + BONE_RUN,
      y: above ? spineY - BONE_RISE : spineY + BONE_RISE,
    };

    const material = [bone.label, ...bone.items].join("\n");
    const height = Math.max(
      BONE_CARD_MIN,
      textHeight(material, BONE_CARD_WIDTH - 24, CARD_FONT) + 24,
    );

    const rect: Rect = {
      x: tip.x - BONE_CARD_WIDTH / 2,
      y: above ? tip.y - height : tip.y,
      width: BONE_CARD_WIDTH,
      height,
    };

    const boneId = `${input.prefix}-bone-${index}`;
    const boneTextId = `${boneId}-t`;

    const elements: SceneElement[] = [
      segment({
        id: `${boneId}-l`,
        from: { x: attachX, y: spineY },
        to: tip,
        strokeColor: CONNECTOR_STROKE,
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
      shape({
        id: boneId,
        type: "rectangle",
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        strokeColor: CARD_STROKE,
        backgroundColor: CARD_FILL,
        rounded: true,
        bound: boneTextId,
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
      label({
        id: boneTextId,
        x: rect.x + 12,
        y: rect.y + (rect.height - textHeight(material, rect.width - 24, CARD_FONT)) / 2,
        width: rect.width - 24,
        height: textHeight(material, rect.width - 24, CARD_FONT),
        text: material,
        fontSize: CARD_FONT,
        align: "left",
        containerId: boneId,
        frameId: input.frameId,
        customData: input.customData,
        now: input.now,
      }),
    ];

    stops.push({ at: centreOf(rect), elements, drawables: 1 });
  }

  return { stops };
}

/**
 * What the frame is called.
 *
 * The frame's own tab is the only title a scaffold draws: a second heading inside
 * it would repeat the words and eat the space the first column needs.
 */
export function scaffoldTitle(plan: ScaffoldPlan): string {
  return plan.title || scaffoldOption(plan.template).name;
}

/** The worker id a scaffold's frame and contents share. */
export const SCAFFOLD_WORKER = "scaffold";
