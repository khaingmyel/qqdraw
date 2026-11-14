/**
 * Geometry for the board minimap.
 *
 * The minimap is chrome, not canvas: it is built from the imperative API's
 * getters (scene elements + appState) and never from fork internals, so it stays
 * a consumer of the public surface. Everything here is pure — no React, no DOM —
 * because the map/screen transform is the part that is easy to get subtly wrong,
 * and the component should only be drawing.
 */

import type { OutlineEntry } from "@qqdraw/shared";

export type BoardBox = { x: number; y: number; width: number; height: number };

export type OverviewElement = BoardBox & { id: string };

export type BoardOverview = {
  /** Every element on the board, reduced to its bounding box. */
  elements: OverviewElement[];
  /** Bounding box of all of them, or the viewport when the board is empty. */
  content: BoardBox;
  /** The scene rectangle the viewport is currently showing. */
  visible: BoardBox;
  /**
   * The board's frames, in reading order: the same reading the outline panel
   * lists and the agent's regions are drawn into.
   *
   * Carried here rather than read separately because the scene is already being
   * walked for the minimap, and a second subscription that walked it again would
   * only cost the same scan twice.
   */
  frames: OutlineEntry[];
};

/** The smallest box containing both. */
export function unionBox(a: BoardBox, b: BoardBox): BoardBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/**
 * Grows a box by a fraction of its larger side. Padding by a fraction of the
 * *larger* side keeps the margin visually even: a fraction of each axis would
 * look tighter on the short one.
 */
export function padBox(box: BoardBox, fraction: number): BoardBox {
  const pad = Math.max(box.width, box.height) * fraction;
  return {
    x: box.x - pad,
    y: box.y - pad,
    width: box.width + pad * 2,
    height: box.height + pad * 2,
  };
}

export type MapTransform = {
  /** Map pixels per scene unit. */
  scale: number;
  /** Where the world box's origin lands in the map. */
  offsetX: number;
  offsetY: number;
};

/**
 * Fits `world` inside a `width × height` map without distorting it, centring the
 * leftover space. A single element and a board spread over 20 000 units both end
 * up the same size on screen, which is the point of a minimap.
 */
export function fitBox(
  world: BoardBox,
  width: number,
  height: number,
): MapTransform {
  const scale = Math.min(
    width / Math.max(1, world.width),
    height / Math.max(1, world.height),
  );
  return {
    scale,
    offsetX: (width - world.width * scale) / 2,
    offsetY: (height - world.height * scale) / 2,
  };
}

/** Scene box → map box. */
export function toMapBox(
  box: BoardBox,
  world: BoardBox,
  transform: MapTransform,
): BoardBox {
  return {
    x: (box.x - world.x) * transform.scale + transform.offsetX,
    y: (box.y - world.y) * transform.scale + transform.offsetY,
    width: box.width * transform.scale,
    height: box.height * transform.scale,
  };
}

/** A point on the map → the scene point under it. */
export function toScenePoint(
  mapX: number,
  mapY: number,
  world: BoardBox,
  transform: MapTransform,
): { x: number; y: number } {
  return {
    x: (mapX - transform.offsetX) / transform.scale + world.x,
    y: (mapY - transform.offsetY) / transform.scale + world.y,
  };
}
