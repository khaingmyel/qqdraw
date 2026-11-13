import {
  isLinearElement,
  normaliseLinearPoints,
  type SceneElement,
} from "@qqdraw/shared";

/**
 * The element types the canvas can actually draw.
 *
 * The renderer throws on an unknown type, and one bad element takes the whole
 * board down with it — not just its own frame. So this is enforced at the door,
 * on the way in: a stored scene, an agent batch and a person's edit all pass
 * through `renderableElements` before the room holds them.
 *
 * This exists because a planner guessed at a `triangle`. Excalidraw has no
 * triangle primitive — `triangle` is only an arrowhead — and the guess reached
 * the canvas, where `renderElement` threw on every frame and the board stopped
 * drawing. A vocabulary mistake should cost one element, not the board.
 */
const RENDERABLE: ReadonlySet<string> = new Set([
  // Shapes
  "rectangle",
  "diamond",
  "ellipse",
  // Linear and freehand
  "line",
  "arrow",
  "freedraw",
  // Everything else Excalidraw can persist
  "text",
  "image",
  "frame",
  "magicframe",
  "iframe",
  "embeddable",
]);

export function isRenderable(element: SceneElement): boolean {
  return RENDERABLE.has(String(element.type));
}

/**
 * A linear element whose points are in the form the canvas reads.
 *
 * Returns the element unchanged when it is already right — the common case, and
 * it matters because the room compares by identity when it merges.
 *
 * A repair bumps the version, which is not cosmetic: a tab that already holds the
 * broken copy holds it at the *same* version, and reconciliation keeps the local
 * element when neither side is strictly newer. Without the bump, the repair would
 * lose to the very copy it is meant to replace, and the crash would come back on
 * the next reconnect. The bump is what makes the repaired shape win everywhere.
 *
 * It is also self-extinguishing: once stored as pairs the element no longer needs
 * repairing, so the version does not creep on every load.
 *
 * `null` means unreadable, and the element is dropped. That is the honest
 * outcome: a line with no usable geometry is not something a person can be shown
 * or edit.
 *
 * `lastCommittedPoint` is dropped rather than repaired: it only exists while a
 * stroke is being drawn, and a stored one is stale by definition.
 */
function readableLinear(element: SceneElement): SceneElement | null {
  const points = normaliseLinearPoints(element.points);
  if (!points) return null;

  const alreadyPairs =
    Array.isArray(element.points) &&
    element.points.every((point: unknown) => Array.isArray(point));

  if (alreadyPairs) return element;

  const version = Number(element.version);

  return {
    ...element,
    points,
    lastCommittedPoint: null,
    version: Number.isFinite(version) ? version + 1 : 1,
  };
}

/**
 * Drops elements the canvas cannot render, and repairs the geometry of the ones
 * it can.
 *
 * Dropped rather than tombstoned: the room is an in-memory view, and a flush
 * writes that view back, so the next save is also the cleanup. Nothing is lost
 * that could have been drawn.
 *
 * The repair exists because the same accident happens to *structure* rather than
 * to vocabulary. A connector built with `points: [{x, y}, {x, y}]` instead of
 * `[[x, y], [x, y]]` passes every type check and then throws
 * "object is not iterable" while the canvas computes scene bounds — on load,
 * before a single frame is painted, for every client in the room. Reading both
 * forms here is what turns that from a dead board into a board with a working
 * arrow on it.
 */
export function renderableElements(
  elements: readonly SceneElement[],
): SceneElement[] {
  const accepted: SceneElement[] = [];

  for (const element of elements) {
    if (!isRenderable(element)) continue;

    if (!isLinearElement(element)) {
      accepted.push(element);
      continue;
    }

    const readable = readableLinear(element);
    if (readable) accepted.push(readable);
  }

  return accepted;
}
