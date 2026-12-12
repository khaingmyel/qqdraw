/**
 * The reservation drawn before a sketch starts.
 *
 * Same purpose as a diagram region's frame: the person sees where the agent is
 * about to work before anything lands there, and can more easily undo one
 * request without touching the rest of the board.
 */
import type { SceneElement } from "@qqdraw/shared";
import { frameIdFor, frameIndexFor } from "../build.ts";
import { element } from "./element.ts";
import type { Rect } from "./types.ts";

export function sketchFrame(
  bounds: Rect,
  options: {
    requestId: string;
    by: string;
    title?: string;
    workerId?: string;
    now?: number;
  },
): SceneElement {
  const workerId = options.workerId ?? "sketch";

  return {
    ...element({
      id: frameIdFor(options.requestId, workerId),
      type: "frame",
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      strokeColor: "#adb5bd",
      frameId: null,
      customData: {
        qqdraw: {
          agent: { requestId: options.requestId, workerId, by: options.by },
        },
      },
      now: options.now ?? Date.now(),
    }),
    index: frameIndexFor(options.requestId, workerId),
    name: options.title ?? "Sketch",
  };
}
