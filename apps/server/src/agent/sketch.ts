/**
 * The resolver: turns a parsed `Sketch` into scene elements, files and a
 * frame, placed against a viewport. The DSL parser lives in `./sketch-parse`
 * and is re-exported here, so the rest of the agent keeps importing the
 * whole sketcher from `./sketch`.
 */
import { generateNKeysBetween } from "fractional-indexing";
import {
  STICKY_FILL,
  STICKY_FONT,
  STICKY_INSET,
  STICKY_STROKE,
  graphCustomData,
  noteElements,
  rebaseLinearPoints,
  renderGraph,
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
import {
  graphSpecOf,
  type GridCell,
  type Sketch,
  type SketchAction,
  type SketchAnchor,
  type SketchPlacement,
  type SketchSize,
} from "./sketch-parse.ts";

export * from "./sketch-parse.ts";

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
