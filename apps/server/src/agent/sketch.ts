/**
 * The resolver: turns a parsed `Sketch` into scene elements, files and a
 * frame, placed against a viewport. The DSL parser lives in `./sketch-parse`
 * and is re-exported here, so the rest of the agent keeps importing the
 * whole sketcher from `./sketch`.
 */
import { generateNKeysBetween } from "fractional-indexing";
import type { SceneElement, SceneFile } from "@qqdraw/shared";
import { elementsExtent, frameIdFor, frameIndexFor } from "./build.ts";
import type { Point } from "./run.ts";
import type { Sketch } from "./sketch-parse.ts";
import { addArrow } from "./sketch/arrows.ts";
import { flowPlacements } from "./sketch/flow.ts";
import { addGrid, addNote, addShape, addText } from "./sketch/shapes.ts";
import { addPlot } from "./sketch/plot.ts";
import { addFreedraw, addLine } from "./sketch/strokes.ts";
import { BOUNDS_PAD } from "./sketch/style.ts";
import type {
  Bound,
  Rect,
  ResolvedSketch,
  SketchBuild,
  SketchCustomData,
  SketchStop,
  SketchViewport,
} from "./sketch/types.ts";

export * from "./sketch-parse.ts";
export { GRID_SPAN, SIZE_FRACTION, fillColour, strokeColour } from "./sketch/style.ts";
export { centreFor } from "./sketch/geometry.ts";
export { sketchFrame } from "./sketch/frame.ts";
export type { Rect, ResolvedSketch, SketchStop, SketchViewport } from "./sketch/types.ts";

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
  const customData: SketchCustomData = {
    qqdraw: { agent: { requestId: options.requestId, workerId, by: options.by } },
  };

  // Actions that share an anchor but no position are laid out by code. See
  // `flowPlacements`: without it a list of items lands on one point.
  const flows = flowPlacements(sketch.actions, viewport);

  const built: SketchStop[] = [];
  const files: SceneFile[] = [];
  const rects = new Map<string, Rect>();
  const shapes = new Map<string, SceneElement>();
  const bound = new Map<string, Bound[]>();
  const bind = (target: string, entry: Bound): void => {
    const list = bound.get(target) ?? [];
    list.push(entry);
    bound.set(target, list);
  };

  const build: SketchBuild = {
    built,
    files,
    rects,
    shapes,
    bound,
    bind,
    frameId,
    customData,
    now,
    viewport,
    flows,
  };

  for (const [index, action] of sketch.actions.entries()) {
    const prefix = `${options.requestId}-${workerId}-${action.id}`;

    if (action.op === "shape" && action.shape === "note") {
      addNote(build, action, index, prefix);
      continue;
    }

    if (action.op === "shape") {
      addShape(build, action, index, prefix);
      continue;
    }

    if (action.op === "text") {
      addText(build, action, index, prefix);
      continue;
    }

    if (action.op === "grid") {
      addGrid(build, action, prefix);
      continue;
    }

    if (action.op === "plot") {
      addPlot(build, action, prefix);
      continue;
    }

    if (action.op === "line") {
      addLine(build, action, prefix);
      continue;
    }

    if (action.op === "freedraw") {
      addFreedraw(build, action, prefix);
      continue;
    }

    // connect
    addArrow(build, action, prefix);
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
