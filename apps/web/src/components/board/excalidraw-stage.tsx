"use client";

import {
  CaptureUpdateAction,
  EXCALIDRAW_FORK,
  Excalidraw,
  exportToBlob,
  exportToSvg,
  getCommonBounds,
  reconcileElements,
  serializeAsJSON,
  viewportCoordsToSceneCoords,
  zoomToFitBounds,
} from "@excalidraw/excalidraw";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  Collaborator,
  ExcalidrawImperativeAPI,
  SocketId,
} from "@excalidraw/excalidraw/types";
import {
  colorForPeer,
  elementSignature,
  frameOutline,
  graphCustomData,
  graphSpecFromCustomData,
  MAX_RECOGNITION_SOURCE_ELEMENTS,
  POINTER_TOOLS,
  renderGraph,
  type GraphSpec,
  type PeerKind,
  type PointerTool,
  type PresenceState,
  type SceneElement,
  type SceneFile,
  type ViewportBounds,
} from "@qqdraw/shared";
import { useCallback, useEffect, useMemo, useRef, type MouseEvent } from "react";
import { useTheme } from "@/components/theme/theme-provider";
import { svgDataUrl } from "@/lib/artifact/graph";
import {
  boxSpread,
  ElementMotion,
  type ElementBox,
} from "@/lib/collab/element-motion";
import { ScrollMotion } from "@/lib/collab/viewport-motion";
import { shrinkImage } from "@/lib/images/shrink";
import { readStoredLibrary, writeStoredLibrary } from "@/lib/library-storage";
import {
  readStoredCanvasGrid,
  writeStoredCanvasGrid,
  type StoredCanvasGrid,
} from "@/lib/canvas-grid";
import {
  unionBox,
  type BoardBox,
  type BoardOverview,
  type OverviewElement,
} from "@/lib/board-overview";

/**
 * Canvas surface and default ink, authored for a *light* canvas in both modes:
 * Excalidraw renders Carbon Dark by inverting the canvas with
 * `invert(93%) hue-rotate(180deg)`, not by drawing dark scene colours. A dark
 * `viewBackgroundColor` here would therefore come out light on screen.
 *
 * 0.93 - 0.86 * 1.0 = 0.07, so white lands at roughly #121212 once inverted,
 * which is the closest the filter can get to the design system's #0C0C0D.
 */
const SCENE_BACKGROUND = { light: "#f5f5f3", dark: "#ffffff" } as const;
const SCENE_INK = "#111111";

export type CollaboratorView = {
  /** Connection id: the key of Excalidraw's collaborator map. */
  socketId: string;
  /** Person id: chooses the colour, so tabs of one user share it. */
  userId: string;
  name: string;
  /** Agents wear the reserved achromatic pair and are told apart by name. */
  kind?: PeerKind;
  pointer: PresenceState["pointer"];
  button: PresenceState["button"];
  selectedElementIds: string[];
};

/**
 * What the canvas is showing, in the units an overlay needs to draw over it.
 *
 * Deliberately the raw appState numbers rather than scene coordinates: a pin
 * overlay does its own screen projection, and keeping the conversion in one
 * place (see `BoardCommentsLayer`) is what makes a pin stay on its point while
 * the board is panned and zoomed.
 */
export type StageViewport = {
  scrollX: number;
  scrollY: number;
  zoom: number;
  offsetLeft: number;
  offsetTop: number;
  width: number;
  height: number;
};

/** What a board can be downloaded as. */
export type ExportFormat = "png" | "svg" | "json";

/**
 * What is selected right now, reduced to what chrome needs.
 *
 * Rebuilt from the imperative API rather than kept as a second source of truth:
 * the canvas owns the selection, and a copy here would be one more thing to keep
 * in step with the scene.
 */
export type StageSelection = {
  elementIds: string[];
  bounds: { x: number; y: number; width: number; height: number };
  /** Every selected element is a stroke the blackboard may read. */
  readable: boolean;
};

/** A rendered crop of the selection, ready to leave the tab. */
export type StageCrop = { image: string; selection: StageSelection };

/** A plot artifact opened for editing, with the spec its element carries. */
export type StageGraph = {
  elementId: string;
  spec: GraphSpec;
  /** The TeX line the curve is titled with, so a preview matches the commit. */
  latex?: string;
};

