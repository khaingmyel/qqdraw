import type { PolygonVertex, SceneBox } from "./artifact";

/**
 * Turning a recognised polygon back into geometry.
 *
 * The model answers in normalised coordinates; everything a person sees is in
 * scene coordinates and in degrees or directions. These helpers are the small
 * arithmetic between the two, kept pure so they can be checked without a
 * renderer and reused by any builder that draws a polygon.
 */

export type Point = { x: number; y: number };

/** Maps normalised vertices into the selection box, in scene coordinates. */
export function toScenePoints(
  vertices: readonly PolygonVertex[],
  box: SceneBox,
): Point[] {
  return vertices.map((vertex) => ({
    x: box.x + vertex.x * box.width,
    y: box.y + vertex.y * box.height,
  }));
}

/**
 * Interior angle at each vertex, in degrees, in the same order as the points.
 * Uses the two neighbouring edges, so winding does not matter. Degenerate
 * triangles (zero-length edges) yield 0.
 */
export function polygonAngles(points: readonly Point[]): number[] {
  if (points.length < 3) return new Array<number>(points.length).fill(0);

  return points.map((_, index) => angleAt(points, index));
}

/**
 * Whether the points are a 4-point axis-aligned rectangle (within a small
 * tolerance), which the builder draws as a real rectangle rather than a
 * polyline.
 *
 * An edge counts as horizontal/vertical when its shorter delta is at most 2% of
 * its longer one. The tolerance is relative on purpose: a big rectangle drawn by
 * hand is allowed a bigger wobble than a small one.
 */
export function isAxisAlignedQuad(points: readonly Point[]): boolean {
  if (points.length !== 4) return false;

  for (let index = 0; index < 4; index += 1) {
    const start = points[index]!;
    const end = points[(index + 1) % 4]!;

    const dx = Math.abs(end.x - start.x);
    const dy = Math.abs(end.y - start.y);
    const longer = Math.max(dx, dy);
    const shorter = Math.min(dx, dy);

    // Two points in the same place are not an edge, so the shape is not a
    // rectangle however the other three sides look.
    if (longer === 0) return false;
    if (shorter > longer * 0.02) return false;
  }

  return true;
}

/** A vertex's outward direction from the centroid, as a unit vector. */
export function outwardNormal(
  points: readonly Point[],
  index: number,
): Point {
  const vertex = points[index];
  if (!vertex || points.length === 0) return { x: 0, y: 0 };

  let sumX = 0;
  let sumY = 0;
  for (const point of points) {
    sumX += point.x;
    sumY += point.y;
  }

  const dx = vertex.x - sumX / points.length;
  const dy = vertex.y - sumY / points.length;
  const length = Math.hypot(dx, dy);

  // A vertex sitting on the centroid has no outward direction to give.
  if (length === 0) return { x: 0, y: 0 };

  return { x: dx / length, y: dy / length };
}

function angleAt(points: readonly Point[], index: number): number {
  const count = points.length;
  const current = points[index]!;
  const previous = points[(index - 1 + count) % count]!;
  const next = points[(index + 1) % count]!;

  const ax = previous.x - current.x;
  const ay = previous.y - current.y;
  const bx = next.x - current.x;
  const by = next.y - current.y;

  const aLength = Math.hypot(ax, ay);
  const bLength = Math.hypot(bx, by);
  if (aLength === 0 || bLength === 0) return 0;

  const cosine = (ax * bx + ay * by) / (aLength * bLength);
  // A right angle computed from floats can sit a hair past ±1; `acos` would
  // then hand back NaN for a perfectly good square.
  const clamped = Math.min(1, Math.max(-1, cosine));

  return (Math.acos(clamped) * 180) / Math.PI;
}
