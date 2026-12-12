"use client";

import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  BinaryFiles,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import type { SceneElement, SceneFile } from "@qqdraw/shared";
import { useCallback, useRef, type RefObject } from "react";
import { cropSelection as cropSelectionFromApi } from "./crop";
import { tombstoneAndDetach } from "./edits";
import { toBinaryFile } from "./media";
import { sameSelection } from "./scene";
import { readSelection as readSelectionFromApi } from "./selection";
import type { StageSelection } from "./types";

type SelectionOptions = {
  apiRef: RefObject<ExcalidrawImperativeAPI | null>;
  scanLocalChanges: (
    elements: readonly OrderedExcalidrawElement[],
    files: BinaryFiles,
  ) => void;
  scheduleOverview: () => void;
};

/**
 * The selection surface: what is selected, the crop recognition reads, and the
 * swap that replaces recognised strokes. Everything is derived from the canvas
 * rather than kept as a second source of truth.
 */
export function useStageSelection({
  apiRef,
  scanLocalChanges,
  scheduleOverview,
}: SelectionOptions) {
  /** Selection-action subscribers. Empty unless a selection surface is mounted. */
  const selectionListenersRef = useRef(
    new Set<(selection: StageSelection | null) => void>(),
  );
  /**
   * The selection every subscriber has last been told about, so a change that
   * only moved the pointer or an unrelated element does not wake them.
   */
  const selectionSnapshotRef = useRef<StageSelection | null>(null);

  const readSelection = useCallback(
    (): StageSelection | null => readSelectionFromApi(apiRef.current),
    [apiRef],
  );

  /**
   * Tells the selection surface what is selected, but only when it changed.
   * `onChange` fires for every frame of a drag, so the comparison — not the
   * caller — is what keeps this from being a per-pointer-move render.
   */
  const publishSelection = useCallback(() => {
    const listeners = selectionListenersRef.current;
    if (listeners.size === 0) return;

    const next = readSelection();
    if (sameSelection(next, selectionSnapshotRef.current)) return;

    selectionSnapshotRef.current = next;
    for (const listener of listeners) listener(next);
  }, [readSelection]);

  const subscribeSelection = useCallback(
    (listener: (selection: StageSelection | null) => void) => {
      selectionListenersRef.current.add(listener);
      const current = readSelection();
      selectionSnapshotRef.current = current;
      listener(current);

      return () => {
        selectionListenersRef.current.delete(listener);
      };
    },
    [readSelection],
  );

  const cropSelection = useCallback(async () => {
    const api = apiRef.current;
    if (!api) return null;

    const selection = readSelection();
    if (!selection?.readable) return null;
    if (selection.bounds.width < 2 || selection.bounds.height < 2) return null;

    return cropSelectionFromApi(api, selection);
  }, [apiRef, readSelection]);

  /**
   * Swaps the source strokes for recognised elements, in one edit.
   *
   * The removed elements are tombstoned rather than spliced out, because that is
   * what lets `Cmd+Z` bring the ink back, and the update is captured so the undo
   * stack sees one step. The scan afterwards is the same one `addElements` makes:
   * it is what carries the swap to the rest of the room as an ordinary edit.
   *
   * `files` carry the bytes an equation's SVG image needs. They are installed
   * before the elements land, but deliberately not added to `sentFilesRef`: the
   * scan below must still find them unsent and carry them to the room.
   */
  const replaceElements = useCallback(
    (removeIds: string[], add: SceneElement[], files?: SceneFile[]) => {
      const api = apiRef.current;
      if (!api) return;

      const remove = new Set(removeIds);
      const now = Date.now();

      const elements = tombstoneAndDetach(
        api.getSceneElementsIncludingDeleted(),
        remove,
        now,
      );

      // The builder already produced canvas-ready shapes — the same cast
      // `addElements` makes for the same reason.
      const added = add as unknown as OrderedExcalidrawElement[];

      // An equation's image element is nothing without its SVG bytes. Install
      // them first so the canvas never paints a broken image; the scan below
      // still sends them because they are not yet in `sentFilesRef`.
      if (files && files.length > 0) {
        api.addFiles(files.map(toBinaryFile));
      }

      api.updateScene({
        elements: [...elements, ...added],
        appState: { selectedElementIds: {} },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });

      scanLocalChanges(api.getSceneElementsIncludingDeleted(), api.getFiles());
      scheduleOverview();

      // The source strokes are gone, so the selection is now empty. `onChange`
      // may or may not arrive for an imperative update, and the surface would
      // otherwise keep offering to clean up elements that no longer exist.
      publishSelection();
    },
    [
      apiRef,
      scanLocalChanges,
      scheduleOverview,
      publishSelection,
    ],
  );

  return {
    readSelection,
    publishSelection,
    subscribeSelection,
    cropSelection,
    replaceElements,
  };
}
