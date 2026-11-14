import type { SceneElement } from "./scene";

/**
 * The board read as a list of its sections.
 *
 * A frame is the only thing on a canvas that already means "a region": people
 * group work into them, and the agent draws one per region of a request and
 * gives it the title it was asked for. So the outline is not a new concept
 * invented for a panel — it is the board's own structure, read back.
 *
 * Pure and element-shaped rather than canvas-shaped, so it can be tested without
 * a renderer, and so the same reading works on a snapshot the server holds.
 */

export type OutlineEntry = {
  id: string;
  /** The frame's title, as drawn on its header bar. */
  name: string;
  /** Scene coordinates, so a click can centre the viewport on it. */
  bounds: { x: number; y: number; width: number; height: number };
  /** Non-deleted elements inside it. Zero is legitimate: an empty reserved region. */
  elementCount: number;
};

/**
 * Frames worth listing, top to bottom and then left to right.
 *
 * Unnamed frames are skipped: an untitled frame is a rubber band someone dragged
 * to move things, not a section anyone can name, and a list of those is noise.
 * Degenerate frames are skipped for the same reason — a zero-height frame cannot
 * be looked at.
 *
 * Order is reading order rather than creation order, because the panel is a
 * table of contents: the second heading on the page is the one lower down, not
 * whichever was drawn later. A row of frames at the same height is read left to
 * right, so frames that sit in one band keep the order they were laid out in.
 */
export function frameOutline(
  elements: readonly SceneElement[],
): OutlineEntry[] {
  const children = new Map<string, number>();
  const frames: OutlineEntry[] = [];

  for (const element of elements) {
    if (element.isDeleted) continue;

    const frameId = element.frameId;
    if (typeof frameId === "string" && frameId.length > 0) {
      children.set(frameId, (children.get(frameId) ?? 0) + 1);
    }

    if (element.type !== "frame") continue;

    const name = typeof element.name === "string" ? element.name.trim() : "";
    if (name.length === 0) continue;

    const x = Number(element.x);
    const y = Number(element.y);
    const width = Number(element.width);
    const height = Number(element.height);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (!(width > 0) || !(height > 0)) continue;

    frames.push({ id: element.id, name, bounds: { x, y, width, height }, elementCount: 0 });
  }

  for (const frame of frames) {
    frame.elementCount = children.get(frame.id) ?? 0;
  }

  // A frame's y is its header, and a band of frames rarely agrees to the pixel;
  // a few units of slack is what keeps a hand-nudged row from being read as a
  // staircase. Then left to right, then by name so the order is stable.
  const BAND = 8;

  return frames.sort((first, second) => {
    if (Math.abs(first.bounds.y - second.bounds.y) > BAND) {
      return first.bounds.y - second.bounds.y;
    }
    if (first.bounds.x !== second.bounds.x) {
      return first.bounds.x - second.bounds.x;
    }
    return first.name.localeCompare(second.name);
  });
}
