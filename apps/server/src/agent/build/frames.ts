import type { SceneElement } from "@qqdraw/shared";
import { element } from "./elements.ts";
import { frameIdFor, frameIndexFor } from "./indices.ts";
import { FRAME_STROKE } from "./style.ts";
import type { BuildOptions } from "./types.ts";

/**
 * The frame a region owns, on its own.
 *
 * The supervisor draws every frame before any worker starts, so a person
 * watching knows where the agents are about to work instead of seeing a diagram
 * appear in a place they were using.
 */
export function buildFrame(
  layout: { title: string; width: number; height: number },
  options: BuildOptions,
): SceneElement {
  const now = options.now ?? Date.now();
  const { requestId, workerId, by, originX, originY } = options;

  return {
    ...element({
      id: frameIdFor(requestId, options.regionId ?? workerId),
      type: "frame",
      x: originX,
      y: originY,
      width: layout.width,
      height: layout.height,
      strokeColor: FRAME_STROKE,
      frameId: null,
      customData: { qqdraw: { agent: { requestId, workerId, by } } },
      now,
    }),
    // The same key the contents builder numbers after, whichever call made this
    // frame.
    index: frameIndexFor(requestId, options.regionId ?? workerId),
    name: layout.title,
  };
}