export type StageHandle = {
  /** Full server snapshot: reconcile, then push anything the server is missing. */
  applyWelcome(scene: {
    elements: SceneElement[];
    files: SceneFile[];
  }): void;
  applyRemoteElements(elements: SceneElement[]): void;
  applyRemoteFiles(files: SceneFile[]): void;
  setCollaborators(collaborators: CollaboratorView[]): void;
  /**
   * Feeds the minimap. The listener is called immediately with the current
   * geometry, then whenever the scene or the viewport changes. Returns an
   * unsubscribe function.
   */
  subscribeOverview(listener: (overview: BoardOverview) => void): () => void;
  /**
   * Feeds an overlay that tracks the canvas: called immediately with the current
   * scroll and zoom, then whenever either changes. Returns an unsubscribe.
   */
  subscribeViewport(listener: (viewport: StageViewport) => void): () => void;
  /** Centres the viewport on a scene point (how the minimap navigates). */
  centerOn(sceneX: number, sceneY: number): void;
  /**
   * Follows the person behind a connection, or `null` to stop. The canvas draws
   * the "Following …" badge and we relay the state to the wire; the viewport is
   * the followed person's to push.
   */
  follow(target: { socketId: string; name: string } | null): void;
  /** Where this tab is looking, in scene coordinates. */
  visibleBounds(): ViewportBounds | null;
  /** Connections that are currently following *this* tab. */
  setFollowers(socketIds: string[]): void;
  /** A followed connection's viewport arrived; move ours to match. */
  applyRemoteViewport(from: string, bounds: ViewportBounds): void;
  /**
   * Adds elements this tab made to its own scene, then syncs them.
   *
   * The one way chrome puts something on the canvas — the note button is built
   * on it — so a locally created element goes through the same path a pencil
   * stroke does: undoable here, and broadcast to the room instead of reappearing
   * only for the person who added it.
   */
  addElements(elements: SceneElement[], options?: { select?: boolean }): void;
  /**
   * Fits the viewport to a set of elements.
   *
   * For content that arrives outside the welcome: the one-time framing only
   * happens for the first snapshot, so a board that is filled afterwards would
   * otherwise keep the viewport it framed on an empty scene.
   */
  frameContent(elements: SceneElement[]): void;
  /**
   * Renders the board for download.
   *
   * Client-side by nature: the bytes come from this tab's renderer and never
   * from the server, which is why export is the one surface here the agent has no
   * equivalent of — there is no file for it to hand back.
   */
  exportScene(format: ExportFormat): Promise<Blob | null>;
  /** What is selected, or `null` when nothing is. */
  selection(): StageSelection | null;
  /**
   * Feeds the selection action: called immediately with the current selection,
   * then whenever it changes. Returns an unsubscribe.
   */
  subscribeSelection(
    listener: (selection: StageSelection | null) => void,
  ): () => void;
  /** Renders the selected strokes, or `null` when they are not readable. */
  cropSelection(): Promise<StageCrop | null>;
  /** Replaces strokes with recognised elements as one undoable, broadcast edit. */
  replaceElements(
    removeIds: string[],
    add: SceneElement[],
    files?: SceneFile[],
  ): void;
  /** Feeds the graph editor: a double-clicked plot element, or null when closed. */
  subscribeGraph(listener: (graph: StageGraph | null) => void): () => void;
  /** Re-draws a plot element from new values, as one undoable, broadcast edit. */
  commitGraph(elementId: string, spec: GraphSpec): void;
};

export type StageTransport = {
  sendElements(elements: SceneElement[]): void;
  sendFiles(files: SceneFile[]): void;
  sendPresence(presence: PresenceState): void;
  sendFollow(target: string, action: "follow" | "unfollow"): void;
  sendViewport(bounds: ViewportBounds): void;
};

type ExcalidrawStageProps = {
  transport: StageTransport;
  onReady: (handle: StageHandle) => void;
  /** Person-level follow target, for highlighting the chip that was clicked. */
  onFollowChange?: (userId: string | null) => void;
};

const SEND_COALESCE_MS = 40;
/**
 * Presence coalesces onto a frame, but a hidden tab never gets one. This is how
 * long a collaborator update may wait for a frame before it is applied anyway.
 */
const FLUSH_FALLBACK_MS = 120;

/** A jump this far is a teleport (or a drag we lost track of), not motion. */
const GEOMETRY_SNAP_PX = 240;
/** Close enough that the element counts as arrived. */
const GEOMETRY_SETTLE_PX = 0.5;

/**
 * What recognition may read: strokes only. A selected text element, shape or
 * image would be destroyed by the swap and could not be regenerated from a
 * photograph of itself, so it makes the whole selection unreadable instead.
 * The ceiling is the shared one, because the route enforces it too.
 */
