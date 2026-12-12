"use client";

import {
  CaptureUpdateAction,
  EXCALIDRAW_FORK,
  Excalidraw,
} from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  SocketId,
} from "@excalidraw/excalidraw/types";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useTheme } from "@/components/theme/theme-provider";
import { readStoredLibrary, writeStoredLibrary } from "@/lib/library-storage";
import {
  readStoredCanvasGrid,
  writeStoredCanvasGrid,
  type StoredCanvasGrid,
} from "@/lib/canvas-grid";

/**
 * Pure helpers and the wire-facing types live in `./stage`, so this module
 * stays the bridge between Excalidraw's imperative API and the
 * collaboration protocol. The types are re-exported here so the board
 * components keep importing them from `./excalidraw-stage`.
 */
export type {
  CollaboratorView,
  StageViewport,
  ExportFormat,
  StageSelection,
  StageCrop,
  StageGraph,
  StageHandle,
  StageTransport,
} from "./stage/types";
import type {
  ExportFormat,
  StageHandle,
  ExcalidrawStageProps,
} from "./stage/types";
import { SCENE_BACKGROUND, SCENE_INK, pointerToolFor } from "./stage/scene";
import { exportBoard } from "./stage/export";
import { useStageViewport } from "./stage/use-stage-viewport";
import { useElementSync } from "./stage/use-element-sync";
import { useElementMotion } from "./stage/use-element-motion";
import { useRemoteScene } from "./stage/use-remote-scene";
import { useStageSelection } from "./stage/use-selection";
import { useStageGraph } from "./stage/use-stage-graph";
import { useCollaborators } from "./stage/use-collaborators";
import { usePresence } from "./stage/use-presence";

/**
 * The only module that imports `@excalidraw/excalidraw`. It owns the bridge
 * between the editor's imperative API and the collaboration protocol, so the
 * rest of the app never has to know about Excalidraw internals.
 */
