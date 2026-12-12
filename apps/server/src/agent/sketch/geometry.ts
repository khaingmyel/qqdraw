/**
 * Places and measures a sketch's primitives inside the viewport.
 *
 * Pure functions of the action and the view: no element is built here, so the
 * layout can be asked for (by the flow code) before anything is drawn.
 */
import type { Point } from "../run.ts";
import type { SketchAction, SketchPlacement } from "../sketch-parse.ts";
import {
  ANCHOR_POINTS,
  EDGE_PAD,
  FONT_SIZE,
  LINE_HEIGHT,
  SIZE_FRACTION,
  clamp,
} from "./style.ts";
import type { Rect, SketchViewport } from "./types.ts";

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

export function rectFor(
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

export function centreOfRect(rect: Rect): Point {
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
export function fitInside(rect: Rect, viewport: SketchViewport): Rect {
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
export function linearFrame(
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
export function edgePoint(rect: Rect, toward: Rect): Point {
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
export function textSizeOf(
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
