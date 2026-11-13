/**
 * Structural element type. The server never needs the full Excalidraw element
 * type — only the fields that drive last-write-wins reconciliation.
 */
export type SceneElement = {
  id: string;
  type: string;
  version: number;
  versionNonce: number;
  index?: string | null;
  isDeleted?: boolean;
} & Record<string, unknown>;

export type SceneFile = {
  id: string;
  mimeType: string;
  dataURL: string;
  created: number;
  version?: number;
};

export type ElementSignature = `${number}:${number}`;

export function elementSignature(element: {
  version: number;
  versionNonce: number;
}): ElementSignature {
  return `${element.version}:${element.versionNonce}`;
}

/**
 * Mirrors Excalidraw's own `reconcileElements` rule: highest `version` wins,
 * ties are broken by the *lowest* `versionNonce`. Returns a positive number
 * when `a` is newer than `b`.
 */
export function compareElementVersions(
  a: Pick<SceneElement, "version" | "versionNonce">,
  b: Pick<SceneElement, "version" | "versionNonce">,
): number {
  if (a.version !== b.version) return a.version - b.version;
  return b.versionNonce - a.versionNonce;
}

/**
 * Applies a patch to an authoritative element map and reports both outcomes:
 * the elements that won (to broadcast to everyone else) and the authoritative
 * versions that beat an incoming element (to send back to the author, so their
 * optimistic local edit converges instead of silently diverging).
 */
export type MergeResult = {
  accepted: SceneElement[];
  rejected: SceneElement[];
};

export function mergeElements(
  state: Map<string, SceneElement>,
  incoming: readonly SceneElement[],
): MergeResult {
  const accepted: SceneElement[] = [];
  const rejected: SceneElement[] = [];

  for (const element of incoming) {
    const existing = state.get(element.id);

    if (!existing || compareElementVersions(element, existing) > 0) {
      state.set(element.id, element);
      accepted.push(element);
      continue;
    }

    if (elementSignature(existing) !== elementSignature(element)) {
      rejected.push(existing);
    }
  }

  return { accepted, rejected };
}

/**
 * Fractional indices are lexicographically sortable by design, which is what
 * Excalidraw uses to order elements (and z-order) in a scene.
 */
export function sortByFractionalIndex(
  elements: readonly SceneElement[],
): SceneElement[] {
  return elements.slice().sort((a, b) => {
    const aIndex = a.index;
    const bIndex = b.index;
    if (aIndex === bIndex) return 0;
    if (aIndex == null) return 1;
    if (bIndex == null) return -1;
    return aIndex < bIndex ? -1 : 1;
  });
}

/**
 * The element types whose geometry lives in `points`.
 *
 * These are the only ones where a stored shape can be structurally wrong in a
 * way that throws in the renderer rather than merely looking odd.
 */
export const LINEAR_ELEMENT_TYPES = ["line", "arrow", "freedraw"] as const;

export type PointPair = [number, number];

export function isLinearElement(value: { type?: unknown }): boolean {
  return (LINEAR_ELEMENT_TYPES as readonly unknown[]).includes(value.type);
}

/**
 * One point of a linear element, read from either stored representation.
 *
 * The canvas stores `[x, y]` pairs and destructures them positionally —
 * `points.map(([x, y]) => ...)`. A hand-built element that writes `{x, y}`
 * instead is not a cosmetic difference: the destructuring throws
 * "object is not iterable", and because bounds are computed for the whole scene
 * at once, one such element takes *every* frame down, not just itself.
 *
 * Accepting both here is deliberate. Reading is what lets a bad board be
 * repaired rather than emptied.
 */
export function readPoint(value: unknown): PointPair | null {
  if (Array.isArray(value)) {
    const x = Number(value[0]);
    const y = Number(value[1]);
    return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
  }

  if (value && typeof value === "object") {
    const { x, y } = value as { x?: unknown; y?: unknown };
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) return [nx, ny];
  }

  return null;
}

/**
 * A linear element's points, in the form the canvas reads — or `null` when they
 * cannot be read at all, which is the one case where the element must go.
 *
 * Two points is the floor: a one-point line has no direction, no bounds and
 * nothing to draw, and Excalidraw never writes one.
 */
export function normaliseLinearPoints(points: unknown): PointPair[] | null {
  if (!Array.isArray(points) || points.length < 2) return null;

  const pairs: PointPair[] = [];
  for (const entry of points) {
    const pair = readPoint(entry);
    if (!pair) return null;
    pairs.push(pair);
  }
  return pairs;
}
