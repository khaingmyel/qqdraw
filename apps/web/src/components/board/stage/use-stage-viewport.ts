"use client";

import { CaptureUpdateAction, zoomToFitBounds } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ViewportBounds } from "@qqdraw/shared";
import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { BoardOverview } from "@/lib/board-overview";
import { ScrollMotion } from "@/lib/collab/viewport-motion";
import { FLUSH_FALLBACK_MS } from "./scene";
import type { StageTransport, StageViewport } from "./types";
import {
  centerOn as centerViewportOn,
  readOverview as readOverviewFromApi,
  readViewport as readViewportFromApi,
} from "./viewport";

type StageViewportOptions = {
  apiRef: RefObject<ExcalidrawImperativeAPI | null>;
  transportRef: RefObject<StageTransport>;
  /** Connection we are following, if any. */
  followTargetRef: RefObject<string | null>;
};

/**
 * The minimap/pin-overlay subscriptions, plus the viewport this tab pushes to
 * anyone following it.
 *
 * Everything here is coalesced — overview onto a frame, follow viewports onto a
 * timer — because panning is a continuous gesture and both outputs are
 * disposable. Nothing is pushed while nobody is subscribed or following.
 */
export function useStageViewport({
  apiRef,
  transportRef,
  followTargetRef,
}: StageViewportOptions) {
  /** Minimap subscribers. Empty unless a minimap is mounted. */
  const overviewListenersRef = useRef(
    new Set<(overview: BoardOverview) => void>(),
  );
  /** Pin-overlay subscribers. Empty unless a comment layer is mounted. */
  const viewportListenersRef = useRef(
    new Set<(viewport: StageViewport) => void>(),
  );
  const overviewFrameRef = useRef<number | null>(null);
  const overviewTimerRef = useRef<number | null>(null);
  /** Connections following this tab, which is what makes us push a viewport. */
  const followersRef = useRef(new Set<string>());
  const viewportTimerRef = useRef<number | null>(null);

  /**
   * Follow mode easing. Packets arrive a few dozen times a second, so the
   * follower walks its scroll toward the newest one instead of jumping to it.
   *
   * Built in an effect rather than a render-time memo because it closes over
   * `apiRef`, and a ref read during render is exactly what the compiler refuses
   * to cache.
   */
  const scrollMotionRef = useRef<ScrollMotion | null>(null);

  useEffect(() => {
    const motion = new ScrollMotion(
      () => {
        const api = apiRef.current;
        if (!api) return null;
        const state = api.getAppState();
        return { scrollX: state.scrollX, scrollY: state.scrollY };
      },
      ({ scrollX, scrollY }) => {
        // A plain setState in the canvas, so this is not mistaken for the user
        // panning (which would unfollow on every frame).
        apiRef.current?.updateScene({
          appState: { scrollX, scrollY },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      },
    );

    scrollMotionRef.current = motion;
    return () => {
      motion.stop();
      scrollMotionRef.current = null;
    };
  }, [apiRef]);

  const readOverview = useCallback(
    (): BoardOverview | null => readOverviewFromApi(apiRef.current),
    [apiRef],
  );

  const readViewport = useCallback(
    (): StageViewport | null => readViewportFromApi(apiRef.current),
    [apiRef],
  );

  const flushOverview = useCallback(() => {
    if (overviewFrameRef.current !== null) {
      cancelAnimationFrame(overviewFrameRef.current);
      overviewFrameRef.current = null;
    }
    if (overviewTimerRef.current !== null) {
      window.clearTimeout(overviewTimerRef.current);
      overviewTimerRef.current = null;
    }

    const overviewListeners = overviewListenersRef.current;
    const viewportListeners = viewportListenersRef.current;
    if (overviewListeners.size === 0 && viewportListeners.size === 0) return;

    if (overviewListeners.size > 0) {
      const overview = readOverview();
      if (overview) for (const listener of overviewListeners) listener(overview);
    }

    if (viewportListeners.size > 0) {
      const viewport = readViewport();
      if (viewport) for (const listener of viewportListeners) listener(viewport);
    }
  }, [readOverview, readViewport]);

  /**
   * Coalesces overview updates onto a frame, with the same timer fallback as
   * presence: a hidden tab gets no frames, and a stale minimap is worse than no
   * minimap.
   */
  const scheduleOverview = useCallback(() => {
    if (
      overviewListenersRef.current.size === 0 &&
      viewportListenersRef.current.size === 0
    ) {
      return;
    }
    if (
      overviewFrameRef.current !== null ||
      overviewTimerRef.current !== null
    ) {
      return;
    }

    overviewFrameRef.current = requestAnimationFrame(flushOverview);
    overviewTimerRef.current = window.setTimeout(
      flushOverview,
      FLUSH_FALLBACK_MS,
    );
  }, [flushOverview]);

  /**
   * Sends our viewport, but only while somebody is following us: a board where
   * nobody follows costs the wire nothing, exactly like the minimap.
   *
   * Coalesced on a short timer rather than a frame. Panning is a continuous
   * gesture, and each receiver eases what it gets, so ~16 updates a second is
   * plenty — sending every frame would only add bytes, not smoothness.
   */
  const publishViewport = useCallback(() => {
    viewportTimerRef.current = null;
    if (followersRef.current.size === 0) return;

    const overview = readOverview();
    if (!overview) return;

    const { visible } = overview;
    transportRef.current.sendViewport({
      x: visible.x,
      y: visible.y,
      width: visible.width,
      height: visible.height,
    });
  }, [readOverview, transportRef]);

  const scheduleViewportPublish = useCallback(() => {
    if (followersRef.current.size === 0) return;
    if (viewportTimerRef.current !== null) return;

    viewportTimerRef.current = window.setTimeout(publishViewport, 60);
  }, [publishViewport]);

  const subscribeOverview = useCallback(
    (listener: (overview: BoardOverview) => void) => {
      overviewListenersRef.current.add(listener);
      const current = readOverview();
      if (current) listener(current);

      return () => {
        overviewListenersRef.current.delete(listener);
      };
    },
    [readOverview],
  );

  const subscribeViewport = useCallback(
    (listener: (viewport: StageViewport) => void) => {
      viewportListenersRef.current.add(listener);
      const current = readViewport();
      if (current) listener(current);

      return () => {
        viewportListenersRef.current.delete(listener);
      };
    },
    [readViewport],
  );

  /**
   * A resize changes the canvas's own size, which panning and zooming do not
   * report. The minimap and the pin overlay both need it, and neither is mounted
   * for most of a board's life, so the listener is always cheap.
   */
  useEffect(() => {
    const onResize = () => scheduleOverview();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [scheduleOverview]);

  /** Centres the viewport on a scene point: how the minimap navigates. */
  const centerOn = useCallback(
    (sceneX: number, sceneY: number) => {
      const api = apiRef.current;
      if (!api) return;
      centerViewportOn(api, sceneX, sceneY);
    },
    [apiRef],
  );

  /**
   * Puts the followed person's viewport on our screen.
   *
   * Their bounds are in scene coordinates, so this works whatever zoom they
   * are at: we fit their view of the board into ours. The position is eased
   * toward on every frame (see `ScrollMotion`) because they push a few times a
   * second and snapping to each push looks like the board stuttering.
   *
   * Ignored for anybody we are not following (a late packet), and in the
   * cross-follow case where the person we follow is also following us — two
   * canvases chasing each other would never settle, so whoever is not being
   * watched drives.
   */
  const applyRemoteViewport = useCallback(
    (from: string, bounds: ViewportBounds) => {
      if (followTargetRef.current !== from) return;
      if (followersRef.current.has(from)) return;

      const api = apiRef.current;
      if (!api) return;
      if (bounds.width <= 0 || bounds.height <= 0) return;

      const { appState } = zoomToFitBounds({
        bounds: [
          bounds.x,
          bounds.y,
          bounds.x + bounds.width,
          bounds.y + bounds.height,
        ],
        appState: api.getAppState(),
        fitToViewport: true,
        viewportZoomFactor: 1,
      });

      const current = api.getAppState();
      const zoomChanged =
        Math.abs(current.zoom.value - appState.zoom.value) > 0.0001;

      if (zoomChanged) {
        // Scroll units scale with zoom, so easing through a zoom would drag the
        // board sideways. Apply both, then keep easing from there.
        scrollMotionRef.current?.stop();
        api.updateScene({
          appState: {
            zoom: appState.zoom,
            scrollX: appState.scrollX,
            scrollY: appState.scrollY,
          },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        return;
      }

      const motion = scrollMotionRef.current;
      if (!motion) {
        // The easing instance is built on mount; before that a viewport is
        // simply applied as it arrives.
        api.updateScene({
          appState: {
            zoom: appState.zoom,
            scrollX: appState.scrollX,
            scrollY: appState.scrollY,
          },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        return;
      }

      motion.moveTo({
        scrollX: appState.scrollX,
        scrollY: appState.scrollY,
      });
    },
    [apiRef, followTargetRef],
  );

  /** Panning or zooming: the minimap needs it, and so does anybody following. */
  const handleScroll = useCallback(() => {
    scheduleOverview();
    scheduleViewportPublish();
  }, [scheduleOverview, scheduleViewportPublish]);

  useEffect(() => {
    const overviewListeners = overviewListenersRef.current;
    const viewportListeners = viewportListenersRef.current;

    return () => {
      overviewListeners.clear();
      viewportListeners.clear();
      if (overviewFrameRef.current !== null) {
        cancelAnimationFrame(overviewFrameRef.current);
        overviewFrameRef.current = null;
      }
      if (overviewTimerRef.current !== null) {
        window.clearTimeout(overviewTimerRef.current);
        overviewTimerRef.current = null;
      }
      if (viewportTimerRef.current !== null) {
        window.clearTimeout(viewportTimerRef.current);
        viewportTimerRef.current = null;
      }
    };
  }, []);

  return {
    scheduleOverview,
    subscribeOverview,
    subscribeViewport,
    readOverview,
    publishViewport,
    followersRef,
    scrollMotionRef,
    applyRemoteViewport,
    centerOn,
    handleScroll,
  };
}
