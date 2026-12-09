import { generateNKeysBetween } from "fractional-indexing";
import {
  GRAPH_VIEW,
  ExpressionError,
  MAX_EQUATION_VARIABLES,
  MAX_EXPRESSION_LENGTH,
  STICKY_FILL,
  STICKY_FONT,
  STICKY_INSET,
  STICKY_STROKE,
  compileExpression,
  defaultGraphValues,
  graphCustomData,
  isVariableName,
  noteElements,
  rebaseLinearPoints,
  renderGraph,
  type GraphSpec,
  type SceneElement,
  type SceneFile,
} from "@qqdraw/shared";
import {
  elementsExtent,
  frameIdFor,
  frameIndexFor,
  imageElement,
  svgFile,
} from "./build.ts";
import type { Point } from "./run.ts";

/**
 * A drawing, as a person would make it.
 *
 * The diagram planner answers with nodes and edges, and code lays them out — a
 * good trade for a system diagram, and the wrong one for "draw a big circle in
 * the centre". A person asked for a circle does not draw a flow of boxes; they
 * pick the ellipse tool.
 *
 * So a sketch is a short sequence of primitives instead. The model still never
 * sees a coordinate: it says *what* to draw and *where in the view*, in words
 * ("centre", "large"), and this file turns that into geometry. That keeps the
 * one guarantee worth keeping — a model cannot scatter overlapping boxes from
 * hallucinated positions — without dictating that every drawing is a graph.
 */

/**
 * The primitives a sketch is made of.
 *
 * `note` is not a fourth primitive: it is the note the board's own button makes,
 * so an agent asked to "add a sticky saying X" draws the same object a person
 * would, and it can be typed into afterwards. That is why it is built by the
 * shared recipe rather than by this file's shape builder — see the note branch in
 * `buildSketch`.
 */
export const SKETCH_SHAPES = ["rectangle", "ellipse", "diamond", "note"] as const;
export type SketchShape = (typeof SKETCH_SHAPES)[number];

/** Relative size, in fractions of what the asker can see. */
export const SKETCH_SIZES = ["small", "medium", "large", "full"] as const;
export type SketchSize = (typeof SKETCH_SIZES)[number];

export const SKETCH_ANCHORS = [
  "center",
  "top",
  "bottom",
  "left",
  "right",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
] as const;
export type SketchAnchor = (typeof SKETCH_ANCHORS)[number];

export const MAX_SKETCH_ACTIONS = 60;
const MAX_SKETCH_TEXT = 200;
const MAX_SKETCH_LABEL = 64;
const MAX_SKETCH_ID = 32;
/** A sketch's title goes on the frame, so it is a heading, not a sentence. */
const MAX_SKETCH_TITLE = 80;
/** A freehand stroke is a gesture, not a path trace; this bounds the model's answer. */
export const MAX_SKETCH_POINTS = 64;
/**
 * A closed stroke with at most this many points is a shape, not a hand movement.
 * A loop drawn round something wanders through many points; a polygon is one
 * point per corner, each a deliberate turn.
 */
const MAX_POLYGON_POINTS = 12;
/** Three corners and the first repeated is four points; fewer is not a shape. */
const MIN_POLYGON_POINTS = 4;
/** A grid is one action but many elements, so cells get their own ceiling. */
export const MAX_GRID_CELLS = 260;
export const MAX_GRID_COLUMNS = 40;
export const MAX_GRID_ROWS = 40;

export type SketchPlacement = {
  anchor?: SketchAnchor;
  /** Fractions of the viewport, 0..1, for the centre of the shape. */
  x?: number;
  y?: number;
};

export type SketchStyle = {
  fill?: string;
  stroke?: string;
  dashed?: boolean;
  rounded?: boolean;
  opacity?: number;
};

/**
 * One cell of a grid.
 *
 * Addressed by column and row rather than by position, which is the whole point:
 * a table is a list of entries in cells, and a model asked for a periodic table
 * has no business computing 118 pairs of coordinates — or, as it did before this
 * existed, giving up and drawing four boxes labelled "s block" and "p block".
 */
export type GridCell = {
  /** 1-based column, left to right. */
  c: number;
  /** 1-based row, top to bottom. */
  r: number;
  /** The words inside the cell. Omitted draws an empty cell. */
  label?: string;
};

export type SketchAction =
  | {
      op: "shape";
      id: string;
      shape: SketchShape;
      at?: SketchPlacement;
      size?: SketchSize;
      /** Explicit size as a fraction of the viewport, when a word is not enough. */
      w?: number;
      h?: number;
      /** Words inside the shape. Omitted means the shape is the drawing. */
      label?: string;
      style?: SketchStyle;
      /** Degrees, clockwise. */
      angle?: number;
    }
  | {
      op: "text";
      id: string;
      text: string;
      at?: SketchPlacement;
      size?: SketchSize;
      style?: SketchStyle;
      angle?: number;
      /** Only means something with `w`: a fixed-width block of prose. */
      align?: "left" | "center" | "right";
      /** A fixed width, as a fraction of the viewport, so prose wraps. */
      w?: number;
    }
  | {
      op: "grid";
      id: string;
      /** The grid's extent, which is what makes its cells a size. */
      columns: number;
      rows: number;
      cells: GridCell[];
      at?: SketchPlacement;
      size?: SketchSize;
      /** Explicit span as a fraction of the viewport, when a word is not enough. */
      w?: number;
      h?: number;
      style?: SketchStyle;
    }
  | {
      op: "connect";
      id: string;
      from: string;
      to: string;
      label?: string;
      dashed?: boolean;
      arrowhead?: boolean;
    }
  | {
      op: "line";
      id: string;
      at?: SketchPlacement;
      /** A straight rule: its length as a fraction of the viewport's width. */
      length?: number;
      /** Degrees clockwise from level. 0 is flat, 90 points down. */
      angle?: number;
      /** Or a polyline, as offsets from `at` in viewport fractions (-1..1). */
      points?: { x: number; y: number }[];
      dashed?: boolean;
      style?: SketchStyle;
    }
  | {
      op: "freedraw";
      id: string;
      at?: SketchPlacement;
      /** The stroke, as offsets from `at` in viewport fractions (-1..1). */
      points: { x: number; y: number }[];
      size?: SketchSize;
      style?: SketchStyle;
    }
  | {
      op: "plot";
      id: string;
      at?: SketchPlacement;
      /** The right-hand side, in the shared expression language. */
      expression: string;
      /** The names the person moves, in the order they would turn them. */
      variables: string[];
      /** The caption over the curve; the expression when none was given. */
      title?: string;
      size?: SketchSize;
    };

export type Sketch = {
  title?: string;
  actions: SketchAction[];
};

export type SketchParse =
  | { ok: true; sketch: Sketch }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clip(value: string, max: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = clip(value, max);
  return trimmed.length === 0 ? null : trimmed;
}

export function sizeOf(value: unknown): SketchSize | undefined {
  return typeof value === "string" &&
    (SKETCH_SIZES as readonly string[]).includes(value)
    ? (value as SketchSize)
    : undefined;
}

function fraction(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : undefined;
}

/**
 * An offset from an anchor, in fractions of the viewport.
 *
 * Separate from `fraction`, which is a *position* and therefore 0..1. A point on
 * a stroke is a displacement and is often negative — the left half of a cloud,
 * the tail of an arrow — and clamping that to zero would fold the drawing in
 * half.
 */
function relative(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(-1, value))
    : undefined;
}

