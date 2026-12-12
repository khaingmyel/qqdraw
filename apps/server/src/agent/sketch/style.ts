/**
 * The palette, the sizes and the small numeric helpers the sketch uses.
 *
 * Shared by every builder, so a colour name or a size means the same thing
 * wherever a primitive reads it.
 */
import type { SketchAnchor, SketchSize } from "../sketch-parse.ts";

/** Named colours, so a model asks for "blue" rather than inventing a hex. */
export const FILLS: Record<string, string> = {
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

export const STROKES: Record<string, string> = {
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

export function colour(
  value: string | undefined,
  table: Record<string, string>,
  fallback: string,
): string {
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
export const PLOT_MIN_WIDTH = 180;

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

export const FONT_SIZE: Record<SketchSize, number> = {
  small: 18,
  medium: 26,
  large: 40,
  full: 60,
};

/** How heavy a freehand stroke reads, from a pencil to a marker. */
export const STROKE_WIDTH: Record<SketchSize, number> = {
  small: 1,
  medium: 2,
  large: 3,
  full: 4,
};

export const ANCHOR_POINTS: Record<SketchAnchor, [number, number]> = {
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

export const EDGE_PAD = 10;
export const BOUNDS_PAD = 24;
export const FONT_FAMILY = 2;
export const LINE_HEIGHT = 1.25;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
