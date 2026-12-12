"use client";

import { getCommonBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { isReadableSelection } from "./scene";
import type { StageSelection } from "./types";

/**
 * Reads the selection out of the canvas: the selected ids, the box around
 * them, and whether recognition may consume them.
 *
 * The box comes from `getCommonBounds`, not from `x`/`y`/`width`/`height`.
 * For the two types recognition reads, `x`/`y` is the *first point* of the
 * stroke, not its top-left: a freedraw's later points are routinely negative,
 * and a line is required to start at `[0,0]`. The exporter uses
 * `getCommonBounds` too, so this is also what makes the crop's pixels and the
 * box the server maps into the same rectangle.
 *
 * The scene is walked in z-order so the ids come out in a stable order, and
 * ids that no longer name a live element are dropped — a remote delete can
 * leave a stale id in `selectedElementIds`.
 */
export function readSelection(
  api: ExcalidrawImperativeAPI | null,
): StageSelection | null {
  if (!api) return null;
  const selected = new Set(Object.keys(api.getAppState().selectedElementIds));
  if (selected.size === 0) return null;

  const elements = api
    .getSceneElements()
    .filter((element) => selected.has(element.id));
  if (elements.length === 0) return null;

  const [minX, minY, maxX, maxY] = getCommonBounds(elements);

  return {
    elementIds: elements.map((element) => element.id),
    bounds: {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
    },
    readable: isReadableSelection(elements),
  };
}
