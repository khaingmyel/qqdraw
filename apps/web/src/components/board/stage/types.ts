import type {
  GraphSpec,
  PeerKind,
  PresenceState,
  SceneElement,
  SceneFile,
  ViewportBounds,
} from "@qqdraw/shared";
import type { BoardOverview } from "@/lib/board-overview";

/**
 * The wire-facing types the board components program against.
 *
 * Kept apart from the component so chrome (header, minimap, selection
 * actions) can import them without pulling in the canvas or Excalidraw.
 */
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

export type ExcalidrawStageProps = {
  transport: StageTransport;
  onReady: (handle: StageHandle) => void;
  /** Person-level follow target, for highlighting the chip that was clicked. */
  onFollowChange?: (userId: string | null) => void;
};
