"use client";

import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { ElementMotion, type ElementBox } from "@/lib/collab/element-motion";

type ElementMotionOptions = {
  apiRef: RefObject<ExcalidrawImperativeAPI | null>;
};

/**
 * Remote element smoothing, wired to the canvas.
 *
 * Element smoothing lives outside React: it mutates per-frame state only, so
 * it is created on first use rather than during render.
 */
export function useElementMotion({ apiRef }: ElementMotionOptions) {
  /**
   * Writes animated geometry into the scene. Element identity and version are
   * untouched, so this is invisible to the sync diff and can never be mistaken
   * for a local edit.
   */
  const paintEased = useCallback(
    (eased: Map<string, ElementBox>) => {
      const api = apiRef.current;
      if (!api) return;

      let changed = false;
      const next = api.getSceneElementsIncludingDeleted().map((element) => {
        const box = eased.get(element.id);
        if (!box) return element;

        if (
          element.x === box.x &&
          element.y === box.y &&
          element.width === box.width &&
          element.height === box.height
        ) {
          return element;
        }

        changed = true;
        return {
          ...element,
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
        } as typeof element;
      });

      if (!changed) return;

      api.updateScene({
        elements: next,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },
    [apiRef],
  );

  const motionRef = useRef<ElementMotion | null>(null);

  /**
   * Element smoothing lives outside React: it mutates per-frame state only, so
   * it is created on first use rather than during render.
   */
  const getMotion = useCallback((): ElementMotion => {
    if (!motionRef.current) motionRef.current = new ElementMotion(paintEased);
    return motionRef.current;
  }, [paintEased]);

  useEffect(() => {
    return () => {
      motionRef.current?.clear();
    };
  }, []);

  return { getMotion };
}
