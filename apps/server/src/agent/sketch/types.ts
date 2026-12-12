/**
 * The data a resolved sketch is made of.
 *
 * Plain types only, so the builders and the resolver can share them without
 * either one depending on the other. Kept at the bottom of the import graph.
 */
import type { SceneElement, SceneFile } from "@qqdraw/shared";
import type { Point } from "../run.ts";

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

/** Provenance every sketch element carries, so a board can attribute it. */
export type SketchCustomData = {
  qqdraw: {
    agent: { requestId: string; workerId: string; by: string };
  };
};

/** One element bound to another: an arrow to its shapes, a label to its box. */
export type Bound = { id: string; type: "arrow" | "text" };

/**
 * Everything a builder writes into while a sketch is resolved: the stops so
 * far, the files behind them, and the maps a later action reads.
 */
export type SketchBuild = {
  built: SketchStop[];
  files: SceneFile[];
  rects: Map<string, Rect>;
  shapes: Map<string, SceneElement>;
  bound: Map<string, Bound[]>;
  bind: (target: string, entry: Bound) => void;
  frameId: string;
  customData: SketchCustomData;
  now: number;
  viewport: SketchViewport;
  /** Code-chosen positions for actions that named an anchor but no point. */
  flows: Map<number, Point>;
};
