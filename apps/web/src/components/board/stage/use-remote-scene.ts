"use client";

import { CaptureUpdateAction, reconcileElements } from "@excalidraw/excalidraw";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  elementSignature,
  type SceneElement,
  type SceneFile,
} from "@qqdraw/shared";
import { useCallback, useRef, type RefObject } from "react";
import type { ElementMotion } from "@/lib/collab/element-motion";
import { toBinaryFile } from "./media";
import { easeRemoteElements } from "./remote-elements";

type RemoteSceneOptions = {
  apiRef: RefObject<ExcalidrawImperativeAPI | null>;
  syncedRef: RefObject<Map<string, string>>;
  getMotion: () => ElementMotion;
  scheduleOverview: () => void;
};

/**
 * Inbound scene application: remote elements (reconciled and eased) and the
 * files that back remote images. Packets that arrive before the canvas is ready
 * are held until `attachApi` flushes them.
 */
export function useRemoteScene({
  apiRef,
  syncedRef,
  getMotion,
  scheduleOverview,
}: RemoteSceneOptions) {
  const pendingRemoteElementsRef = useRef<SceneElement[]>([]);
  const pendingRemoteFilesRef = useRef<SceneFile[]>([]);
  /**
   * Whether the first scene has been framed.
   *
   * The canvas starts at the scene origin. An agent draws where its asker was
   * looking, which can be thousands of units away, so a reload would otherwise
   * open on an empty patch of canvas and look like the work had vanished.
   */
  const landedRef = useRef(false);

  const applyRemoteElements = useCallback(
    (incoming: SceneElement[]) => {
      if (incoming.length === 0) return;

      const api = apiRef.current;
      if (!api) {
        pendingRemoteElementsRef.current.push(...incoming);
        return;
      }

      const motion = getMotion();

      const local = api.getSceneElementsIncludingDeleted();
      const remote = incoming as unknown as RemoteExcalidrawElement[];
      const next = reconcileElements(local, remote, api.getAppState());

      // Record the winners so the echo from `updateScene` isn't re-broadcast.
      const remoteById = new Map(remote.map((element) => [element.id, element]));
      /** The elements this packet actually replaced locally. */
      const won = new Set<string>();
      for (const element of next) {
        const remoteElement = remoteById.get(element.id);
        if (
          remoteElement &&
          elementSignature(element) === elementSignature(remoteElement)
        ) {
          syncedRef.current.set(element.id, elementSignature(remoteElement));
          won.add(element.id);
        }
      }

      const appState = api.getAppState();
      const zoom = appState.zoom.value;
      // Do not animate geometry while we are dragging something ourselves: the
      // remote copy would fight the local gesture.
      const canEase = appState.cursorButton !== "down" && !appState.newElement;
      const localById = new Map(local.map((element) => [element.id, element]));

      const applied = easeRemoteElements(next, {
        remoteById,
        won,
        canEase,
        zoom,
        localById,
        motion,
      });

      const wasEmpty = !local.some((element) => !element.isDeleted);

      api.updateScene({
        elements: applied,
        captureUpdate: CaptureUpdateAction.NEVER,
      });

      // Frame the board once, when it first arrives in an empty canvas. A board
      // that opens on nothing because its work sits at (-4500, -2800) reads as
      // lost work, and the alternative — remembering a viewport — is a guess at
      // what the person meant to see.
      if (!landedRef.current && wasEmpty) {
        landedRef.current = true;
        const content = applied.filter((element) => !element.isDeleted);
        if (content.length > 0) {
          api.scrollToContent(content, { fitToContent: true, animate: false });
        }
      }

      motion.start();
      scheduleOverview();
    },
    [apiRef, syncedRef, getMotion, scheduleOverview],
  );

  const applyRemoteFiles = useCallback(
    (incoming: SceneFile[]) => {
      if (incoming.length === 0) return;

      const api = apiRef.current;
      if (!api) {
        pendingRemoteFilesRef.current.push(...incoming);
        return;
      }

      api.addFiles(incoming.map(toBinaryFile));
    },
    [apiRef],
  );

  /** Frames the viewport on content that the welcome did not carry. */
  const frameContent = useCallback(
    (incoming: SceneElement[]) => {
      const api = apiRef.current;
      if (!api) return;

      const content = incoming.filter((element) => element.isDeleted !== true);
      if (content.length === 0) return;

      api.scrollToContent(
        content as unknown as OrderedExcalidrawElement[],
        { fitToContent: true, animate: false },
      );
      // The first framing has now happened, so a later snapshot must not repeat it.
      landedRef.current = true;
    },
    [apiRef],
  );

  return {
    applyRemoteElements,
    applyRemoteFiles,
    frameContent,
    pendingRemoteElementsRef,
    pendingRemoteFilesRef,
  };
}