function isReadableSelection(
  elements: readonly { type: string }[],
): boolean {
  return (
    elements.length > 0 &&
    elements.length <= MAX_RECOGNITION_SOURCE_ELEMENTS &&
    elements.every(
      (element) => element.type === "freedraw" || element.type === "line",
    )
  );
}

/** Enough pixels for OCR, four times smaller on the wire than a retina crop. */
const MAX_CROP_EDGE = 1280;
const CROP_QUALITY = 0.9;

/** The parts a consumer draws: which strokes, where they are, and readability. */
function sameSelection(
  a: StageSelection | null,
  b: StageSelection | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;

  return (
    a.readable === b.readable &&
    a.bounds.x === b.bounds.x &&
    a.bounds.y === b.bounds.y &&
    a.bounds.width === b.bounds.width &&
    a.bounds.height === b.bounds.height &&
    a.elementIds.length === b.elementIds.length &&
    a.elementIds.every((id, index) => id === b.elementIds[index])
  );
}

/**
 * A newer version of an element, with the nonce that lets a merge pick it.
 *
 * The swap is a local edit, so it has to look like one: a bumped version and a
 * fresh nonce are what make the tombstone win over the copy the server holds
 * and what let undo re-create the stroke as a newer element rather than replay
 * an old one.
 */
function bump(
  element: OrderedExcalidrawElement,
  now: number,
): OrderedExcalidrawElement {
  return {
    ...element,
    version: element.version + 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: now,
  };
}

/** A tombstone: the element stays in the scene so undo can bring it back. */
function removed(
  element: OrderedExcalidrawElement,
  now: number,
): OrderedExcalidrawElement {
  return { ...bump(element, now), isDeleted: true };
}

/**
 * The one `SceneFile` → `BinaryFileData` mapping.
 *
 * Both the remote-file path and the recognition swap hand bytes to
 * `api.addFiles`, and the canvas's file type is a superset of ours, so the cast
 * is unavoidable. Keeping it in one place is what stops the two installs from
 * drifting apart.
 */
function toBinaryFile(file: SceneFile): BinaryFileData {
  return {
    id: file.id,
    mimeType: file.mimeType,
    dataURL: file.dataURL,
    created: file.created,
    version: file.version,
  } as unknown as BinaryFileData;
}

/** The TeX line a plot element was drawn for, so a commit keeps its title. */
function latexOf(customData: unknown): string | undefined {
  if (typeof customData !== "object" || customData === null) return undefined;
  const qqdraw = (customData as { qqdraw?: unknown }).qqdraw;
  if (typeof qqdraw !== "object" || qqdraw === null) return undefined;
  const recognition = (qqdraw as { recognition?: unknown }).recognition;
  if (typeof recognition !== "object" || recognition === null) return undefined;
  const latex = (recognition as { latex?: unknown }).latex;
  return typeof latex === "string" && latex.length > 0 ? latex : undefined;
}

/**
 * Decodes a blob into something `drawImage` accepts, keeping the size and how to
 * release it with it. `createImageBitmap` is preferred (it decodes off the main
 * thread); an `Image` element is the fallback for browsers that lack it on a
 * blob, and the object URL it needs is revoked when the caller is done.
 */
async function decodeCrop(blob: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  release(): void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // A format this build cannot decode as a bitmap; try the element path.
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("crop decode failed"));
      element.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/**
 * Downscales a rendered crop to the OCR ceiling and encodes it.
 *
 * WebP first, because it is what makes the crop small enough to post; a browser
 * that cannot encode it returns a PNG data URL instead of a WebP one, and the
 * prefix says which. `null` means this tab could not produce an image at all.
 */
async function encodeCrop(blob: Blob): Promise<string | null> {
  const decoded = await decodeCrop(blob);

  try {
    if (decoded.width <= 0 || decoded.height <= 0) return null;

    const scale = Math.min(
      1,
      MAX_CROP_EDGE / Math.max(decoded.width, decoded.height),
    );
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(decoded.source, 0, 0, width, height);

    const webp = canvas.toDataURL("image/webp", CROP_QUALITY);
    return webp.startsWith("data:image/webp")
      ? webp
      : canvas.toDataURL("image/png");
  } finally {
    decoded.release();
  }
}

/**
 * Presence can only carry a tool the other side knows how to draw. Anything
 * else (a newer tool than the peer's build) degrades to plain pointing.
 */
