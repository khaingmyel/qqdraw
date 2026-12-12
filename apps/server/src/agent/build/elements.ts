import {
  isLinearElement,
  normaliseLinearPoints,
  type SceneElement,
} from "@qqdraw/shared";
import type { RoutePoint } from "../layout.ts";
import { hash } from "./indices.ts";
import {
  FONT_FAMILY,
  LINE_HEIGHT,
  NODE_FONT_SIZE,
  TRANSPARENT,
  type NodeStyle,
} from "./style.ts";

export type ElementBase = {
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
  frameId: string | null;
  customData: Record<string, unknown>;
  now: number;
};

export function element(base: ElementBase): SceneElement {
  return {
    id: base.id,
    type: base.type,
    x: base.x,
    y: base.y,
    width: base.width,
    height: base.height,
    angle: 0,
    strokeColor: base.strokeColor,
    backgroundColor: base.backgroundColor ?? TRANSPARENT,
    fillStyle: "solid",
    strokeWidth: base.strokeWidth ?? 2,
    strokeStyle: base.strokeStyle ?? "solid",
    // Clean lines rather than the default sketchiness: this is a document, not
    // a whiteboard doodle.
    roughness: 0,
    opacity: 100,
    roundness: base.roundness ?? null,
    seed: hash(base.id),
    version: 1,
    versionNonce: hash(`${base.id}:nonce`),
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: base.frameId,
    boundElements: null,
    updated: base.now,
    link: null,
    locked: false,
    customData: base.customData,
  };
}

export type ElementExtent = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * The rectangle an element actually paints.
 *
 * A linear element's extent is its points, not `x` to `x + width`: its origin is
 * the first point, so a stroke that runs up or left sits outside that rectangle.
 * Frames are sized from these extents and the canvas clips a frame's children,
 * so getting this wrong cuts a shape off rather than merely mis-sizing a box.
 */
export function elementExtent(item: SceneElement): ElementExtent | null {
  const x = Number(item.x);
  const y = Number(item.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  const points = isLinearElement(item)
    ? normaliseLinearPoints(item.points)
    : null;
  if (points !== null) {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const [px, py] of points) {
      minX = Math.min(minX, x + px);
      maxX = Math.max(maxX, x + px);
      minY = Math.min(minY, y + py);
      maxY = Math.max(maxY, y + py);
    }

    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  const width = Number(item.width);
  const height = Number(item.height);

  return {
    x,
    y,
    width: Number.isFinite(width) ? Math.abs(width) : 0,
    height: Number.isFinite(height) ? Math.abs(height) : 0,
  };
}

/** The union of what a set of elements paints, or `null` when none of them say. */
export function elementsExtent(
  elements: readonly SceneElement[],
): ElementExtent | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const item of elements) {
    const extent = elementExtent(item);
    if (extent === null) continue;

    minX = Math.min(minX, extent.x);
    minY = Math.min(minY, extent.y);
    maxX = Math.max(maxX, extent.x + extent.width);
    maxY = Math.max(maxY, extent.y + extent.height);
  }

  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function roundedOrNull(style: NodeStyle): { type: number } | null {
  // 3 is Excalidraw's adaptive radius, the one its own rounded rectangles use.
  return style.rounded ? { type: 3 } : null;
}

/**
 * Where an arrow's words sit: the middle of its longest segment.
 *
 * The middle of the whole path can land on a corner, where a label reads as if
 * it belongs to neither line. The longest segment is the one that carries the
 * edge, so its midpoint is where a reader looks.
 */
export function labelAnchor(route: readonly RoutePoint[]): RoutePoint {
  let anchor: RoutePoint = route[0] ?? { x: 0, y: 0 };
  let longest = -1;

  for (let index = 0; index + 1 < route.length; index++) {
    const from = route[index]!;
    const to = route[index + 1]!;
    const length = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
    if (length > longest) {
      longest = length;
      anchor = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    }
  }

  return anchor;
}

export function wrappedLines(label: string, width: number): number {
  const perLine = Math.max(1, Math.floor(width / (NODE_FONT_SIZE * 0.55)));
  // Hard breaks count as lines of their own, so an entity's attribute list is not
  // measured as one long line and centred in a box too short to hold it.
  return label
    .split("\n")
    .reduce(
      (total, line) => total + Math.max(1, Math.ceil(line.length / perLine)),
      0,
    );
}

export type TextInput = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fontSize: number;
  align: "left" | "center";
  /** The shape the words sit in, or null for words that stand on their own. */
  containerId: string | null;
  strokeColor: string;
};

/**
 * A text element, bound or free.
 *
 * The two differ by one field: a container makes the words part of a shape and
 * the shape part of the words, while a free label is a caption. `autoResize`
 * follows from that — a bound label that is allowed to resize would drag its box
 * out of shape the moment someone edits the words.
 */
export function textElement(
  input: TextInput,
  frameId: string | null,
  customData: Record<string, unknown>,
  now: number,
): SceneElement {
  return {
    ...element({
      id: input.id,
      type: "text",
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      strokeColor: input.strokeColor,
      frameId,
      customData,
      now,
    }),
    fontSize: input.fontSize,
    fontFamily: FONT_FAMILY,
    text: input.text,
    originalText: input.text,
    textAlign: input.align,
    verticalAlign: input.containerId ? "middle" : "top",
    containerId: input.containerId,
    autoResize: input.containerId === null,
    lineHeight: LINE_HEIGHT,
  };
}

export type Bound = { id: string; type: "arrow" | "text" };
