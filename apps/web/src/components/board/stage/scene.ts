import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  MAX_RECOGNITION_SOURCE_ELEMENTS,
  POINTER_TOOLS,
  type PointerTool,
} from "@qqdraw/shared";
import type { StageSelection } from "./types";

/**
 * Scene-level constants and pure element helpers.
 *
 * No React and no Excalidraw runtime: just the arithmetic the stage leans on —
 * coalescing windows, the geometry-follow thresholds, and the version bumps a
 * local edit has to carry to win a merge.
 */

/**
 * Canvas surface and default ink, authored for a *light* canvas in both modes:
 * Excalidraw renders Carbon Dark by inverting the canvas with
 * `invert(93%) hue-rotate(180deg)`, not by drawing dark scene colours. A dark
 * `viewBackgroundColor` here would therefore come out light on screen.
 *
 * 0.93 - 0.86 * 1.0 = 0.07, so white lands at roughly #121212 once inverted,
 * which is the closest the filter can get to the design system's #0C0C0D.
 */
export const SCENE_BACKGROUND = { light: "#f5f5f3", dark: "#ffffff" } as const;
export const SCENE_INK = "#111111";

export const SEND_COALESCE_MS = 40;
/**
 * Presence coalesces onto a frame, but a hidden tab never gets one. This is how
 * long a collaborator update may wait for a frame before it is applied anyway.
 */
export const FLUSH_FALLBACK_MS = 120;

/** A jump this far is a teleport (or a drag we lost track of), not motion. */
export const GEOMETRY_SNAP_PX = 240;
/** Close enough that the element counts as arrived. */
export const GEOMETRY_SETTLE_PX = 0.5;

/**
 * What recognition may read: strokes only. A selected text element, shape or
 * image would be destroyed by the swap and could not be regenerated from a
 * photograph of itself, so it makes the whole selection unreadable instead.
 * The ceiling is the shared one, because the route enforces it too.
 */
export function isReadableSelection(
  elements: readonly { type: string }[],
): boolean {
  return (
    elements.length > 0 &&
    elements.length <= MAX_RECOGNITION_SOURCE_ELEMENTS &&
    elements.every(
      (element) => element.type === "freedraw" || element.type === "line",
    )
  );
}

/** The parts a consumer draws: which strokes, where they are, and readability. */
export function sameSelection(
  a: StageSelection | null,
  b: StageSelection | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;

  return (
    a.readable === b.readable &&
    a.bounds.x === b.bounds.x &&
    a.bounds.y === b.bounds.y &&
    a.bounds.width === b.bounds.width &&
    a.bounds.height === b.bounds.height &&
    a.elementIds.length === b.elementIds.length &&
    a.elementIds.every((id, index) => id === b.elementIds[index])
  );
}

/**
 * A newer version of an element, with the nonce that lets a merge pick it.
 *
 * The swap is a local edit, so it has to look like one: a bumped version and a
 * fresh nonce are what make the tombstone win over the copy the server holds
 * and what let undo re-create the stroke as a newer element rather than replay
 * an old one.
 */
export function bump(
  element: OrderedExcalidrawElement,
  now: number,
): OrderedExcalidrawElement {
  return {
    ...element,
    version: element.version + 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: now,
  };
}

/** A tombstone: the element stays in the scene so undo can bring it back. */
export function removed(
  element: OrderedExcalidrawElement,
  now: number,
): OrderedExcalidrawElement {
  return { ...bump(element, now), isDeleted: true };
}

/**
 * Presence can only carry a tool the other side knows how to draw. Anything
 * else (a newer tool than the peer's build) degrades to plain pointing.
 */
export function pointerToolFor(type: string): PointerTool {
  return (POINTER_TOOLS as readonly string[]).includes(type)
    ? (type as PointerTool)
    : "selection";
}
