"use client";

import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  BinaryFiles,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import type { GraphSpec } from "@qqdraw/shared";
import { useCallback, useRef, type MouseEvent, type RefObject } from "react";
import { findGraphAt, writeGraph } from "./graph";
import type { StageGraph } from "./types";

type StageGraphOptions = {
  apiRef: RefObject<ExcalidrawImperativeAPI | null>;
  scanLocalChanges: (
    elements: readonly OrderedExcalidrawElement[],
    files: BinaryFiles,
  ) => void;
  scheduleOverview: () => void;
};

/**
 * The graph editor's two directions: a double-click on a plot element opens the
 * editor, and a commit re-draws the element from new values.
 */
export function useStageGraph({
  apiRef,
  scanLocalChanges,
  scheduleOverview,
}: StageGraphOptions) {
  /** Graph-editor subscribers. Empty unless the editor is mounted. */
  const graphListenersRef = useRef(
    new Set<(graph: StageGraph | null) => void>(),
  );

  const subscribeGraph = useCallback(
    (listener: (graph: StageGraph | null) => void) => {
      graphListenersRef.current.add(listener);
      return () => {
        graphListenersRef.current.delete(listener);
      };
    },
    [],
  );

  const handleDoubleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const api = apiRef.current;
      if (!api) return;
      // UI chrome (toolbars, buttons) shares this subtree; only the canvas is a
      // board gesture. Without this, double-clicking a control over an artifact
      // would open the editor.
      if (!(event.target instanceof HTMLCanvasElement)) return;

      const graph = findGraphAt(api, event.clientX, event.clientY);
      if (!graph) return;

      // The canvas treats a double-click on a selected image as "crop this".
      // This is a board gesture on an artifact, so it must win.
      event.preventDefault();
      event.stopPropagation();

      for (const listener of graphListenersRef.current) listener(graph);
    },
    [apiRef],
  );

  const commitGraph = useCallback(
    (elementId: string, spec: GraphSpec) => {
      const api = apiRef.current;
      if (!api) return;

      if (!writeGraph(api, elementId, spec)) return;

      scanLocalChanges(api.getSceneElementsIncludingDeleted(), api.getFiles());
      scheduleOverview();
    },
    [apiRef, scanLocalChanges, scheduleOverview],
  );

  return {
    subscribeGraph,
    handleDoubleClick,
    commitGraph,
  };
}
