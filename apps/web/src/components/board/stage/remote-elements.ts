"use client";

import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  boxSpread,
  type ElementBox,
  type ElementMotion,
} from "@/lib/collab/element-motion";
import { GEOMETRY_SETTLE_PX, GEOMETRY_SNAP_PX } from "./scene";

type EaseContext = {
  /** The remote winner for each id, from the packet that just arrived. */
  remoteById: Map<string, RemoteExcalidrawElement>;
  /** The elements this packet actually replaced locally. */
  won: Set<string>;
  /** False while we are dragging something ourselves. */
  canEase: boolean;
  zoom: number;
  /** The local scene before the packet, for where an element was drawn. */
  localById: Map<string, OrderedExcalidrawElement>;
  motion: ElementMotion;
};

/**
 * Rebuilds the reconciled scene with each remote winner eased from where it was
 * drawn toward where the packet puts it.
 *
 * Elements missing from the packet are left alone (they are still where we drew
 * them; dropping the motion would freeze a mid-ease element). A deletion, a
 * local winner, or an in-progress local gesture drops the motion and applies
 * the packet as it stands. Anything between `GEOMETRY_SETTLE_PX` and
 * `GEOMETRY_SNAP_PX` is tracked and published at its current position, so the
 * frame loop walks it to the target and it never teleports on a packet
 * boundary.
 */
export function easeRemoteElements(
  next: readonly OrderedExcalidrawElement[],
  {
    remoteById,
    won,
    canEase,
    zoom,
    localById,
    motion,
  }: EaseContext,
): OrderedExcalidrawElement[] {
  return next.map((element) => {
    // A deletion ends any animation.
    if (element.isDeleted) {
      motion.drop(element.id);
      return element;
    }

    const remoteElement = remoteById.get(element.id);

    // Peers send only what changed, so an element missing from this packet is
    // one that is still where we drew it. If it is mid-ease, leave it alone:
    // dropping the motion here would freeze it at an intermediate position.
    if (!remoteElement) return element;

    // The local copy won the reconcile (it is newer), so there is nothing to
    // animate toward — animating would briefly undo the local edit on screen.
    if (!won.has(element.id)) {
      motion.drop(element.id);
      return element;
    }

    // While we are dragging something ourselves the remote copy would fight
    // the local gesture, so apply the packet as it stands.
    if (!canEase) {
      motion.drop(element.id);
      return element;
    }

    const target: ElementBox = {
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
    };

    const localElement = localById.get(element.id);
    const current =
      motion.currentOf(element.id) ??
      (localElement
        ? {
            x: localElement.x,
            y: localElement.y,
            width: localElement.width,
            height: localElement.height,
          }
        : target);

    const spread = boxSpread(current, target) * zoom;
    if (spread > GEOMETRY_SNAP_PX || spread <= GEOMETRY_SETTLE_PX) {
      motion.drop(element.id);
      return element;
    }

    motion.track(element.id, current, target);

    // Publish what has been drawn so far; the frame loop walks it to the
    // target, so the element never teleports on a packet boundary.
    return {
      ...element,
      x: current.x,
      y: current.y,
      width: current.width,
      height: current.height,
    } as typeof element;
  });
}
