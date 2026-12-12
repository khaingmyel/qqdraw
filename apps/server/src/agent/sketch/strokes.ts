/**
 * Builds the two linear strokes: a rule and a freehand movement.
 *
 * Both are stored as an origin plus offsets, so both go through the same frame
 * and rebase; only their fields differ.
 */
import { rebaseLinearPoints, type SceneElement } from "@qqdraw/shared";
import type { SketchAction } from "../sketch-parse.ts";
import { element } from "./element.ts";
import { centreFor, centreOfRect, fitInside, linearFrame } from "./geometry.ts";
import { STROKES, STROKE_WIDTH, colour } from "./style.ts";
import type { SketchBuild } from "./types.ts";

export function addLine(
  build: SketchBuild,
  action: Extract<SketchAction, { op: "line" }>,
  prefix: string,
): void {
  const { built, viewport, frameId, customData, now } = build;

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
}

export function addFreedraw(
  build: SketchBuild,
  action: Extract<SketchAction, { op: "freedraw" }>,
  prefix: string,
): void {
  const { built, viewport, frameId, customData, now } = build;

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
}