/**
 * A length, as a fraction of the viewport's width.
 *
 * Zero is not a line, so it is refused rather than clamped: a rule the model
 * forgot to measure should be reported, not drawn as a dot.
 */
function spanFraction(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= 2
    ? value
    : undefined;
}

/**
 * A list of stroke offsets, in viewport fractions. `null` means "not usable",
 * which the caller reports against the action's own path.
 */
function pointsOf(value: unknown): { x: number; y: number }[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length < 2 || value.length > MAX_SKETCH_POINTS) return null;

  const points: { x: number; y: number }[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const x = relative(entry.x);
    const y = relative(entry.y);
    if (x === undefined || y === undefined) return null;
    points.push({ x, y });
  }

  return points;
}

/** A count: no fractions, no negatives, no silent clamping. */
function wholeNumber(value: unknown, min: number, max: number): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : undefined;
}

/**
 * The parameters a plot was given, or null when one of them is not a name.
 *
 * `x` is refused by name rather than filtered out: it is the variable being
 * plotted, so asking for a slider on it means the model misread what a parameter
 * is, and the repair attempt should hear that instead of drawing a curve whose
 * sliders do nothing.
 */
function plotVariables(value: unknown): string[] | null {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_EQUATION_VARIABLES) return null;

  const names: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !isVariableName(entry) || entry === "x") {
      return null;
    }
    names.push(entry);
  }

  return names;
}

/** The spec a plot is drawn and later edited from, at the starting values. */
function graphSpecOf(expression: string, variables: readonly string[]): GraphSpec {
  return {
    expression,
    variables: [...variables],
    values: defaultGraphValues(variables),
    xMin: GRAPH_VIEW.xMin,
    xMax: GRAPH_VIEW.xMax,
  };
}

export function placementOf(value: unknown): SketchPlacement | undefined {
  if (!isRecord(value)) return undefined;

  const anchor =
    typeof value.anchor === "string" &&
    (SKETCH_ANCHORS as readonly string[]).includes(value.anchor)
      ? (value.anchor as SketchAnchor)
      : undefined;

  const x = fraction(value.x);
  const y = fraction(value.y);
  const placement: SketchPlacement = {
    ...(anchor ? { anchor } : {}),
    ...(x !== undefined ? { x } : {}),
    ...(y !== undefined ? { y } : {}),
  };

  return Object.keys(placement).length > 0 ? placement : undefined;
}

export function styleOf(value: unknown): SketchStyle | undefined {
  if (!isRecord(value)) return undefined;

  const opacity = fraction(value.opacity);
  const style: SketchStyle = {
    ...(typeof value.fill === "string" ? { fill: value.fill } : {}),
    ...(typeof value.stroke === "string" ? { stroke: value.stroke } : {}),
    ...(typeof value.dashed === "boolean" ? { dashed: value.dashed } : {}),
    ...(typeof value.rounded === "boolean" ? { rounded: value.rounded } : {}),
    ...(opacity !== undefined ? { opacity: opacity * 100 } : {}),
  };

  return Object.keys(style).length > 0 ? style : undefined;
}

function degrees(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(360, Math.max(-360, value))
    : undefined;
}

/**
 * Validates a sketch, naming the failing path.
 *
 * Same contract as the plan parser: a repair pass needs to be told
 * `actions[2].shape` is not a shape, not that the sketch was "invalid". Ids are
 * assigned here when the model omits them, and connections are checked in a
 * second pass so an arrow may point at a shape declared later.
 */
