import type { SceneElement } from "@qqdraw/shared";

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
 * Drops elements the canvas cannot render.
 *
 * Dropped rather than tombstoned: the room is an in-memory view, and a flush
 * writes that view back, so the next save is also the cleanup. Nothing is lost
 * that could have been drawn.
 */
export function renderableElements(
  elements: readonly SceneElement[],
): SceneElement[] {
  return elements.filter(isRenderable);
}
