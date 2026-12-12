"use client";

import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  BinaryFiles,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import { elementSignature, type SceneElement } from "@qqdraw/shared";
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { collectMissingFiles, prepareMissingFiles } from "./files";
import { SEND_COALESCE_MS } from "./scene";
import type { StageTransport } from "./types";

type ElementSyncOptions = {
  apiRef: RefObject<ExcalidrawImperativeAPI | null>;
  transportRef: RefObject<StageTransport>;
  scheduleOverview: () => void;
};

/**
 * Outbound element sync: the diff against what the server is known to hold, the
 * coalesced batches it produces, and the image bytes those elements need.
 */
export function useElementSync({
  apiRef,
  transportRef,
  scheduleOverview,
}: ElementSyncOptions) {
  /** Element id → version signature that the server is known to have. */
  const syncedRef = useRef(new Map<string, string>());
  const sentFilesRef = useRef(new Set<string>());

  const pendingElementsRef = useRef(new Map<string, SceneElement>());
  const sendTimerRef = useRef<number | null>(null);

  const flushElementBatch = useCallback(() => {
    sendTimerRef.current = null;
    const batch = [...pendingElementsRef.current.values()];
    pendingElementsRef.current.clear();
    if (batch.length > 0) transportRef.current.sendElements(batch);
  }, [transportRef]);

  const queueElements = useCallback(
    (elements: SceneElement[]) => {
      if (elements.length === 0) return;

      for (const element of elements) {
        pendingElementsRef.current.set(element.id, element);
      }

      if (sendTimerRef.current !== null) return;
      sendTimerRef.current = window.setTimeout(
        flushElementBatch,
        SEND_COALESCE_MS,
      );
    },
    [flushElementBatch],
  );

  /**
   * Sends the files behind image elements the server has not seen.
   *
   * The bytes are shrunk on the way out: a board's images travel to every
   * joiner and are stored for as long as the board lives, so sending the
   * original paste is how a collection grows to hundreds of megabytes. A
   * cropped image is sent untouched, because Excalidraw records the crop against
   * the image's natural size and re-encoding would move the window it shows.
   */
  const sendMissingFiles = useCallback(
    async (
      elements: readonly OrderedExcalidrawElement[],
      files: BinaryFiles,
    ) => {
      const pending = collectMissingFiles(
        elements,
        files,
        sentFilesRef.current,
      );

      if (pending.length === 0) return;

      const prepared = await prepareMissingFiles(pending);

      transportRef.current.sendFiles(prepared);
    },
    [transportRef],
  );

  /**
   * Diffs the live scene against what the server is known to hold. Used on
   * every editor update, and again after every (re)connect.
   */
  const scanLocalChanges = useCallback(
    (
      elements: readonly OrderedExcalidrawElement[],
      files: BinaryFiles,
    ) => {
      const changed: SceneElement[] = [];

      for (const element of elements) {
        const signature = elementSignature(element);
        if (syncedRef.current.get(element.id) === signature) continue;

        syncedRef.current.set(element.id, signature);
        changed.push(element as unknown as SceneElement);
      }

      if (changed.length > 0) queueElements(changed);
      void sendMissingFiles(elements, files);
    },
    [queueElements, sendMissingFiles],
  );

  /**
   * Puts something this tab made onto the canvas, and tells the room about it.
   *
   * The elements go in with a null sort index on purpose: the canvas numbers them
   * from array order on insertion, which is exactly the order the builder emitted
   * them in — a note's box before the words it holds. Marking the update as
   * immediate is what makes it undoable with Ctrl+Z like anything drawn by hand.
   */
  const addElements = useCallback(
    (incoming: SceneElement[], options?: { select?: boolean }) => {
      if (incoming.length === 0) return;

      const api = apiRef.current;
      if (!api) return;

      const current = api.getSceneElementsIncludingDeleted();
      // Chrome builds plain scene shapes; the canvas's own element types add the
      // narrowed per-type fields. The builder already produced them — this is the
      // same cast `applyRemoteElements` makes for the same reason.
      const added = incoming as unknown as OrderedExcalidrawElement[];
      api.updateScene({
        elements: [...current, ...added],
        appState: options?.select
          ? {
              selectedElementIds: Object.fromEntries(
                incoming.map((element) => [element.id, true]),
              ),
            }
          : undefined,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });

      // The server has never seen these: the scene is now the truth, and the scan
      // is what makes them exist for everybody else.
      scanLocalChanges(api.getSceneElementsIncludingDeleted(), api.getFiles());
      scheduleOverview();
    },
    [apiRef, scanLocalChanges, scheduleOverview],
  );

  useEffect(() => {
    return () => {
      if (sendTimerRef.current !== null) {
        window.clearTimeout(sendTimerRef.current);
      }
    };
  }, []);

  return {
    syncedRef,
    sentFilesRef,
    scanLocalChanges,
    addElements,
  };
}