export function parseSketch(value: unknown): SketchParse {
  if (!isRecord(value)) return { ok: false, error: "sketch must be an object" };

  if (!Array.isArray(value.actions) || value.actions.length === 0) {
    return { ok: false, error: "actions must be a non-empty array" };
  }
  if (value.actions.length > MAX_SKETCH_ACTIONS) {
    return {
      ok: false,
      error: `too many actions: ${value.actions.length} > ${MAX_SKETCH_ACTIONS}`,
    };
  }

  const raw = value.actions as unknown[];
  const ids: string[] = [];
  const seen = new Set<string>();
  const connectable = new Set<string>();

  // First pass: ids and meaning, so a connection can name a later action.
  for (const [index, entry] of raw.entries()) {
    if (!isRecord(entry)) {
      return { ok: false, error: `actions[${index}] must be an object` };
    }

    const op = entry.op;
    if (
      op !== "shape" &&
      op !== "text" &&
      op !== "grid" &&
      op !== "connect" &&
      op !== "line" &&
      op !== "freedraw" &&
      op !== "plot"
    ) {
      return {
        ok: false,
        error: `actions[${index}].op must be "shape", "text", "grid", "connect", "line", "freedraw" or "plot"`,
      };
    }

    const given = text(entry.id, MAX_SKETCH_ID);
    const base = given ?? `a${index + 1}`;

    // A repeated id is normalised rather than refused. A model that runs out of
    // room mid-answer commonly continues in a second action under the same id,
    // and telling it off for that costs a whole repair turn for no gain.
    let id = base;
    let suffix = 2;
    while (seen.has(id)) id = `${base}-${suffix++}`;

    seen.add(id);
    ids.push(id);

    if (op === "shape") connectable.add(id);
  }

  const actions: SketchAction[] = [];

  for (const [index, entry] of raw.entries()) {
    const record = entry as Record<string, unknown>;
    const op = record.op as
      | "shape"
      | "text"
      | "grid"
      | "connect"
      | "line"
      | "freedraw"
      | "plot";
    const id = ids[index]!;
    const style = styleOf(record.style);
    const at = placementOf(record.at);
    const size = sizeOf(record.size);
    const angle = degrees(record.angle);

    if (op === "shape") {
      const shape = record.shape;
      if (
        typeof shape !== "string" ||
        !(SKETCH_SHAPES as readonly string[]).includes(shape)
      ) {
        return {
          ok: false,
          error: `actions[${index}].shape must be one of: ${SKETCH_SHAPES.join(", ")}`,
        };
      }

      const label = record.label === undefined ? undefined : text(record.label, MAX_SKETCH_LABEL);
      if (record.label !== undefined && label === null) {
        return {
          ok: false,
          error: `actions[${index}].label must be non-empty text up to ${MAX_SKETCH_LABEL} characters`,
        };
      }

      actions.push({
        op: "shape",
        id,
        shape: shape as SketchShape,
        ...(at ? { at } : {}),
        ...(size ? { size } : {}),
        ...(fraction(record.w) !== undefined ? { w: fraction(record.w) } : {}),
        ...(fraction(record.h) !== undefined ? { h: fraction(record.h) } : {}),
        ...(label ? { label } : {}),
        ...(style ? { style } : {}),
        ...(angle !== undefined ? { angle } : {}),
      });
      continue;
    }

    if (op === "text") {
      const body = text(record.text, MAX_SKETCH_TEXT);
      if (!body) {
        return {
          ok: false,
          error: `actions[${index}].text must be non-empty text up to ${MAX_SKETCH_TEXT} characters`,
        };
      }

      const align = record.align;
      if (
        align !== undefined &&
        align !== "left" &&
        align !== "center" &&
        align !== "right"
      ) {
        return {
          ok: false,
          error: `actions[${index}].align must be "left", "center" or "right"`,
        };
      }

      // A width is what makes prose wrap and alignment mean anything. Zero is
      // not a width, so it is dropped rather than stored as an empty box.
      const w = fraction(record.w);

      actions.push({
        op: "text",
        id,
        text: body,
        ...(at ? { at } : {}),
        ...(size ? { size } : {}),
        ...(style ? { style } : {}),
        ...(angle !== undefined ? { angle } : {}),
        ...(align ? { align } : {}),
        ...(w !== undefined && w > 0 ? { w } : {}),
      });
      continue;
    }

    if (op === "grid") {
      const columns = wholeNumber(record.columns, 1, MAX_GRID_COLUMNS);
      if (columns === undefined) {
        return {
          ok: false,
          error: `actions[${index}].columns must be a whole number from 1 to ${MAX_GRID_COLUMNS}`,
        };
      }

      const rows = wholeNumber(record.rows, 1, MAX_GRID_ROWS);
      if (rows === undefined) {
        return {
          ok: false,
          error: `actions[${index}].rows must be a whole number from 1 to ${MAX_GRID_ROWS}`,
        };
      }

      if (!Array.isArray(record.cells) || record.cells.length === 0) {
        return {
          ok: false,
          error:
            `actions[${index}].cells must list the cells to draw — a grid draws only the cells you give it, so an empty one draws nothing. ` +
            `Example: {"op":"grid","columns":3,"rows":1,"cells":[{"c":1,"r":1,"label":"A"},{"c":2,"r":1,"label":"B"}]}`,
        };
      }
      if (record.cells.length > MAX_GRID_CELLS) {
        return {
          ok: false,
          error: `actions[${index}].cells has ${record.cells.length} entries, over ${MAX_GRID_CELLS}`,
        };
      }

      const cells: GridCell[] = [];
      const taken = new Set<string>();

      for (const [position, raw] of (record.cells as unknown[]).entries()) {
        if (!isRecord(raw)) {
          return {
            ok: false,
            error: `actions[${index}].cells[${position}] must be an object`,
          };
        }

        const c = wholeNumber(raw.c, 1, columns);
        const r = wholeNumber(raw.r, 1, rows);
        if (c === undefined || r === undefined) {
          return {
            ok: false,
            error: `actions[${index}].cells[${position}] needs c 1..${columns} and r 1..${rows}`,
          };
        }

        // Two entries in one cell is a table that draws over itself, which is
        // exactly the pile this action exists to prevent.
        const key = `${c}:${r}`;
        if (taken.has(key)) {
          return {
            ok: false,
            error: `actions[${index}].cells[${position}] repeats cell c${c} r${r}`,
          };
        }
        taken.add(key);

        const label =
          raw.label === undefined ? undefined : text(raw.label, MAX_SKETCH_LABEL);
        if (raw.label !== undefined && label === null) {
          return {
            ok: false,
            error: `actions[${index}].cells[${position}].label must be non-empty text up to ${MAX_SKETCH_LABEL} characters`,
          };
        }

        cells.push({ c, r, ...(label ? { label } : {}) });
      }

      actions.push({
        op: "grid",
        id,
        columns,
        rows,
        cells,
        ...(at ? { at } : {}),
        ...(size ? { size } : {}),
        ...(fraction(record.w) !== undefined ? { w: fraction(record.w) } : {}),
        ...(fraction(record.h) !== undefined ? { h: fraction(record.h) } : {}),
        ...(style ? { style } : {}),
      });
      continue;
    }

    if (op === "line") {
      const points =
        record.points === undefined ? undefined : pointsOf(record.points);
      if (record.points !== undefined && points === null) {
        return {
          ok: false,
          error: `actions[${index}].points must be 2 to ${MAX_SKETCH_POINTS} {x,y} offsets between -1 and 1`,
        };
      }

      const length = spanFraction(record.length);
      // A line with neither is the empty answer this action exists to prevent:
      // say so against the field, not with "invalid sketch".
      if (!points && length === undefined) {
        return {
          ok: false,
          error:
            `actions[${index}] needs a length (fraction of the viewport width) or points — ` +
            `a line with neither draws nothing. Example: {"op":"line","length":0.6,"angle":90}`,
        };
      }

      actions.push({
        op: "line",
        id,
        ...(at ? { at } : {}),
        ...(length !== undefined ? { length } : {}),
        ...(angle !== undefined ? { angle } : {}),
        ...(points ? { points } : {}),
        ...(typeof record.dashed === "boolean" ? { dashed: record.dashed } : {}),
        ...(style ? { style } : {}),
      });
      continue;
    }

    if (op === "plot") {
      const expression = text(record.expression, MAX_EXPRESSION_LENGTH);
      if (!expression) {
        return {
          ok: false,
          error:
            `actions[${index}].expression must be a function of x up to ${MAX_EXPRESSION_LENGTH} characters — ` +
            `for example {"op":"plot","expression":"A*sin(x)+B","variables":["A","B"]}`,
        };
      }

      const declared = plotVariables(record.variables);
      if (declared === null) {
        return {
          ok: false,
          error:
            `actions[${index}].variables must be up to ${MAX_EQUATION_VARIABLES} names like a or x1 — ` +
            `x is the plotted variable, and the parameters are the other names`,
        };
      }

      // Compiling here refuses a token the plotter will not evaluate before an
      // element exists, and naming it is what lets the one repair attempt fix
      // the answer instead of repeating it.
      let compiled: ReturnType<typeof compileExpression>;
      try {
        compiled = compileExpression(expression, declared);
      } catch (error) {
        const token = error instanceof ExpressionError ? error.token : expression;
        return {
          ok: false,
          error: `actions[${index}].expression uses ${token}, which this build does not plot`,
        };
      }
      if (compiled === null) {
        return {
          ok: false,
          error: `actions[${index}].expression must be a function of x, and "${expression}" names no x`,
        };
      }

      // Only what the expression mentions gets a slider; a declared name it never
      // uses would be a slider that moves nothing.
      const variables = compiled.parameters;

      // A curve with no value anywhere is a picture of nothing: refusing it here
      // is a sentence the model can act on, where an empty box is not.
      if (renderGraph(graphSpecOf(expression, variables)) === null) {
        return {
          ok: false,
          error:
            `actions[${index}].expression has no curve between x = ${GRAPH_VIEW.xMin} and x = ${GRAPH_VIEW.xMax} — ` +
            `check the domain at the starting values`,
        };
      }

      const title =
        record.title === undefined ? undefined : text(record.title, MAX_SKETCH_TITLE);
      if (record.title !== undefined && title === null) {
        return {
          ok: false,
          error: `actions[${index}].title must be non-empty text up to ${MAX_SKETCH_TITLE} characters`,
        };
      }

      actions.push({
        op: "plot",
        id,
        expression,
        variables,
        ...(title ? { title } : {}),
        ...(at ? { at } : {}),
        ...(size ? { size } : {}),
      });
      continue;
    }

    if (op === "freedraw") {
      const points = pointsOf(record.points);
      if (!points) {
        return {
          ok: false,
          error: `actions[${index}].points must be 2 to ${MAX_SKETCH_POINTS} {x,y} offsets between -1 and 1`,
        };
      }

      actions.push({
        op: "freedraw",
        id,
        points,
        ...(at ? { at } : {}),
        ...(size ? { size } : {}),
        ...(style ? { style } : {}),
      });
      continue;
    }

    const from = text(record.from, MAX_SKETCH_ID);
    const to = text(record.to, MAX_SKETCH_ID);
    if (!from || !to) {
      return { ok: false, error: `actions[${index}] needs from and to` };
    }
    if (!connectable.has(from)) {
      return {
        ok: false,
        error: `actions[${index}].from names nothing that can be connected: ${from}`,
      };
    }
    if (!connectable.has(to)) {
      return {
        ok: false,
        error: `actions[${index}].to names nothing that can be connected: ${to}`,
      };
    }

    const label = record.label === undefined ? undefined : text(record.label, MAX_SKETCH_LABEL);
    if (record.label !== undefined && label === null) {
      return {
        ok: false,
        error: `actions[${index}].label must be non-empty text up to ${MAX_SKETCH_LABEL} characters`,
      };
    }

    actions.push({
      op: "connect",
      id,
      from,
      to,
      ...(label ? { label } : {}),
      ...(typeof record.dashed === "boolean" ? { dashed: record.dashed } : {}),
      ...(typeof record.arrowhead === "boolean"
        ? { arrowhead: record.arrowhead }
        : {}),
    });
  }

  return {
    ok: true,
    sketch: {
      ...(text(value.title, MAX_SKETCH_TITLE)
        ? { title: text(value.title, MAX_SKETCH_TITLE)! }
        : {}),
      actions: straightenPolygons(mergeSplitGrids(actions)),
    },
  };
}