function pointerToolFor(type: string): PointerTool {
  return (POINTER_TOOLS as readonly string[]).includes(type)
    ? (type as PointerTool)
    : "selection";
}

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

  /** Element id → version signature that the server is known to have. */
  const syncedRef = useRef(new Map<string, string>());
  const sentFilesRef = useRef(new Set<string>());

  const pendingElementsRef = useRef(new Map<string, SceneElement>());
  const sendTimerRef = useRef<number | null>(null);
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

  const collaboratorsRef = useRef<CollaboratorView[]>([]);
  const collaboratorsFrameRef = useRef<number | null>(null);
  const collaboratorsTimerRef = useRef<number | null>(null);
  /** Minimap subscribers. Empty unless a minimap is mounted. */
  const overviewListenersRef = useRef(
    new Set<(overview: BoardOverview) => void>(),
  );
  /** Pin-overlay subscribers. Empty unless a comment layer is mounted. */
  const viewportListenersRef = useRef(
    new Set<(viewport: StageViewport) => void>(),
  );
  /** Selection-action subscribers. Empty unless a selection surface is mounted. */
  const selectionListenersRef = useRef(
    new Set<(selection: StageSelection | null) => void>(),
  );
  /** Graph-editor subscribers. Empty unless the editor is mounted. */
  const graphListenersRef = useRef(
    new Set<(graph: StageGraph | null) => void>(),
  );
  /**
   * The selection every subscriber has last been told about, so a change that
   * only moved the pointer or an unrelated element does not wake them.
   */
  const selectionSnapshotRef = useRef<StageSelection | null>(null);
  const overviewFrameRef = useRef<number | null>(null);
  const overviewTimerRef = useRef<number | null>(null);
  const loggedCursorsRef = useRef("");
  /** Last grid preference this tab has seen, so writes happen only on change. */
  const gridPrefRef = useRef<StoredCanvasGrid | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const selectedIdsRef = useRef<string[]>([]);
  /** Mirrored so a presence send always describes the whole pointer. */
  const activeToolRef = useRef<PointerTool>("selection");
  const buttonRef = useRef<PresenceState["button"]>("up");

  /** Connection we are following, if any. */
  const followTargetRef = useRef<string | null>(null);
  /** Connections following this tab, which is what makes us push a viewport. */
  const followersRef = useRef(new Set<string>());
  const viewportTimerRef = useRef<number | null>(null);
  const unsubscribeFollowRef = useRef<(() => void) | null>(null);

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
  }, []);

  const transportRef = useRef(transport);
  const onReadyRef = useRef(onReady);
  const onFollowChangeRef = useRef(onFollowChange);

  useEffect(() => {
    transportRef.current = transport;
    onReadyRef.current = onReady;
    onFollowChangeRef.current = onFollowChange;
  });

  const flushElementBatch = useCallback(() => {
    sendTimerRef.current = null;
    const batch = [...pendingElementsRef.current.values()];
    pendingElementsRef.current.clear();
    if (batch.length > 0) transportRef.current.sendElements(batch);
  }, []);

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
      const pending: { file: SceneFile; cropped: boolean }[] = [];

      for (const element of elements) {
        if (element.type !== "image" || !element.fileId) continue;
        if (sentFilesRef.current.has(element.fileId)) continue;

        const file = files[element.fileId];
        if (!file) continue;

        // Claim it before awaiting the encode, so a scan that runs while this
        // one is in flight does not send the same bytes twice.
        sentFilesRef.current.add(element.fileId);
        pending.push({
          file: {
            id: file.id,
            mimeType: file.mimeType,
            dataURL: file.dataURL,
            created: file.created,
            version: file.version,
          },
          cropped: Boolean(element.crop),
        });
      }

      if (pending.length === 0) return;

      const prepared = await Promise.all(
        pending.map(async ({ file, cropped }) => {
          if (cropped) return file;
          const shrunk = await shrinkImage(file);
          return { ...file, mimeType: shrunk.mimeType, dataURL: shrunk.dataURL };
        }),
      );

      transportRef.current.sendFiles(prepared);
    },
    [],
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
   * Writes animated geometry into the scene. Element identity and version are
   * untouched, so this is invisible to the sync diff and can never be mistaken
   * for a local edit.
   */
  const paintEased = useCallback((eased: Map<string, ElementBox>) => {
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
  }, []);

  const motionRef = useRef<ElementMotion | null>(null);

  /**
   * Element smoothing lives outside React: it mutates per-frame state only, so
   * it is created on first use rather than during render.
   */
  const getMotion = useCallback((): ElementMotion => {
    if (!motionRef.current) motionRef.current = new ElementMotion(paintEased);
    return motionRef.current;
  }, [paintEased]);

  /**
   * Reads the geometry the minimap draws: element boxes plus where the viewport
   * is, both in scene coordinates. Rebuilt per flush rather than cached, because
   * a board can be thousands of elements and most of the time nobody is looking.
   */
  const readOverview = useCallback((): BoardOverview | null => {
    const api = apiRef.current;
    if (!api) return null;

    const appState = api.getAppState();
    const zoom = appState.zoom.value;
    if (zoom <= 0 || appState.width <= 0 || appState.height <= 0) return null;

    const elements: OverviewElement[] = [];
    let content: BoardBox | null = null;
    const scene = api.getSceneElements();
    for (const element of scene) {
      if (element.width <= 0 || element.height <= 0) continue;
      const box: OverviewElement = {
        id: element.id,
        x: element.x,
        y: element.y,
        width: element.width,
        height: element.height,
      };
      elements.push(box);
      content = content ? unionBox(content, box) : box;
    }

    // Inverse of `sceneCoordsToViewportCoords` in the canvas package:
    // viewport = (scene + scroll) * zoom + offset.
    const visible: BoardBox = {
      x: -appState.scrollX - appState.offsetLeft / zoom,
      y: -appState.scrollY - appState.offsetTop / zoom,
      width: appState.width / zoom,
      height: appState.height / zoom,
    };

    return { elements, content: content ?? visible, visible, frames: frameOutline(scene) };
  }, []);

  /** The raw scroll/zoom an overlay projects pins through. */
  const readViewport = useCallback((): StageViewport | null => {
    const api = apiRef.current;
    if (!api) return null;

    const state = api.getAppState();
    const zoom = state.zoom.value;
    if (zoom <= 0 || state.width <= 0 || state.height <= 0) return null;

    return {
      scrollX: state.scrollX,
      scrollY: state.scrollY,
      zoom,
      offsetLeft: state.offsetLeft,
      offsetTop: state.offsetTop,
      width: state.width,
      height: state.height,
    };
  }, []);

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
  }, [readOverview]);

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
  const centerOn = useCallback((sceneX: number, sceneY: number) => {
    const api = apiRef.current;
    if (!api) return;

    const appState = api.getAppState();
    const zoom = appState.zoom.value;
    if (zoom <= 0) return;

    api.updateScene({
      appState: {
        scrollX: (appState.width / 2 - appState.offsetLeft) / zoom - sceneX,
        scrollY: (appState.height / 2 - appState.offsetTop) / zoom - sceneY,
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, []);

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
    [scanLocalChanges, scheduleOverview],
  );

  /** Frames the viewport on content that the welcome did not carry. */
  const frameContent = useCallback((incoming: SceneElement[]) => {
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
  }, []);

  /**
   * Renders the board for download.
   *
   * Authored light in both themes — Carbon Dark inverts the canvas with a CSS
   * filter rather than changing scene colours — so an export always renders the
   * light board. A downloaded picture should be the drawing, not this tab's
   * colour scheme, and a dark PNG would come out inverted twice.
   */
  const exportScene = useCallback(
    async (format: ExportFormat): Promise<Blob | null> => {
      const api = apiRef.current;
      if (!api) return null;

      const elements = api.getSceneElements();
      const appState = api.getAppState();
      const files = api.getFiles();
      const style = {
        ...appState,
        exportBackground: true,
        viewBackgroundColor: SCENE_BACKGROUND.light,
        exportWithDarkMode: false,
        // An SVG with the scene embedded can be opened here again, which is what
        // makes an exported picture editable rather than a dead image.
        exportEmbedScene: format === "svg",
      };

      try {
        if (format === "json") {
          const json = serializeAsJSON(elements, appState, files, "local");
          return new Blob([json], { type: "application/json" });
        }
        if (format === "svg") {
          const svg = await exportToSvg({ elements, appState: style, files });
          return new Blob([svg.outerHTML], { type: "image/svg+xml" });
        }
        return await exportToBlob({
          elements,
          appState: style,
          files,
          mimeType: "image/png",
        });
      } catch (error) {
        // A board that cannot be drawn out of the tab should say so where a
        // developer can find it, rather than throwing into a button's onClick.
        console.error("board export failed", error);
        return null;
      }
    },
    [],
  );

    /**
     * Reads the selection out of the canvas: the selected ids, the box around
     * them, and whether recognition may consume them.
     *
     * The box comes from `getCommonBounds`, not from `x`/`y`/`width`/`height`.
     * For the two types recognition reads, `x`/`y` is the *first point* of the
     * stroke, not its top-left: a freedraw's later points are routinely negative,
     * and a line is required to start at `[0,0]`. The exporter uses
     * `getCommonBounds` too, so this is also what makes the crop's pixels and the
     * box the server maps into the same rectangle.
     *
     * The scene is walked in z-order so the ids come out in a stable order, and
     * ids that no longer name a live element are dropped — a remote delete can
     * leave a stale id in `selectedElementIds`.
     */
    const readSelection = useCallback((): StageSelection | null => {
      const api = apiRef.current;
      if (!api) return null;

      const selected = new Set(Object.keys(api.getAppState().selectedElementIds));
      if (selected.size === 0) return null;

      const elements = api
        .getSceneElements()
        .filter((element) => selected.has(element.id));
      if (elements.length === 0) return null;

      const [minX, minY, maxX, maxY] = getCommonBounds(elements);

      return {
        elementIds: elements.map((element) => element.id),
        bounds: {
          x: minX,
          y: minY,
          width: maxX - minX,
          height: maxY - minY,
        },
        readable: isReadableSelection(elements),
      };
    }, []);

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

  const subscribeGraph = useCallback(
    (listener: (graph: StageGraph | null) => void) => {
      graphListenersRef.current.add(listener);
      return () => {
        graphListenersRef.current.delete(listener);
      };
    },
    [],
  );

  /**
   * Opens the editor for a plot the person double-clicked.
   *
   * Hit-testing is done here rather than through an Excalidraw hook because the
   * canvas has no "element activated" event; the scene point and the image's
   * own bounds are enough, and topmost wins.
   */
  const handleDoubleClick = useCallback((event: MouseEvent<HTMLDivElement>) => {
    const api = apiRef.current;
    if (!api) return;
    // UI chrome (toolbars, buttons) shares this subtree; only the canvas is a
    // board gesture. Without this, double-clicking a control over an artifact
    // would open the editor.
    if (!(event.target instanceof HTMLCanvasElement)) return;

    const point = viewportCoordsToSceneCoords(
      { clientX: event.clientX, clientY: event.clientY },
      api.getAppState(),
    );
    const elements = api.getSceneElements();

    for (let index = elements.length - 1; index >= 0; index -= 1) {
      const element = elements[index]!;
      if (element.type !== "image") continue;

      const spec = graphSpecFromCustomData(element.customData);
      if (spec === null) continue;

      const inside =
        point.x >= element.x &&
        point.x <= element.x + element.width &&
        point.y >= element.y &&
        point.y <= element.y + element.height;
      if (!inside) continue;

      // The canvas treats a double-click on a selected image as "crop this".
      // This is a board gesture on an artifact, so it must win.
      event.preventDefault();
      event.stopPropagation();

      for (const listener of graphListenersRef.current) {
        listener({
          elementId: element.id,
          spec,
          latex: latexOf(element.customData),
        });
      }
      return;
    }
  }, []);

  /**
   * Writes the edited curve back as one ordinary element update.
   *
   * The file is installed before the element that points at it, and only the
   * element's own version and nonce move — so collaborators see the same graph
   * change rather than a second one appear, and undo steps back one value.
   */
  const commitGraph = useCallback(
    (elementId: string, spec: GraphSpec) => {
      const api = apiRef.current;
      if (!api) return;

      const current = api
        .getSceneElementsIncludingDeleted()
        .find((element) => element.id === elementId);
      if (!current) return;

      const drawn = renderGraph(spec, { title: latexOf(current.customData) });
      if (drawn === null) return;

      const now = Date.now();
      const fileId = `${elementId}-graph-${now}`;
      const file: SceneFile = {
        id: fileId,
        mimeType: "image/svg+xml",
        dataURL: svgDataUrl(drawn.svg),
        created: now,
        version: 1,
      };
      api.addFiles([toBinaryFile(file)]);

      const elements = api.getSceneElementsIncludingDeleted().map((element) => {
        if (element.id !== elementId) return element;

        return {
          ...bump(element, now),
          fileId,
          width: drawn.width,
          height: drawn.height,
          customData: graphCustomData(element.customData, spec),
        } as unknown as OrderedExcalidrawElement;
      });

      api.updateScene({
        elements,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });

      scanLocalChanges(api.getSceneElementsIncludingDeleted(), api.getFiles());
      scheduleOverview();
    },
    [scanLocalChanges, scheduleOverview],
  );

  /**
   * Renders the selected strokes as a crop the server can read.
   *
   * Authored light for the same reason an export is: recognition should see the
   * drawing, not this tab's theme. `null` covers every "nothing to send" case —
   * no selection, a selection the blackboard must not touch, a selection too
   * small to be a sketch, or a renderer that failed.
   */
  const cropSelection = useCallback(async (): Promise<StageCrop | null> => {
    const api = apiRef.current;
    if (!api) return null;

    const selection = readSelection();
    if (!selection?.readable) return null;
    if (selection.bounds.width < 2 || selection.bounds.height < 2) return null;

    const wanted = new Set(selection.elementIds);
    const elements = api
      .getSceneElements()
      .filter((element) => wanted.has(element.id));
    if (elements.length === 0) return null;

    const files = api.getFiles();
    const style = {
      ...api.getAppState(),
      exportBackground: true,
      viewBackgroundColor: SCENE_BACKGROUND.light,
      exportWithDarkMode: false,
    };

    try {
      const blob = await exportToBlob({
        elements,
        appState: style,
        files,
        mimeType: "image/png",
        // Zero, because the server maps normalised vertices into `bounds`: a
        // default export margin would put the pixels outside the box they are
        // measured against, and every recognised corner would sit a few units
        // off its ink.
        exportPadding: 0,
      });

      const image = await encodeCrop(blob);
      if (!image) return null;

      return { image, selection };
    } catch (error) {
      console.error("board recognition crop failed", error);
      return null;
    }
  }, [readSelection]);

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

      const elements = api
        .getSceneElementsIncludingDeleted()
        .map((element) => {
          if (remove.has(element.id)) return removed(element, now);

          // A label bound to a deleted container, or an arrow attached to it,
          // would otherwise survive the swap pointing at nothing. The canvas's
          // own delete action removes both; this is the same repair, without
          // pulling a second element into the selection's tombstone range.
          if (
            element.type === "text" &&
            element.containerId &&
            remove.has(element.containerId)
          ) {
            return removed(element, now);
          }

          if (element.type === "arrow") {
            const start = element.startBinding;
            const end = element.endBinding;
            const detachStart = start ? remove.has(start.elementId) : false;
            const detachEnd = end ? remove.has(end.elementId) : false;
            if (detachStart || detachEnd) {
              return {
                ...bump(element, now),
                startBinding: detachStart ? null : start,
                endBinding: detachEnd ? null : end,
              };
            }
          }

          return element;
        });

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
    [scanLocalChanges, scheduleOverview, publishSelection],
  );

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

      const applied = next.map((element) => {
        // A deletion ends any animation.
        if (element.isDeleted) {
          motion.drop(element.id);
          return element;
        }

        const remoteElement = remoteById.get(element.id);

        // Peers send only what changed, so an element missing from this packet is
        // one that is still where we drew it. If it is mid-ease, leave it alone:
        // dropping the motion here would freeze it at an intermediate position.
        if (!remoteElement) return element;

        // The local copy won the reconcile (it is newer), so there is nothing to
        // animate toward — animating would briefly undo the local edit on screen.
        if (!won.has(element.id)) {
          motion.drop(element.id);
          return element;
        }

        // While we are dragging something ourselves the remote copy would fight
        // the local gesture, so apply the packet as it stands.
        if (!canEase) {
          motion.drop(element.id);
          return element;
        }

        const target: ElementBox = {
          x: element.x,
          y: element.y,
          width: element.width,
          height: element.height,
        };

        const localElement = localById.get(element.id);
        const current =
          motion.currentOf(element.id) ??
          (localElement
            ? {
                x: localElement.x,
                y: localElement.y,
                width: localElement.width,
                height: localElement.height,
              }
            : target);

        const spread = boxSpread(current, target) * zoom;
        if (spread > GEOMETRY_SNAP_PX || spread <= GEOMETRY_SETTLE_PX) {
          motion.drop(element.id);
          return element;
        }

        motion.track(element.id, current, target);

        // Publish what has been drawn so far; the frame loop walks it to the
        // target, so the element never teleports on a packet boundary.
        return {
          ...element,
          x: current.x,
          y: current.y,
          width: current.width,
          height: current.height,
        } as typeof element;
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
    [getMotion, scheduleOverview],
  );

  const applyRemoteFiles = useCallback((incoming: SceneFile[]) => {
    if (incoming.length === 0) return;

    const api = apiRef.current;
    if (!api) {
      pendingRemoteFilesRef.current.push(...incoming);
      return;
    }

    api.addFiles(incoming.map(toBinaryFile));
  }, []);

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
    [],
  );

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

    const map = new Map<SocketId, Collaborator>();

    for (const view of collaboratorsRef.current) {
      const selectedElementIds: Record<string, true> = {};
      for (const id of view.selectedElementIds) selectedElementIds[id] = true;

      map.set(view.socketId as SocketId, {
        id: view.userId,
        socketId: view.socketId as SocketId,
        username: view.name,
        // Same palette as the presence chips, so an avatar and a cursor are
        // recognisably the same person. Agents are the exception: they take the
        // one achromatic pair, because a collaborator's hue means "a person".
        // Honoured by the fork's `getClientColor` (qqdraw divergence).
        color: colorForPeer({ userId: view.userId, kind: view.kind }),
        pointer: view.pointer
          ? {
              x: view.pointer.x,
              y: view.pointer.y,
              // The fork draws the peer's tool as its cursor; a peer that does
              // not say gets upstream's pointer. An agent always gets the
              // pointer: it is a colleague at the board, so it should look like
              // one, and the label it wears is its task. A 13px toolbar glyph
              // also turns to a smudge, which reads as a bug rather than as a
              // cursor.
              tool:
                view.kind === "agent" ? "pointer" : view.pointer.tool ?? "pointer",
            }
          : undefined,
        button: view.button,
        selectedElementIds,
      });
    }

    api.updateScene({
      collaborators: map,
      captureUpdate: CaptureUpdateAction.NEVER,
    });

    // Presence is invisible when it stops working, so say what reached the
    // canvas whenever the set of remote cursors changes. Dev only.
    if (process.env.NODE_ENV !== "production") {
      const summary = collaboratorsRef.current
        .map(
          (view) =>
            `${view.name}@${view.socketId.slice(0, 8)}${
              view.pointer
                ? `(${Math.round(view.pointer.x)},${Math.round(view.pointer.y)})`
                : "(no pointer)"
            }`,
        )
        .join(", ");
      if (summary !== loggedCursorsRef.current) {
        loggedCursorsRef.current = summary;
        console.debug(`[qqdraw] remote cursors: ${summary || "none"}`);
      }
    }
  }, [clearPendingFlush]);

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
    [applyRemoteElements, applyRemoteFiles, setCollaborators],
  );

  /** Panning or zooming: the minimap needs it, and so does anybody following. */
  const handleScroll = useCallback(() => {
    scheduleOverview();
    scheduleViewportPublish();
  }, [scheduleOverview, scheduleViewportPublish]);

  /**
   * One presence message describing the whole pointer. Every sender goes through
   * here so a tool change and a pointer move can never disagree about what the
   * other person is holding.
   */
  const sendPresenceNow = useCallback(() => {
    const pointer = lastPointerRef.current;
    transportRef.current.sendPresence({
      pointer: pointer
        ? { x: pointer.x, y: pointer.y, tool: activeToolRef.current }
        : null,
      button: buttonRef.current,
      selectedElementIds: selectedIdsRef.current,
    });
  }, []);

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
    [scanLocalChanges, sendPresenceNow, scheduleOverview, publishSelection],
  );

  const handlePointerUpdate = useCallback(
    (payload: {
      // `CollaboratorPointerTool` on the canvas side; ignored here because the
      // armed tool comes from `appState.activeTool`, which is the real one.
      pointer: { x: number; y: number; tool: string };
      button: "down" | "up";
    }) => {
      lastPointerRef.current = { x: payload.pointer.x, y: payload.pointer.y };
      buttonRef.current = payload.button;
      sendPresenceNow();
    },
    [sendPresenceNow],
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
      applyRemoteElements,
      applyRemoteFiles,
      applyRemoteViewport,
      addElements,
      exportScene,
      frameContent,
      publishViewport,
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
    const overviewListeners = overviewListenersRef.current;
    const viewportListeners = viewportListenersRef.current;

    return () => {
      if (sendTimerRef.current !== null) {
        window.clearTimeout(sendTimerRef.current);
      }
      motionRef.current?.clear();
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
      // The easing instance stops itself when the stage unmounts.
      unsubscribeFollowRef.current?.();
      unsubscribeFollowRef.current = null;
      clearPendingFlush();
    };
  }, [clearPendingFlush]);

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
