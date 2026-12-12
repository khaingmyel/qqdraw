"use client";

import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useRef, type RefObject } from "react";
import {
  describeCollaborators,
  toCollaboratorMap,
} from "./collaborators";
import { FLUSH_FALLBACK_MS } from "./scene";
import type { CollaboratorView } from "./types";

type CollaboratorsOptions = {
  apiRef: RefObject<ExcalidrawImperativeAPI | null>;
};

/**
 * Remote cursors, coalesced onto a frame with a timer fallback.
 *
 * Presence arrives faster than a screen refresh, so nothing is written to the
 * canvas synchronously; `setCollaborators` records the latest view and schedules
 * a flush.
 */
export function useCollaborators({ apiRef }: CollaboratorsOptions) {
  const collaboratorsRef = useRef<CollaboratorView[]>([]);
  const collaboratorsFrameRef = useRef<number | null>(null);
  const collaboratorsTimerRef = useRef<number | null>(null);
  const loggedCursorsRef = useRef("");

  /** Drops whichever coalescing callback is still queued. */
  const clearPendingFlush = useCallback(() => {
    if (collaboratorsFrameRef.current !== null) {
      cancelAnimationFrame(collaboratorsFrameRef.current);
      collaboratorsFrameRef.current = null;
    }
    if (collaboratorsTimerRef.current !== null) {
      window.clearTimeout(collaboratorsTimerRef.current);
      collaboratorsTimerRef.current = null;
    }
  }, []);

  const flushCollaborators = useCallback(() => {
    clearPendingFlush();

    const api = apiRef.current;
    if (!api) return;

    const map = toCollaboratorMap(collaboratorsRef.current);

    api.updateScene({
      collaborators: map,
      captureUpdate: CaptureUpdateAction.NEVER,
    });

    // Presence is invisible when it stops working, so say what reached the
    // canvas whenever the set of remote cursors changes. Dev only.
    if (process.env.NODE_ENV !== "production") {
      const summary = describeCollaborators(collaboratorsRef.current);
      if (summary !== loggedCursorsRef.current) {
        loggedCursorsRef.current = summary;
        console.debug(`[qqdraw] remote cursors: ${summary || "none"}`);
      }
    }
  }, [apiRef, clearPendingFlush]);

  const setCollaborators = useCallback(
    (collaborators: CollaboratorView[]) => {
      collaboratorsRef.current = collaborators;

      // Presence arrives faster than a screen refresh, so coalesce. A frame is
      // the right alignment, but it is not enough on its own: a hidden tab never
      // gets one, and a callback requested while hidden can be dropped for good,
      // which would leave the guard below set and freeze remote cursors until a
      // reload. The timer is the safety net - it still fires when hidden, so a
      // tab that is looked at again already has the current collaborators.
      if (
        collaboratorsFrameRef.current !== null ||
        collaboratorsTimerRef.current !== null
      ) {
        return;
      }

      collaboratorsFrameRef.current = requestAnimationFrame(flushCollaborators);
      collaboratorsTimerRef.current = window.setTimeout(
        flushCollaborators,
        FLUSH_FALLBACK_MS,
      );
    },
    [flushCollaborators],
  );

  useEffect(() => {
    // Frames do not run while the tab is hidden, so anything a peer sent in the
    // meantime may never have been painted. Re-apply on return so the cursors
    // are right the moment the tab is looked at again.
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (collaboratorsRef.current.length === 0) return;
      flushCollaborators();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [flushCollaborators]);

  useEffect(() => {
    return () => {
      clearPendingFlush();
    };
  }, [clearPendingFlush]);

  return {
    collaboratorsRef,
    setCollaborators,
    flushCollaborators,
  };
}