/**
 * Merges grids that are plainly one table split across actions.
 *
 * Long tables are the one answer that can outgrow a model's patience: it writes
 * rows one to three, stops, and starts a second grid for the rest — same extent,
 * same anchor, often the same id. Drawing both would put one table on top of the
 * other; drawing neither loses half a table. Same place and same extent means
 * one table, so the cells are unioned.
 *
 * Deliberately narrow: a different placement, size or extent is a different
 * table, and is left alone.
 */
function mergeSplitGrids(actions: readonly SketchAction[]): SketchAction[] {
  const merged: SketchAction[] = [];

  for (const action of actions) {
    if (action.op === "grid") {
      const twin = merged.find(
        (other): other is Extract<SketchAction, { op: "grid" }> =>
          other.op === "grid" &&
          other.columns === action.columns &&
          other.rows === action.rows &&
          other.size === action.size &&
          other.at?.anchor === action.at?.anchor &&
          other.at?.x === action.at?.x &&
          other.at?.y === action.at?.y &&
          other.w === action.w &&
          other.h === action.h,
      );

      if (twin) {
        const taken = new Set(twin.cells.map((cell) => `${cell.c}:${cell.r}`));
        for (const cell of action.cells) {
          if (taken.has(`${cell.c}:${cell.r}`)) continue;
          twin.cells.push(cell);
          taken.add(`${cell.c}:${cell.r}`);
        }
        continue;
      }
    }

    merged.push(action);
  }

  return merged;
}

/**
 * Reads a short closed stroke as the polygon it plainly is.
 *
 * A stroke is drawn through perfect-freehand, which smooths every corner and
 * tapers both ends: asked for a hexagon, a model that answers with freedraw gets
 * a rounded blob with a seam where the loop closes, which is not the shape
 * anyone asked for. Straight sides are what a line draws. Left alone are the
 * strokes that are genuinely strokes — open ones, and closed ones too ragged to
 * be a shape — so "circle this" still looks like a hand went round it.
 */
function straightenPolygons(actions: readonly SketchAction[]): SketchAction[] {
  return actions.map((action) => {
    if (action.op !== "freedraw") return action;
    if (action.points.length < MIN_POLYGON_POINTS) return action;
    if (action.points.length > MAX_POLYGON_POINTS) return action;
    if (!isClosedLoop(action.points)) return action;

    return {
      op: "line",
      id: action.id,
      points: action.points,
      ...(action.at ? { at: action.at } : {}),
      ...(action.style ? { style: action.style } : {}),
    };
  });
}

/** Whether the stroke ends where it began, to within a stray pixel of the box. */
function isClosedLoop(points: readonly { x: number; y: number }[]): boolean {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return false;

  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);

  // A hand does not land exactly on its first point, and a model rounding to two
  // places should not be the difference between a shape and a scribble.
  return Math.hypot(first.x - last.x, first.y - last.y) <= Math.max(width, height) * 0.02;
}

/** What the asker can see, in scene coordinates. */
export type SketchViewport = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type Rect = { x: number; y: number; width: number; height: number };

export type SketchStop = {
  /** Where the cursor goes for this action. */
  at: Point;
  elements: SceneElement[];
};

export type ResolvedSketch = {
  bounds: Rect;
  stops: SketchStop[];
  /**
   * The bytes behind the sketch's images — a plot's curve, and nothing else so
   * far. They go to the room before the elements that point at them.
   */
  files: SceneFile[];
};

/** Named colours, so a model asks for "blue" rather than inventing a hex. */
const FILLS: Record<string, string> = {
  none: "transparent",
  transparent: "transparent",
  white: "#ffffff",
  gray: "#f1f3f5",
  grey: "#f1f3f5",
  blue: "#e7f5ff",
  teal: "#c3fae8",
  green: "#d3f9d8",
  amber: "#fff3bf",
  orange: "#ffe8cc",
  red: "#ffc9c9",
  pink: "#ffdeeb",
  purple: "#f3d9fa",
  violet: "#e5dbff",
  yellow: "#fff9db",
};

const STROKES: Record<string, string> = {
  black: "#1e1e1e",
  gray: "#868e96",
  grey: "#868e96",
  white: "#ffffff",
  blue: "#1971c2",
  teal: "#0c8599",
  green: "#2f9e44",
  amber: "#e67700",
  orange: "#d9480f",
  red: "#e03131",
  pink: "#c2255c",
  purple: "#9c36b5",
  violet: "#6741d9",
  yellow: "#f08c00",
};

function colour(value: string | undefined, table: Record<string, string>, fallback: string): string {
  if (!value) return fallback;
  const named = table[value.toLowerCase()];
  if (named) return named;
  // A hex the model chose is honoured; anything else is not a colour.
  return /^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback;
}

/** A named fill or hex, resolved to what Excalidraw stores. */
export function fillColour(value: string | undefined): string {
  return colour(value, FILLS, "transparent");
}

/** A named stroke or hex, resolved to what Excalidraw stores. */
export function strokeColour(value: string | undefined, fallback = "#1e1e1e"): string {
  return colour(value, STROKES, fallback);
}

/** Fraction of the shorter viewport side, so "large" stays large on any screen. */
export const SIZE_FRACTION: Record<SketchSize, number> = {
  small: 0.1,
  medium: 0.2,
  large: 0.36,
  full: 0.62,
};

/** Narrower than this and the tick labels overlap the curve they describe. */
const PLOT_MIN_WIDTH = 180;

/**
 * How much of the view a grid spans, per size.
 *
 * Larger than a shape's fraction because a grid is a whole table rather than one
 * object in it: a periodic table at "medium" would be unreadable, so the default
 * is "large" and "full" nearly fills the view.
 */
export const GRID_SPAN: Record<SketchSize, number> = {
  small: 0.4,
  medium: 0.6,
  large: 0.82,
  full: 0.94,
};

const FONT_SIZE: Record<SketchSize, number> = {
  small: 18,
  medium: 26,
  large: 40,
  full: 60,
};

/** How heavy a freehand stroke reads, from a pencil to a marker. */
const STROKE_WIDTH: Record<SketchSize, number> = {
  small: 1,
  medium: 2,
  large: 3,
  full: 4,
};

const ANCHOR_POINTS: Record<SketchAnchor, [number, number]> = {
  center: [0.5, 0.5],
  top: [0.5, 0.2],
  bottom: [0.5, 0.8],
  left: [0.2, 0.5],
  right: [0.8, 0.5],
  "top-left": [0.22, 0.22],
  "top-right": [0.78, 0.22],
  "bottom-left": [0.22, 0.78],
  "bottom-right": [0.78, 0.78],
};

