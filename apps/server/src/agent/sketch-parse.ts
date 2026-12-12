import {
  GRAPH_VIEW,
  ExpressionError,
  MAX_EQUATION_VARIABLES,
  MAX_EXPRESSION_LENGTH,
  compileExpression,
  defaultGraphValues,
  isVariableName,
  renderGraph,
  type GraphSpec,
} from "@qqdraw/shared";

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
export function graphSpecOf(expression: string, variables: readonly string[]): GraphSpec {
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
