"use client";

import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { bump, removed } from "./scene";

/**
 * Tombstones a set of elements for a recognition swap, repairing whatever was
 * pointing at them.
 *
 * The removed elements are tombstoned rather than spliced out, because that is
 * what lets `Cmd+Z` bring the ink back. A label bound to a deleted container,
 * or an arrow attached to it, would otherwise survive the swap pointing at
 * nothing; the canvas's own delete action removes both, and this is the same
 * repair without pulling a second element into the selection's tombstone range.
 */
export function tombstoneAndDetach(
  elements: readonly OrderedExcalidrawElement[],
  remove: Set<string>,
  now: number,
): OrderedExcalidrawElement[] {
  return elements.map((element) => {
    if (remove.has(element.id)) return removed(element, now);

    // A label bound to a deleted container, or an arrow attached to it,
    // would otherwise survive the swap pointing at nothing. The canvas's
    // own delete action removes both; this is the same repair, without
    // pulling a second element into the selection's tombstone range.
    if (
      element.type === "text" &&
      element.containerId &&
      remove.has(element.containerId)
    ) {
      return removed(element, now);
    }

    if (element.type === "arrow") {
      const start = element.startBinding;
      const end = element.endBinding;
      const detachStart = start ? remove.has(start.elementId) : false;
      const detachEnd = end ? remove.has(end.elementId) : false;
      if (detachStart || detachEnd) {
        return {
          ...bump(element, now),
          startBinding: detachStart ? null : start,
          endBinding: detachEnd ? null : end,
        };
      }
    }

    return element;
  });
}