const EDGE_PAD = 10;
const BOUNDS_PAD = 24;
const FONT_FAMILY = 2;
const LINE_HEIGHT = 1.25;

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function centreFor(placement: SketchPlacement | undefined, viewport: SketchViewport): Point {
  const anchor = placement?.anchor ?? "center";
  const [ax, ay] = ANCHOR_POINTS[anchor];
  const fx = placement?.x ?? ax;
  const fy = placement?.y ?? ay;

  return {
    x: viewport.x + fx * viewport.width,
    y: viewport.y + fy * viewport.height,
  };
}

function rectFor(
  action: Extract<SketchAction, { op: "shape" }>,
  viewport: SketchViewport,
  /** Used when code has already decided where this shape goes. */
  centreOverride?: Point,
): Rect {
  const unit = Math.min(viewport.width, viewport.height);
  const fraction = SIZE_FRACTION[action.size ?? "medium"];
  const square = action.shape === "ellipse" || action.shape === "diamond";

  let width =
    action.w !== undefined
      ? action.w * viewport.width
      : square
        ? fraction * unit
        : fraction * viewport.width;
  let height =
    action.h !== undefined
      ? action.h * viewport.height
      : square
        ? fraction * unit
        : fraction * unit;

  width = Math.round(clamp(width, 32, Math.max(32, viewport.width - EDGE_PAD * 2)));
  height = Math.round(clamp(height, 32, Math.max(32, viewport.height - EDGE_PAD * 2)));

  const centre = centreOverride ?? centreFor(action.at, viewport);

  return {
    x: Math.round(
      clamp(
        centre.x - width / 2,
        viewport.x + EDGE_PAD,
        viewport.x + viewport.width - width - EDGE_PAD,
      ),
    ),
    y: Math.round(
      clamp(
        centre.y - height / 2,
        viewport.y + EDGE_PAD,
        viewport.y + viewport.height - height - EDGE_PAD,
      ),
    ),
    width,
    height,
  };
}

function element(input: {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor: string;
  strokeStyle?: "solid" | "dashed";
  strokeWidth?: number;
  backgroundColor?: string;
  roundness?: null | { type: number; value?: number };
  angle?: number;
  opacity?: number;
  frameId: string | null;
  customData: Record<string, unknown>;
  now: number;
}): SceneElement {
  return {
    id: input.id,
    type: input.type,
    x: input.x,
    y: input.y,
    width: input.width,
    height: input.height,
    angle: input.angle ?? 0,
    strokeColor: input.strokeColor,
    backgroundColor: input.backgroundColor ?? "transparent",
    fillStyle: "solid",
    strokeWidth: input.strokeWidth ?? 2,
    strokeStyle: input.strokeStyle ?? "solid",
    roughness: 0,
    opacity: input.opacity ?? 100,
    roundness: input.roundness ?? null,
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
  };
}