export function ExcalidrawStage({
  transport,
  onReady,
  onFollowChange,
}: ExcalidrawStageProps) {
  const { mode } = useTheme();
  const sceneBackground = SCENE_BACKGROUND[mode];
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);

  const transportRef = useRef(transport);
  const onReadyRef = useRef(onReady);
  const onFollowChangeRef = useRef(onFollowChange);

  useEffect(() => {
    transportRef.current = transport;
    onReadyRef.current = onReady;
    onFollowChangeRef.current = onFollowChange;
  });

  /** Connection we are following, if any. */
  const followTargetRef = useRef<string | null>(null);
  const unsubscribeFollowRef = useRef<(() => void) | null>(null);
  /** Last grid preference this tab has seen, so writes happen only on change. */
  const gridPrefRef = useRef<StoredCanvasGrid | null>(null);

  const {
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
  } = useStageViewport({ apiRef, transportRef, followTargetRef });

  const { syncedRef, sentFilesRef, scanLocalChanges, addElements } =
    useElementSync({ apiRef, transportRef, scheduleOverview });

  const { getMotion } = useElementMotion({ apiRef });

  const {
    applyRemoteElements,
    applyRemoteFiles,
    frameContent,
    pendingRemoteElementsRef,
    pendingRemoteFilesRef,
  } = useRemoteScene({ apiRef, syncedRef, getMotion, scheduleOverview });

  const {
    readSelection,
    publishSelection,
    subscribeSelection,
    cropSelection,
    replaceElements,
  } = useStageSelection({ apiRef, scanLocalChanges, scheduleOverview });

  const { subscribeGraph, handleDoubleClick, commitGraph } = useStageGraph({
    apiRef,
    scanLocalChanges,
    scheduleOverview,
  });

  const { collaboratorsRef, setCollaborators } = useCollaborators({ apiRef });

  const {
    sendPresenceNow,
    handlePointerUpdate,
    activeToolRef,
    buttonRef,
    selectedIdsRef,
  } = usePresence({ transportRef });

  /**
   * Renders the board for download.
   *
   * Client-side by nature: the bytes come from this tab's renderer and never
   * from the server, which is why export is the one surface here the agent has
   * no equivalent of — there is no file for it to hand back.
   */
  const exportScene = useCallback(
    async (format: ExportFormat): Promise<Blob | null> => {
      const api = apiRef.current;
      if (!api) return null;
      return exportBoard(api, format);
    },
    [apiRef],
  );

  const handleChange = useCallback(
    (
      elements: readonly OrderedExcalidrawElement[],
      appState: AppState,
      files: BinaryFiles,
    ) => {
      if (appState.isLoading) return;

      scanLocalChanges(elements, files);

      // The armed tool travels with presence so remote cursors can wear it. It
      // changes without the pointer moving, so it needs its own send.
      const tool = pointerToolFor(appState.activeTool.type);
      const toolChanged = tool !== activeToolRef.current;
      activeToolRef.current = tool;
      buttonRef.current = appState.cursorButton;

      // Selection changes also travel with presence.
      const selectedIds = Object.keys(appState.selectedElementIds);
      const selectionChanged =
        selectedIds.length !== selectedIdsRef.current.length ||
        selectedIds.some((id, index) => id !== selectedIdsRef.current[index]);

      if (toolChanged || selectionChanged) {
        selectedIdsRef.current = selectedIds;
        sendPresenceNow();
      }

      // The selection surface (clean up / recognise) follows the same signal, but
      // is told only when the derived selection actually differs: `onChange`
      // also fires for every frame of a drag.
      publishSelection();

      // Local edits and zoom keep the minimap honest. Remote edits go through
      // `applyRemoteElements`, which does not fire `onChange`.
      scheduleOverview();

      // The grid is a per-browser preference. `onChange` is the one place that
      // sees both the menu control and the Ctrl+' shortcut, so it is where the
      // choice gets written back; the first call only adopts the current state.
      const grid: StoredCanvasGrid = {
        enabled: appState.gridModeEnabled,
        style: appState.gridStyle ?? "lines",
      };
      const previousGrid = gridPrefRef.current;
      gridPrefRef.current = grid;
      if (
        previousGrid &&
        (previousGrid.enabled !== grid.enabled ||
          previousGrid.style !== grid.style)
      ) {
        writeStoredCanvasGrid(grid);
      }
    },
    [
      scanLocalChanges,
      sendPresenceNow,
      publishSelection,
      scheduleOverview,
      activeToolRef,
      buttonRef,
      selectedIdsRef,
    ],
  );

  const attachApi = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      apiRef.current = api;

      if (pendingRemoteFilesRef.current.length > 0) {
        applyRemoteFiles(pendingRemoteFilesRef.current.splice(0));
      }
      if (pendingRemoteElementsRef.current.length > 0) {
        applyRemoteElements(pendingRemoteElementsRef.current.splice(0));
      }
      if (collaboratorsRef.current.length > 0) {
        setCollaborators(collaboratorsRef.current);
      }

      // The canvas owns the follow state (its avatar list and the badge both
      // write to it), so it tells us when it changes and we relay that.
      unsubscribeFollowRef.current?.();
      unsubscribeFollowRef.current = api.onUserFollow(
        ({ userToFollow, action }) => {
          followTargetRef.current =
            action === "FOLLOW" ? userToFollow.socketId : null;

          transportRef.current.sendFollow(
            userToFollow.socketId,
            action === "FOLLOW" ? "follow" : "unfollow",
          );

          // Stopping mid-glide must stop the glide too, otherwise the view
          // keeps drifting toward somebody we no longer follow.
          if (action !== "FOLLOW") scrollMotionRef.current?.stop();

          // The app highlights chips per *person*, while following is per
          // connection, so translate. A follow with no matching collaborator
          // (it can only come from the canvas's own list, which needs one) is
          // simply not highlighted.
          const followed = collaboratorsRef.current.find(
            (view) => view.socketId === userToFollow.socketId,
          );
          onFollowChangeRef.current?.(
            action === "FOLLOW" ? (followed?.userId ?? null) : null,
          );
        },
      );
    },
    [
      apiRef,
      pendingRemoteFilesRef,
      pendingRemoteElementsRef,
      applyRemoteFiles,
      applyRemoteElements,
      collaboratorsRef,
      setCollaborators,
      unsubscribeFollowRef,
      followTargetRef,
      scrollMotionRef,
      onFollowChangeRef,
      transportRef,
    ],
  );

  const handle = useMemo<StageHandle>(
    () => ({
      applyWelcome: ({ elements, files }) => {
        // A (re)connect means our assumptions about the server's copy are void.
        syncedRef.current.clear();

        // Anything the server already has doesn't need re-uploading; anything
        // it lost while we were offline gets sent again by scanLocalChanges.
        sentFilesRef.current.clear();
        for (const file of files) sentFilesRef.current.add(file.id);

        applyRemoteFiles(files);
        applyRemoteElements(elements);

        const api = apiRef.current;
        if (api) {
          scanLocalChanges(
            api.getSceneElementsIncludingDeleted(),
            api.getFiles(),
          );
        }
      },
      applyRemoteElements,
      applyRemoteFiles,
      setCollaborators,
      subscribeOverview,
      subscribeViewport,
      centerOn,
      /** Where this tab is looking, in scene coordinates. */
      visibleBounds: () => readOverview()?.visible ?? null,
      follow: (target) => {
        const api = apiRef.current;
        if (!api) return;

        // Setting the canvas's own follow state is the whole trigger: it draws
        // the badge, and the subscription installed in `attachApi` turns the
        // change into a wire message either way (chips here, avatars there).
        api.updateScene({
          appState: {
            userToFollow: target
              ? { socketId: target.socketId as SocketId, username: target.name }
              : null,
          },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      },
      setFollowers: (socketIds) => {
        const grew = socketIds.some(
          (socketId) => !followersRef.current.has(socketId),
        );
        followersRef.current = new Set(socketIds);

        // The first follower gets the current view immediately instead of
        // waiting for this tab to be panned.
        if (grew) publishViewport();
      },
      applyRemoteViewport,
      addElements,
      frameContent,
      exportScene,
      selection: readSelection,
      subscribeSelection,
      cropSelection,
      replaceElements,
      subscribeGraph,
      commitGraph,
    }),
    [
      apiRef,
      syncedRef,
      sentFilesRef,
      applyRemoteElements,
      applyRemoteFiles,
      applyRemoteViewport,
      addElements,
      exportScene,
      frameContent,
      publishViewport,
      followersRef,
      readOverview,
      readSelection,
      scanLocalChanges,
      setCollaborators,
      subscribeOverview,
      subscribeViewport,
      subscribeSelection,
      cropSelection,
      replaceElements,
      subscribeGraph,
      commitGraph,
      centerOn,
    ],
  );

  useEffect(() => {
    onReadyRef.current(handle);
  }, [handle]);

  useEffect(() => {
    // Logs which canvas build is live. Importing this constant also pins the
    // app to the fork at type-check time: the published npm package doesn't
    // export it, so pointing the dependency back at npm fails to compile.
    console.debug(`[qqdraw] canvas build: ${EXCALIDRAW_FORK}`);
  }, []);

  useEffect(() => {
    // The background is scene state, not a CSS token, so it has to be pushed
    // explicitly when the appearance changes. NEVER keeps it out of undo.
    const api = apiRef.current;
    if (!api) return;

    api.updateScene({
      appState: { viewBackgroundColor: sceneBackground },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, [sceneBackground]);

  useEffect(() => {
    return () => {
      // The easing instance stops itself when the stage unmounts.
      unsubscribeFollowRef.current?.();
      unsubscribeFollowRef.current = null;
    };
  }, []);

  const initialData = useMemo(() => {
    // Read at mount only: the canvas owns these from then on, and the preference
    // is a property of this browser, not of the board.
    const grid = readStoredCanvasGrid();

    return {
      appState: {
        viewBackgroundColor: sceneBackground,
        currentItemStrokeColor: SCENE_INK,
        gridModeEnabled: grid.enabled,
        gridStyle: grid.style,
      },
      // Only read when the canvas mounts, so an import sticks across reloads
      // without the board ever knowing about it.
      libraryItems: readStoredLibrary(),
    };
  }, [sceneBackground]);

  return (
    <div className="h-full w-full" onDoubleClickCapture={handleDoubleClick}>
      <Excalidraw
        excalidrawAPI={attachApi}
        isCollaborating
        theme={mode}
        initialData={initialData}
        onChange={handleChange}
        onPointerUpdate={handlePointerUpdate}
        // Panning and zooming do not fire `onChange`, and the minimap needs both.
        onScrollChange={handleScroll}
        onLibraryChange={writeStoredLibrary}
      />
    </div>
  );
}

export default ExcalidrawStage;