function centreOfRect(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/**
 * Slides a box back inside the view without resizing it.
 *
 * A shape is fitted by `rectFor`, but a stroke's extent is the model's: a rule
 * longer than the view, or a loop drawn near an edge, would otherwise hang off
 * it. Moving the whole stroke keeps its shape; squashing it would not be the
 * line that was asked for. A stroke bigger than the view is pinned to the
 * top-left, exactly as a grid is.
 */
function fitInside(rect: Rect, viewport: SketchViewport): Rect {
  return {
    ...rect,
    x: Math.max(
      viewport.x + EDGE_PAD,
      Math.min(rect.x, viewport.x + viewport.width - EDGE_PAD - rect.width),
    ),
    y: Math.max(
      viewport.y + EDGE_PAD,
      Math.min(rect.y, viewport.y + viewport.height - EDGE_PAD - rect.height),
    ),
  };
}

/**
 * A linear element's frame and its points, both rebased on it.
 *
 * Excalidraw stores a line as an origin plus points relative to that origin, and
 * does not care where the origin sits — but our own bounds, the frame we draw
 * around the work, and a selection box all read `x`/`y`/`width`/`height` as a
 * bounding box. Taking the origin to be the first point, as the arrow code does,
 * puts the box behind the origin whenever the stroke goes up or left, which is a
 * negative width: exactly the case of every line angled the other way.
 *
 * So the frame is the bbox and every point is shifted onto its top-left corner.
 * The offsets arrive in scene pixels; they are relative to the stroke's anchor.
 */
function linearFrame(
  centre: Point,
  offsets: readonly { x: number; y: number }[],
): { rect: Rect; points: [number, number][] } {
  const minX = Math.min(...offsets.map((offset) => offset.x));
  const minY = Math.min(...offsets.map((offset) => offset.y));
  const maxX = Math.max(...offsets.map((offset) => offset.x));
  const maxY = Math.max(...offsets.map((offset) => offset.y));

  /** Trig leaves 1e-14 where a person drew 0; two places is below a pixel. */
  const round = (value: number): number => Math.round(value * 100) / 100;

  return {
    rect: {
      x: Math.round(centre.x + minX),
      y: Math.round(centre.y + minY),
      width: Math.round(maxX - minX),
      height: Math.round(maxY - minY),
    },
    points: offsets.map((offset) => [round(offset.x - minX), round(offset.y - minY)]),
  };
}

/** Where a line between two boxes meets a box, so an arrow touches an edge. */
function edgePoint(rect: Rect, toward: Rect): Point {
  const start = centreOfRect(rect);
  const end = centreOfRect(toward);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return start;

  const scale =
    1 /
    Math.max(
      Math.abs(dx) / Math.max(1, rect.width / 2),
      Math.abs(dy) / Math.max(1, rect.height / 2),
    );

  return { x: start.x + dx * scale, y: start.y + dy * scale };
}

/** The box a text action needs, measured the same way it is built below. */
function textSizeOf(
  action: Extract<SketchAction, { op: "text" }>,
  viewport: SketchViewport,
): { width: number; height: number } {
  const fontSize = FONT_SIZE[action.size ?? "medium"];

  if (action.w !== undefined) {
    const width = Math.round(
      Math.min(
        Math.max(fontSize * 2, action.w * viewport.width),
        viewport.width - EDGE_PAD * 2,
      ),
    );

    // Prose wraps, so its box is estimated from how many characters fit on a
    // line. Excalidraw re-measures on render; this is what the frame and the
    // flow layout need before that happens.
    const perLine = Math.max(1, Math.floor(width / (fontSize * 0.6)));
    const lines = Math.ceil(action.text.length / perLine);

    return {
      width,
      height: Math.round(fontSize * LINE_HEIGHT * Math.max(1, lines)),
    };
  }

  const textWidth = Math.max(fontSize * 2, action.text.length * fontSize * 0.6);

  return {
    width: Math.round(Math.min(textWidth, viewport.width - EDGE_PAD * 2)),
    height: Math.round(fontSize * LINE_HEIGHT),
  };
}

/** Gap between items code lays out on a model's behalf. */
const FLOW_GAP = 16;

type FlowItem = {
  index: number;
  width: number;
  height: number;
  /** True when the action named no placement at all, not even an anchor. */
  unplaced: boolean;
};

const rowWidth = (cells: readonly FlowItem[]): number =>
  cells.reduce((sum, cell) => sum + cell.width, 0) + FLOW_GAP * (cells.length - 1);

const rowHeight = (cells: readonly FlowItem[]): number =>
  Math.max(...cells.map((cell) => cell.height));

/**
 * Places actions that share an anchor but not a position.
 *
 * A model asked for a table sometimes answers with a pile of bare items. Every
 * action without a placement resolves to the same point, so a grid of eighteen
 * cells arrives as eighteen labels on top of each other inside a frame the size
 * of one cell — which is what "a periodic table" looked like. Code is the side
 * that knows how to lay a set of items out, so a group that is plainly a list
 * gets rows around its anchor instead of one point.
 *
 * Deliberately conservative, because overlapping on purpose is how a drawing is
 * composed: one unplaced action keeps the centre ("draw a circle"), a rotated
 * shape is left alone (a sun's rays all share one point and an angle), and a
 * pair that names an anchor means what it says. Only two or more with no
 * placement at all, or three or more sharing an anchor, are flowed.
 */
function flowPlacements(
  actions: readonly SketchAction[],
  viewport: SketchViewport,
): Map<number, Point> {
  const groups = new Map<SketchAnchor, FlowItem[]>();

  for (const [index, action] of actions.entries()) {
    if (action.op !== "shape" && action.op !== "text") continue;
    if (action.angle !== undefined) continue;
    if (action.at?.x !== undefined || action.at?.y !== undefined) continue;

    const size =
      action.op === "shape" ? rectFor(action, viewport) : textSizeOf(action, viewport);
    const anchor = action.at?.anchor ?? "center";
    const list = groups.get(anchor) ?? [];
    list.push({
      index,
      width: size.width,
      height: size.height,
      unplaced: action.at === undefined,
    });
    groups.set(anchor, list);
  }

  const placements = new Map<number, Point>();
  const limit = Math.max(64, viewport.width - EDGE_PAD * 2);

  for (const [anchor, items] of groups) {
    const unplaced = items.filter((item) => item.unplaced).length;
    if (items.length < 2 || (items.length < 3 && unplaced < 2)) continue;

    const rows: FlowItem[][] = [];
    let row: FlowItem[] = [];
    let width = 0;

    for (const item of items) {
      const cell = { ...item, width: Math.min(item.width, limit) };
      const extra = row.length === 0 ? cell.width : FLOW_GAP + cell.width;
      if (row.length > 0 && width + extra > limit) {
        rows.push(row);
        row = [];
        width = 0;
      }
      row.push(cell);
      width += row.length === 1 ? cell.width : FLOW_GAP + cell.width;
    }
    if (row.length > 0) rows.push(row);

    const total =
      rows.reduce((sum, cells) => sum + rowHeight(cells), 0) +
      FLOW_GAP * (rows.length - 1);

    const centre = centreFor({ anchor }, viewport);
    let y = centre.y - total / 2;

    for (const cells of rows) {
      // Each row is centred on the anchor, so a short last row does not hang off
      // one side of the group.
      let x = centre.x - rowWidth(cells) / 2;
      for (const cell of cells) {
        placements.set(cell.index, { x: x + cell.width / 2, y: y + rowHeight(cells) / 2 });
        x += cell.width + FLOW_GAP;
      }
      y += rowHeight(cells) + FLOW_GAP;
    }
  }

  return placements;
}

/**
 * Turns a sketch into placeable elements.
 *
 * Returns the stops in order, because drawing is the point: the orchestrator
 * walks a cursor to each one and hands over that action's elements. A picture
 * that appears in one frame is a paste; the same picture, drawn part by part, is
 * someone working.
 */
export function resolveSketch(
  sketch: Sketch,
  options: {
    requestId: string;
    by: string;
    /** The asker's view. Without one, the sketch is drawn past the origin. */
    viewport?: SketchViewport | null;
    origin?: Point;
    workerId?: string;
    now?: number;
  },
): ResolvedSketch {
  const workerId = options.workerId ?? "sketch";
  const now = options.now ?? Date.now();
  const origin = options.origin ?? { x: 0, y: 0 };
  const viewport: SketchViewport = options.viewport ?? {
    x: origin.x,
    y: origin.y,
    width: 1100,
    height: 760,
  };

  const frameId = frameIdFor(options.requestId, workerId);
  const customData = {
    qqdraw: { agent: { requestId: options.requestId, workerId, by: options.by } },
  };

  // Actions that share an anchor but no position are laid out by code. See
  // `flowPlacements`: without it a list of items lands on one point.
  const flows = flowPlacements(sketch.actions, viewport);

  const built: SketchStop[] = [];
  const files: SceneFile[] = [];
  const rects = new Map<string, Rect>();
  const shapes = new Map<string, SceneElement>();
  const bound = new Map<string, { id: string; type: "arrow" | "text" }[]>();
  const bind = (target: string, entry: { id: string; type: "arrow" | "text" }): void => {
    const list = bound.get(target) ?? [];
    list.push(entry);
    bound.set(target, list);
  };

  for (const [index, action] of sketch.actions.entries()) {
    const prefix = `${options.requestId}-${workerId}-${action.id}`;

    if (action.op === "shape" && action.shape === "note") {
      // A note is the board's note, not a rectangle wearing one: same builder as
      // the note button, so the two are indistinguishable on a canvas and either
      // can be typed into. Its words go in the middle, which is why it ignores
      // the alignment a rectangle's label would use.
      const rect = rectFor(action, viewport, flows.get(index));
      const note = noteElements({
        shapeId: `${prefix}-s`,
        labelId: `${prefix}-t`,
        rect,
        text: action.label ?? "",
        fill: STICKY_FILL,
        stroke: STICKY_STROKE,
        fontSize: STICKY_FONT,
        inset: STICKY_INSET,
        frameId,
        customData,
        now,
      });

      built.push({
        at: centreOfRect(rect),
        elements: [note.shape, note.label],
      });
      continue;
    }

    if (action.op === "shape") {
      const rect = rectFor(action, viewport, flows.get(index));
      const fill = colour(action.style?.fill, FILLS, "transparent");
      const stroke = colour(action.style?.stroke, STROKES, "#1e1e1e");
      const shapeId = `${prefix}-s`;

      const shape = element({
        id: shapeId,
        type: action.shape,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        strokeColor: stroke,
        backgroundColor: fill,
        strokeStyle: action.style?.dashed ? "dashed" : "solid",
        // A rectangle is friendlier rounded; a diamond is not.
        roundness:
          action.shape === "rectangle" && action.style?.rounded !== false
            ? { type: 3 }
            : null,
        angle: action.angle !== undefined ? (action.angle * Math.PI) / 180 : 0,
        opacity: action.style?.opacity,
        frameId,
        customData,
        now,
      });

      shapes.set(action.id, shape);
      rects.set(action.id, rect);

      const elements: SceneElement[] = [shape];

      if (action.label) {
        const textId = `${prefix}-t`;
        const innerWidth = Math.max(1, rect.width - 32);
        const fontSize = 16;
        const textHeight = fontSize * LINE_HEIGHT;

        elements.push({
          ...element({
            id: textId,
            type: "text",
            x: rect.x + 16,
            y: rect.y + (rect.height - textHeight) / 2,
            width: innerWidth,
            height: textHeight,
            strokeColor: stroke,
            frameId,
            customData,
            now,
          }),
          fontSize,
          fontFamily: FONT_FAMILY,
          text: action.label,
          originalText: action.label,
          textAlign: "center",
          verticalAlign: "middle",
          containerId: shapeId,
          autoResize: false,
          lineHeight: LINE_HEIGHT,
        });

        bind(shapeId, { id: textId, type: "text" });
      }

      built.push({ at: centreOfRect(rect), elements });
      continue;
    }

    if (action.op === "text") {
      const fontSize = FONT_SIZE[action.size ?? "medium"];
      const { width: textWidth, height: textHeight } = textSizeOf(action, viewport);
      const centre = flows.get(index) ?? centreFor(action.at, viewport);

      const textElement = {
        ...element({
          id: `${prefix}-x`,
          type: "text",
          x: Math.round(centre.x - textWidth / 2),
          y: Math.round(centre.y - textHeight / 2),
          width: textWidth,
          height: textHeight,
          strokeColor: colour(action.style?.stroke, STROKES, "#1e1e1e"),
          angle: action.angle !== undefined ? (action.angle * Math.PI) / 180 : 0,
          opacity: action.style?.opacity,
          frameId,
          customData,
          now,
        }),
        fontSize,
        fontFamily: FONT_FAMILY,
        text: action.text,
        originalText: action.text,
        textAlign: action.align ?? "center",
        verticalAlign: "middle",
        containerId: null,
        // A width means a block of prose: fixed width, wrapped, aligned. Without
        // one the box hugs the words, which is what a heading wants.
        autoResize: action.w === undefined,
        lineHeight: LINE_HEIGHT,
      };

      built.push({ at: centre, elements: [textElement] });
      continue;
    }

    if (action.op === "grid") {
      const { columns, rows } = action;
      const span = GRID_SPAN[action.size ?? "large"];
      const spanW =
        action.w !== undefined ? action.w * viewport.width : span * viewport.width;
      const spanH =
        action.h !== undefined ? action.h * viewport.height : span * viewport.height;

      // Square cells, because a table of unequal cells reads as a mistake.
      const unit = Math.min(spanW / columns, spanH / rows);
      const gap = Math.max(2, Math.round(unit * 0.08));
      const cell = Math.max(16, Math.round(unit - gap));

      const width = columns * cell + (columns - 1) * gap;
      const height = rows * cell + (rows - 1) * gap;
      const centre = centreFor(action.at, viewport);

      // A grid is the one thing that may be bigger than the view — "full" is
      // nearly the whole width — so it is pinned inside the view rather than
      // resized to fit, and never pushed off it.
      const originX = Math.max(
        viewport.x + EDGE_PAD,
        Math.min(
          Math.round(centre.x - width / 2),
          viewport.x + viewport.width - EDGE_PAD - width,
        ),
      );
      const top = Math.max(
        viewport.y + EDGE_PAD,
        Math.min(
          Math.round(centre.y - height / 2),
          viewport.y + viewport.height - EDGE_PAD - height,
        ),
      );

      const fill = colour(action.style?.fill, FILLS, "transparent");
      const stroke = colour(action.style?.stroke, STROKES, "#1e1e1e");
      const fontSize = Math.round(clamp(cell * 0.36, 8, 18));
      const textHeight = fontSize * LINE_HEIGHT;

      const byRow = new Map<number, GridCell[]>();
      for (const entry of action.cells) {
        const list = byRow.get(entry.r) ?? [];
        list.push(entry);
        byRow.set(entry.r, list);
      }

      // A row lands in one stop, or in halves when it is wide. Cell by cell
      // would take minutes for a hundred cells, but a whole row in one stop
      // walks the cursor straight down the middle of the table — which, with the
      // supervisor parked on the same spot, reads as one idle cursor. Halves
      // make the worker cross the table, the way a hand would.
      const rowCells = [...byRow].sort((a, b) => a[0] - b[0]);
      const middle = columns / 2;

      for (const [r, cells] of rowCells) {
        const sorted = [...cells].sort((a, b) => a.c - b.c);
        const chunks =
          sorted.length > 4
            ? [
                sorted.filter((entry) => entry.c <= middle),
                sorted.filter((entry) => entry.c > middle),
              ].filter((chunk) => chunk.length > 0)
            : [sorted];

        for (const chunk of chunks) {
          const elements: SceneElement[] = [];

          for (const entry of chunk) {
            const x = originX + (entry.c - 1) * (cell + gap);
            const y = top + (r - 1) * (cell + gap);
            const cellId = `${prefix}-g${r}-${entry.c}`;

            elements.push(
              element({
                id: cellId,
                type: "rectangle",
                x,
                y,
                width: cell,
                height: cell,
                strokeColor: stroke,
                backgroundColor: fill,
                strokeStyle: action.style?.dashed ? "dashed" : "solid",
                roundness: { type: 3 },
                frameId,
                customData,
                now,
              }),
            );

            if (!entry.label) continue;

            const textId = `${cellId}-t`;
            elements.push({
              ...element({
                id: textId,
                type: "text",
                x: x + 2,
                y: y + (cell - textHeight) / 2,
                width: Math.max(1, cell - 4),
                height: textHeight,
                strokeColor: stroke,
                frameId,
                customData,
                now,
              }),
              fontSize,
              fontFamily: FONT_FAMILY,
              text: entry.label,
              originalText: entry.label,
              textAlign: "center",
              verticalAlign: "middle",
              containerId: cellId,
              autoResize: false,
              lineHeight: LINE_HEIGHT,
            });
            bind(cellId, { id: textId, type: "text" });
          }

          const first = chunk[0]!.c;
          const last = chunk[chunk.length - 1]!.c;

          built.push({
            at: {
              x: originX + ((first - 1 + last - 1) / 2) * (cell + gap) + cell / 2,
              y: top + (r - 1) * (cell + gap) + cell / 2,
            },
            elements,
          });
        }
      }

      continue;
    }

    if (action.op === "plot") {
      const spec = graphSpecOf(action.expression, action.variables);
      const title = action.title ?? action.expression;
      const drawn = renderGraph(spec, { title });
      // Parse refused an expression with no curve anywhere; this is the view
      // coming back empty, which is nothing to place rather than an empty box.
      if (drawn === null) continue;

      const centre = centreFor(action.at, viewport);
      // The box keeps the picture's own proportions. A stretched grid would make
      // every slope on it a lie, and a plot is read for its slopes.
      const aspect = drawn.height / drawn.width;
      const room = Math.max(
        PLOT_MIN_WIDTH,
        Math.min(
          viewport.width - EDGE_PAD * 2,
          (viewport.height - EDGE_PAD * 2) / aspect,
        ),
      );
      const width = Math.round(
        clamp(SIZE_FRACTION[action.size ?? "large"] * viewport.width, PLOT_MIN_WIDTH, room),
      );
      const height = Math.round(width * aspect);
      const rect = fitInside(
        { x: centre.x - width / 2, y: centre.y - height / 2, width, height },
        viewport,
      );

      const plotId = `${prefix}-p`;
      const fileId = `${prefix}-plot-svg`;
      files.push(svgFile(fileId, drawn.svg, now));

      built.push({
        at: centreOfRect(rect),
        elements: [
          imageElement({
            id: plotId,
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            fileName: fileId,
            frameId,
            // A plot the agent was asked for carries the same spec a recognised
            // one does, because the editor finds a curve by that shape rather
            // than by how it got here: double-clicking either opens the same
            // sliders, and the parameters are the person's own letters.
            customData: graphCustomData(
              {
                qqdraw: {
                  ...customData.qqdraw,
                  recognition: {
                    kind: "equation",
                    role: "plot",
                    latex: title,
                    expression: action.expression,
                    variables: action.variables,
                    plot: true,
                    confidence: 1,
                  },
                },
              },
              spec,
            ),
            now,
          }),
        ],
      });
      continue;
    }

    if (action.op === "line") {
      const centre = centreFor(action.at, viewport);

      // A rule is centred on its anchor and runs `length` of the viewport's
      // width, so "a horizontal rule across the middle" is one measurement the
      // model can give without knowing where the view edges are. A polyline
      // says exactly where it goes instead.
      let offsets: { x: number; y: number }[];
      if (action.points) {
        offsets = action.points.map((point) => ({
          x: point.x * viewport.width,
          y: point.y * viewport.height,
        }));
      } else {
        const radians = ((action.angle ?? 0) * Math.PI) / 180;
        const half = ((action.length ?? 0) * viewport.width) / 2;
        offsets = [
          { x: -Math.cos(radians) * half, y: -Math.sin(radians) * half },
          { x: Math.cos(radians) * half, y: Math.sin(radians) * half },
        ];
      }

      const { rect, points } = linearFrame(centre, offsets);
      const frame = fitInside(rect, viewport);
      // The origin is the line's own first point, not the corner of its box.
      const linear = rebaseLinearPoints(frame.x, frame.y, points);

      const rule: SceneElement = {
        ...element({
          id: `${prefix}-l`,
          type: "line",
          x: linear.x,
          y: linear.y,
          width: frame.width,
          height: frame.height,
          strokeColor: colour(action.style?.stroke, STROKES, "#1e1e1e"),
          strokeStyle: action.dashed ? "dashed" : "solid",
          opacity: action.style?.opacity,
          frameId,
          customData,
          now,
        }),
        // A rule has no ends to bind and no arrowhead to grow.
        points: linear.points,
        lastCommittedPoint: null,
        startBinding: null,
        endBinding: null,
        startArrowhead: null,
        endArrowhead: null,
      };

      built.push({ at: centreOfRect(frame), elements: [rule] });
      continue;
    }

    if (action.op === "freedraw") {
      const centre = centreFor(action.at, viewport);
      const offsets = action.points.map((point) => ({
        x: point.x * viewport.width,
        y: point.y * viewport.height,
      }));
      const { rect, points } = linearFrame(centre, offsets);
      const frame = fitInside(rect, viewport);
      // Same rule as a rule: the stroke's origin is its first point, because the
      // canvas selects a freedraw stroke with the linear editor too.
      const linear = rebaseLinearPoints(frame.x, frame.y, points);

      const stroke: SceneElement = {
        ...element({
          id: `${prefix}-f`,
          type: "freedraw",
          x: linear.x,
          y: linear.y,
          width: frame.width,
          height: frame.height,
          strokeColor: colour(action.style?.stroke, STROKES, "#1e1e1e"),
          strokeWidth: STROKE_WIDTH[action.size ?? "medium"],
          opacity: action.style?.opacity,
          frameId,
          customData,
          now,
        }),
        points: linear.points,
        // One pressure for the whole stroke: a model that could vary it would
        // be guessing at how hard a hand pressed, and a constant width is what
        // a felt-tip actually looks like.
        pressures: linear.points.map(() => 0.5),
        simulatePressure: false,
        lastCommittedPoint: null,
      };

      built.push({ at: centreOfRect(frame), elements: [stroke] });
      continue;
    }

    // connect
    const from = shapes.get(action.from);
    const to = shapes.get(action.to);
    const fromRect = rects.get(action.from);
    const toRect = rects.get(action.to);
    if (!from || !to || !fromRect || !toRect) continue;

    const start = edgePoint(fromRect, toRect);
    const end = edgePoint(toRect, fromRect);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const arrowId = `${prefix}-e`;

    const arrow: SceneElement = {
      ...element({
        id: arrowId,
        type: "arrow",
        x: start.x,
        y: start.y,
        width: Math.abs(dx),
        height: Math.abs(dy),
        strokeColor: "#495057",
        strokeStyle: action.dashed ? "dashed" : "solid",
        frameId,
        customData,
        now,
      }),
      points: [
        [0, 0],
        [dx, dy],
      ],
      lastCommittedPoint: null,
      startBinding: { elementId: from.id, focus: 0, gap: 4 },
      endBinding: { elementId: to.id, focus: 0, gap: 4 },
      startArrowhead: null,
      endArrowhead: action.arrowhead === false ? null : "arrow",
      elbowed: false,
    };

    bind(from.id, { id: arrowId, type: "arrow" });
    bind(to.id, { id: arrowId, type: "arrow" });

    const elements: SceneElement[] = [arrow];

    if (action.label) {
      const labelId = `${arrowId}-label`;
      elements.push({
        ...element({
          id: labelId,
          type: "text",
          x: start.x + dx / 2,
          y: start.y + dy / 2 - 12,
          width: Math.max(40, action.label.length * 12 * 0.55),
          height: 12 * LINE_HEIGHT,
          strokeColor: "#495057",
          frameId,
          customData,
          now,
        }),
        fontSize: 12,
        fontFamily: FONT_FAMILY,
        text: action.label,
        originalText: action.label,
        textAlign: "center",
        verticalAlign: "middle",
        containerId: arrowId,
        autoResize: false,
        lineHeight: LINE_HEIGHT,
      });
      bind(arrowId, { id: labelId, type: "text" });
    }

    built.push({
      at: { x: start.x + dx / 2, y: start.y + dy / 2 },
      elements,
    });
  }

  // Number everything after the frame, in draw order, so a label never sorts
  // before the shape it labels.
  const flat = built.flatMap((stop) => stop.elements);
  const keys = generateNKeysBetween(
    frameIndexFor(options.requestId, workerId),
    null,
    flat.length,
  );
  flat.forEach((drawn, position) => {
    drawn.index = keys[position]!;
  });

  // Bindings are known only once every element exists.
  for (const drawn of flat) {
    const list = bound.get(drawn.id);
    if (list) drawn.boundElements = list;
  }

  if (flat.length === 0) {
    return {
      bounds: { x: viewport.x, y: viewport.y, width: 0, height: 0 },
      stops: [],
      files,
    };
  }

  // Sized from what the elements paint: a frame clips its children, so a stroke
  // that runs left of its own origin has to be measured by its points.
  const extent = elementsExtent(flat);
  if (extent === null) {
    return {
      bounds: { x: viewport.x, y: viewport.y, width: 0, height: 0 },
      stops: built,
      files,
    };
  }

  return {
    bounds: {
      x: extent.x - BOUNDS_PAD,
      y: extent.y - BOUNDS_PAD,
      width: extent.width + BOUNDS_PAD * 2,
      height: extent.height + BOUNDS_PAD * 2,
    },
    stops: built,
    files,
  };
}

/**
 * The reservation drawn before a sketch starts.
 *
 * Same purpose as a diagram region's frame: the person sees where the agent is
 * about to work before anything lands there, and can more easily undo one
 * request without touching the rest of the board.
 */
export function sketchFrame(
  bounds: Rect,
  options: {
    requestId: string;
    by: string;
    title?: string;
    workerId?: string;
    now?: number;
  },
): SceneElement {
  const workerId = options.workerId ?? "sketch";

  return {
    ...element({
      id: frameIdFor(options.requestId, workerId),
      type: "frame",
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      strokeColor: "#adb5bd",
      frameId: null,
      customData: {
        qqdraw: {
          agent: { requestId: options.requestId, workerId, by: options.by },
        },
      },
      now: options.now ?? Date.now(),
    }),
    index: frameIndexFor(options.requestId, workerId),
    name: options.title ?? "Sketch",
  };
}
