"use client";

import {
  STICKY_HEIGHT,
  STICKY_WIDTH,
  isTurnInFlight,
  scaffoldOption,
  stickyElements,
  type AiCapability,
  type BoardComment,
  type BoardMeta,
  type BoardVisibility,
  type Peer,
  type PresenceState,
  type ScaffoldTemplate,
  type SceneElement,
  type SceneFile,
  type ViewportBounds,
} from "@qqdraw/shared";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { clientApi } from "@/lib/api";
import type { WelcomeMessage } from "@/lib/collab/connection";
import { useCollab, type CollabSceneHandlers } from "@/lib/collab/use-collab";
import { ElementReveal } from "@/lib/collab/reveal";
import { useIdentity } from "@/lib/identity";
import {
  clearLocalBoard,
  readLocalElements,
  readLocalFiles,
  takeClaim,
} from "@/lib/local-scene";
import { useStoredFlag } from "@/lib/preferences";
import { BoardCanvas } from "./board-canvas";
import { BoardChatPanel, CHAT_PANEL_WIDTH } from "./board-chat-panel";
import { BoardCommentsLayer } from "./board-comments-layer";
import { BoardHeader } from "./board-header";
import { AgentDock } from "./agent-dock";
import { BoardMinimap } from "./board-minimap";
import { BoardOutlinePanel } from "./board-outline-panel";
import { BoardSkeleton } from "./board-skeleton";
import { BoardHelpButton } from "./board-help-button";
import { SelectionActions } from "./selection-actions";
import { GraphEditor } from "./graph-editor";
import { BoardClosed } from "./board-closed";
import { JoinWaiting } from "./join-waiting";
import type { CollaboratorView, ExportFormat, StageGraph, StageHandle } from "./excalidraw-stage";

type SceneMessage =
  | { kind: "welcome"; message: WelcomeMessage }
  | { kind: "elements"; elements: SceneElement[] }
  | { kind: "files"; files: SceneFile[] };

/** Presence as this screen tracks it: one record per open connection. */
type PresenceRecord = PresenceState & { userId: string };

function deliver(stage: StageHandle, message: SceneMessage): void {
  switch (message.kind) {
    case "welcome":
      stage.applyWelcome({
        elements: message.message.elements,
        files: message.message.files,
      });
      break;
    case "elements":
      stage.applyRemoteElements(message.elements);
      break;
    case "files":
      stage.applyRemoteFiles(message.files);
      break;
  }
}

/** Chrome button on the bottom-right control grid, shared by the two panels. */
function ClusterButton({
  active,
  label,
  badge,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  /**
   * A count worth drawing on the button: things that happened while this
   * control's panel was closed. `undefined` or zero draws nothing.
   */
  badge?: number;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={`relative grid size-7 place-items-center rounded-control border border-line shadow-floating backdrop-blur-md transition-colors ${
        active
          ? "bg-surface-active text-ink"
          : "bg-glass text-secondary hover:bg-surface-active hover:text-ink"
      }`}
    >
      {children}
      {badge !== undefined && badge > 0 ? (
        // Sat on the button's top-left corner, clear of the canvas underneath it
        // and hidden from the accessible tree: the count is already in the
        // button's own label, so announcing it twice would be noise.
        <span
          aria-hidden="true"
          className="absolute -top-1.5 -left-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-ink px-1 font-mono text-[9px] leading-none tabular-nums text-surface ring-2 ring-canvas"
        >
          {badge > 9 ? "9+" : badge}
        </span>
      ) : null}
    </button>
  );
}

export function BoardScreen({
  board,
  canManage,
  ai,
}: {
  board: BoardMeta;
  /** Owner-only: title and visibility are the owner's call. */
  canManage: boolean;
  /** What this caller may do with the agent, resolved by the server. */
  ai: AiCapability;
}) {
  const router = useRouter();
  const { identity, rename } = useIdentity();

  const [title, setTitle] = useState(board.title);
  const [visibility, setVisibility] = useState(board.visibility);
  const [visibilityPending, setVisibilityPending] = useState(false);
  /**
   * Whether the room's snapshot is on the canvas.
   *
   * Two things happen in the same moment when a board opens: the canvas mounts
   * at the scene origin, and the snapshot arrives and frames the work. Painting
   * both makes the first thing a person sees an empty grid teleporting into their
   * diagram, so the canvas is held back until the elements are in it and then
   * dissolved in already framed. Set only after the welcome has been delivered —
   * not when it arrives, since the canvas may still be loading its chunk.
   */
  const [sceneReady, setSceneReady] = useState(false);
  /** The stage handle, held in state so the minimap can subscribe to it. */
  const [stage, setStage] = useState<StageHandle | null>(null);
  const [minimapOpen, setMinimapOpen] = useStoredFlag("qqdraw-minimap", true);
  /** The plot a double-click opened, if any. */
  const [graph, setGraph] = useState<StageGraph | null>(null);
  /** Whether the section list is open. A panel over the canvas, not a route. */
  const [outlineOpen, setOutlineOpen] = useState(false);
  /** Whether the next canvas click drops a comment pin. */
  const [commentMode, setCommentMode] = useState(false);
  /** The unsent pin's scene position while its composer is open. */
  const [commentDraft, setCommentDraft] = useState<{
    x: number;
    y: number;
  } | null>(null);
  /** The thread whose card is open, if any. */
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  /**
   * What this tab has read, for the unread badge on the chat button.
   *
   * Holds the newest line that was on screen when the drawer was last open.
   * `null` means "nothing has been read yet", so the back-log a `welcome`
   * brings is not reported as news; `{ id: null }` means the board was silent
   * when it was read, so everything above it arrived afterwards. Written only
   * when the reader acts — opening, closing, or a new snapshot — because an
   * effect that sets state per arriving line is a render per message for a
   * number that can be counted from the list instead.
   */
  const [readChat, setReadChat] = useState<{ id: string | null } | null>(null);
  /** Person whose viewport we are mirroring, for the chip highlight. */
  const [followingUserId, setFollowingUserId] = useState<string | null>(null);

  const stageRef = useRef<StageHandle | null>(null);
  /** Whether a welcome has arrived, so a late-mounting canvas knows to reveal. */
  const welcomedRef = useRef(false);
  const queuedRef = useRef<SceneMessage[]>([]);
  /** Whether this tab has already taken the local board's hand-over marker. */
  const claimRef = useRef(false);
  /** socketId → presence. Keyed by connection so two tabs are two cursors. */
  const presenceRef = useRef(new Map<string, PresenceRecord>());
  const peersRef = useRef<Peer[]>([]);
  const selfSocketRef = useRef<string | null>(null);
  /** Connections following this tab. The stage pushes its viewport for them. */
  const followersRef = useRef(new Set<string>());

  const pushCollaborators = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const views: CollaboratorView[] = [];
    for (const [socketId, presence] of presenceRef.current) {
      if (socketId === selfSocketRef.current) continue;

      // A member who has not moved a pointer has no cursor to draw and nothing
      // to follow, so they do not belong in the canvas's collaborator list —
      // which is what its avatars are: the people you can jump to. Someone
      // merely present (the welcome lists every member, admitted or not moving)
      // is in the roster the header shows, not here. A selection counts, since
      // that is drawn on the canvas even before the pointer moves.
      if (!presence.pointer && (presence.selectedElementIds?.length ?? 0) === 0) {
        continue;
      }

      const peer = peersRef.current.find(
        (entry) => entry.userId === presence.userId,
      );
      views.push({
        socketId,
        userId: presence.userId,
        name: peer?.name ?? "Guest",
        kind: peer?.kind,
        pointer: presence.pointer,
        button: presence.button,
        selectedElementIds: presence.selectedElementIds,
      });
    }

    stage.setCollaborators(views);
  }, []);

  const enqueue = useCallback(
    (message: SceneMessage) => {
      const stage = stageRef.current;
      if (!stage) {
        // The canvas mounts after the socket can say hello; hold messages in
        // order until it is ready.
        queuedRef.current.push(message);
        return;
      }
      deliver(stage, message);
    },
    [],
  );

  /**
   * Where agent elements are handed over one at a time.
   *
   * Built in an effect rather than during render: it outlives renders, and the
   * callback it holds reaches for the stage, which is not something render is
   * allowed to touch.
   */
  const revealRef = useRef<ElementReveal | null>(null);
  useEffect(() => {
    const reveal = new ElementReveal((elements) =>
      enqueue({ kind: "elements", elements }),
    );
    revealRef.current = reveal;

    return () => {
      reveal.discard();
      revealRef.current = null;
    };
  }, [enqueue]);

  const handlers = useMemo<CollabSceneHandlers>(
    () => ({
      onWelcome: (message) => {
        // The snapshot is authoritative, so anything still waiting to be
        // revealed is already in it — and revealing it now would re-apply an
        // older copy over the newer one.
        revealRef.current?.discard();

        // The welcome carries the room's current title, which may be newer than
        // the one this page was rendered with.
        setTitle(message.board.title);
        selfSocketRef.current = message.self.socketId;
        presenceRef.current = new Map(
          Object.entries(message.presence).map(([socketId, entry]) => [
            socketId,
            {
              userId: entry.userId,
              pointer: entry.pointer,
              button: entry.button,
              selectedElementIds: entry.selectedElementIds,
            },
          ]),
        );
        setReadChat({ id: message.chat?.at(-1)?.id ?? null });
        enqueue({ kind: "welcome", message });

        // The snapshot is on the canvas from here — but only if there is a canvas
        // yet. When the dynamic chunk is still loading, `handleReady` flushes the
        // queue and reveals instead, or the board would dissolve in empty and
        // then frame itself a moment later.
        welcomedRef.current = true;
        if (stageRef.current) setSceneReady(true);

        pushCollaborators();
      },
      onElements: (elements, _from, agent) => {
        // A worker's batch is a whole region, built in draw order; a person's is
        // the diff they just made. Only the first is worth drawing in.
        const reveal = revealRef.current;
        if (agent && reveal) {
          reveal.push(elements);
          return;
        }

        // A deletion can arrive while an agent batch is still painting — an
        // undo, most often. Those elements must leave the queue too, or the rest
        // of the batch lands after the tombstone.
        if (reveal) {
          const removed = elements
            .filter((element) => element.isDeleted === true)
            .map((element) => String(element.id));
          if (removed.length > 0) reveal.drop(new Set(removed));
        }

        enqueue({ kind: "elements", elements });
      },
      onFiles: (files) => enqueue({ kind: "files", files }),
      onBoardTitle: (nextTitle) => setTitle(nextTitle),
      onPresence: (message) => {
        presenceRef.current.set(message.socketId, {
          userId: message.userId,
          pointer: message.pointer,
          button: message.button,
          selectedElementIds: message.selectedElementIds,
        });
        pushCollaborators();
      },
      onPeerLeft: (socketId) => {
        // A follower that disconnects must stop being pushed to; its socket is
        // gone, so nothing else will tell us.
        if (followersRef.current.delete(socketId)) {
          stageRef.current?.setFollowers([...followersRef.current]);
        }
        if (!presenceRef.current.delete(socketId)) return;
        pushCollaborators();
      },
      onFollow: ({ from, target, action }) => {
        // We only care when *this* tab is the one being followed.
        if (target !== selfSocketRef.current) return;

        if (action === "follow") followersRef.current.add(from);
        else followersRef.current.delete(from);

        stageRef.current?.setFollowers([...followersRef.current]);
      },
      onViewport: ({ from, bounds }) => {
        stageRef.current?.applyRemoteViewport(from, bounds);
      },
    }),
    [enqueue, pushCollaborators],
  );

  const collab = useCollab({ boardId: board.id, identity, handlers });

  /**
   * Pins a new comment where the canvas was clicked. The id is this tab's, so the
   * server's echo replaces the same row rather than adding a second one.
   */
  const createComment = useCallback(
    (x: number, y: number, body: string) => {
      collab.sendComment({
        id: crypto.randomUUID(),
        parentId: null,
        x,
        y,
        body,
      });
    },
    [collab],
  );

  const replyToComment = useCallback(
    (root: BoardComment, body: string) => {
      // A reply carries its root's position: the room already knows the thread,
      // but a client that has not drawn the root yet still places it correctly.
      collab.sendComment({
        id: crypto.randomUUID(),
        parentId: root.id,
        x: root.x,
        y: root.y,
        body,
      });
    },
    [collab],
  );

  const sendChat = useCallback(
    (body: string) => collab.sendChat(crypto.randomUUID(), body),
    [collab],
  );

  /**
   * Walks the conversation backwards one page at a time.
   *
   * The cursor is the oldest line this tab holds, not the oldest line that
   * exists: a page is "everything before what I can see", which is what keeps
   * two readers on different pages from pulling the same one twice.
   */
  const loadOlderChat = useCallback(() => {
    const oldest = collab.chat[0];
    collab.requestOlderChat(
      oldest ? { createdAt: oldest.createdAt, id: oldest.id } : null,
    );
  }, [collab]);

  const unresolvedComments = useMemo(
    () =>
      collab.comments.filter(
        (comment: BoardComment) => comment.parentId === null && !comment.resolved,
      ).length,
    [collab.comments],
  );

  /**
   * Chat that arrived while the drawer was closed.
   *
   * Counted from the list rather than accumulated: a burst of lines, a page of
   * older history and a reconnect all reshape the same array, and the gap after
   * the id that was last on screen is the only number that cannot drift from
   * what the drawer will actually show. A page landing above the reader leaves
   * the count untouched, and an id that is no longer in the window (a reconnect
   * replaced it) reads as zero rather than as the whole back-log.
   */
  const unreadChat = useMemo(() => {
    if (chatOpen || readChat === null) return 0;
    if (readChat.id === null) return collab.chat.length;

    const index = collab.chat.findIndex((entry) => entry.id === readChat.id);
    return index < 0 ? 0 : collab.chat.length - index - 1;
  }, [chatOpen, readChat, collab.chat]);

  const chatLabel = chatOpen
    ? "Close chat"
    : unreadChat > 0
      ? `Open chat (${unreadChat} new ${unreadChat === 1 ? "message" : "messages"})`
      : "Open chat";

  /**
   * Opening shows the conversation, so the badge goes away on its own; closing
   * is the moment that has to be written down, or everything read while the
   * drawer was open would come back as unread.
   */
  const closeChat = (): void => {
    setReadChat({ id: collab.chat.at(-1)?.id ?? null });
    setChatOpen(false);
  };

  const toggleChat = (): void => {
    if (chatOpen) closeChat();
    else setChatOpen(true);
  };

  /**
   * A guest at the door: the socket is open but the board has not let them in.
   * Nothing in the room belongs to them yet, so the canvas chrome steps aside.
   */
  const waiting = collab.pending;

  /**
   * A socket that stopped for good: kicked, refused, banned, or a board that is
   * gone. Not the same as reconnecting — the client is not trying any more, so
   * the tab has to leave the room on screen as well as on the wire.
   */
  const closed = collab.status === "closed" ? collab.closedCode : null;

  // The server knows which connections are anonymous and says so; a guest's id
  // is the server's own, so this can no longer be inferred by comparison.
  const isGuest = collab.selfGuest === true;

  useEffect(() => {
    peersRef.current = collab.peers;
    pushCollaborators();
  }, [collab.peers, pushCollaborators]);

  // A closed socket is in no room, so nobody's cursor on this canvas is live any
  // more. Clearing here keeps a removed tab from showing people it has left (and
  // stops it pushing a viewport to followers that are gone).
  useEffect(() => {
    if (collab.status !== "closed") return;
    presenceRef.current.clear();
    followersRef.current.clear();
    stageRef.current?.setFollowers([]);
    pushCollaborators();
  }, [collab.status, pushCollaborators]);

  // A double-clicked plot opens the editor; a new stage re-subscribes.
  useEffect(() => {
    if (!stage) return;
    return stage.subscribeGraph(setGraph);
  }, [stage]);

  const handleReady = useCallback(
    (stage: StageHandle) => {
      stageRef.current = stage;
      setStage(stage);

      const queued = queuedRef.current.splice(0);
      for (const message of queued) deliver(stage, message);

      // A welcome that arrived before the canvas existed was queued and has just
      // been applied, so this is the first frame that is safe to show.
      if (welcomedRef.current) setSceneReady(true);

      pushCollaborators();
    },
    [pushCollaborators],
  );

  /**
   * A drawing made in this browser before there was an account.
   *
   * `/local` names the board that should receive it, and this screen takes that
   * name once — on the first frame that can carry it. That is after the welcome,
   * which is the earliest point the room accepts elements, and with the canvas
   * mounted, so the work lands where it can be seen instead of waiting behind a
   * loading chunk.
   */
  useEffect(() => {
    if (!sceneReady || !stage || claimRef.current) return;
    if (!takeClaim(board.id)) return;
    claimRef.current = true;

    const elements = readLocalElements();
    void readLocalFiles().then((files) => {
      // Files go in first: adding the elements is what diffs the scene, and that
      // same diff is when an image's bytes are sent.
      if (files.length > 0) stage.applyRemoteFiles(files);
      if (elements.length === 0) return;

      stage.addElements(elements);
      stage.frameContent(elements);

      // The cloud board is the board now. Keeping the local copy would make the
      // next visit to `/local` look like nothing had been kept.
      void clearLocalBoard();
    });
  }, [board.id, sceneReady, stage]);

  /**
   * Opens a blank template where the asker is looking.
   *
   * The ask carries the plan, so the room draws it without a model call: the
   * layout is already decided by the catalog, and what the turn adds is the
   * things that make it look made rather than pasted — a frame, cursors, and one
   * undo for the whole template.
   */
  const pickTemplate = useCallback(
    (template: ScaffoldTemplate) => {
      collab.sendAsk(
        scaffoldOption(template).name,
        stageRef.current?.visibleBounds() ?? undefined,
        { mode: "scaffold", scaffold: { template } },
      );
    },
    [collab],
  );

  /** Stable, so the panel's Escape listener is bound once per open. */
  const closeOutline = useCallback(() => setOutlineOpen(false), []);

  /** A blank note in the middle of what this person can see. */
  const addSticky = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const view = stage.visibleBounds();
    const centre = view
      ? { x: view.x + view.width / 2, y: view.y + view.height / 2 }
      : { x: 0, y: 0 };

    stage.addElements(
      stickyElements({
        // Unique per note, so two quick clicks cannot collide — the id seeds both
        // the box and its words.
        id: crypto.randomUUID(),
        x: Math.round(centre.x - STICKY_WIDTH / 2),
        y: Math.round(centre.y - STICKY_HEIGHT / 2),
      }),
      // Selected, so the new note is visibly the one you just made, and so it is
      // the thing the next keystroke or drag acts on.
      { select: true },
    );
  }, []);

  /**
   * Downloads the board this tab is rendering.
   *
   * The only surface here with no agent equivalent: the file comes from this
   * tab's canvas, and the server holds elements rather than pictures.
   */
  const exportBoard = useCallback(
    async (format: ExportFormat) => {
      const blob = await stageRef.current?.exportScene(format);
      if (!blob) return;

      const extension = format === "json" ? "excalidraw" : format;
      const slug =
        title
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "") || "board";

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${slug}.${extension}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    },
    [title],
  );

  const transport = {
    sendElements: (elements: SceneElement[]) => collab.sendElements(elements),
    sendFiles: (files: SceneFile[]) => collab.sendFiles(files),
    sendPresence: (presence: PresenceState) => collab.sendPresence(presence),
    sendFollow: (target: string, action: "follow" | "unfollow") =>
      collab.sendFollow(target, action),
    sendViewport: (bounds: ViewportBounds) => collab.sendViewport(bounds),
  };

  /**
   * Chip click: follow that person's cursor, or stop if it is already them.
   * Following is per connection, so a person with several tabs is represented
   * by whichever one the socket map answers with first.
   */
  const followUser = useCallback(
    (userId: string) => {
      const stage = stageRef.current;
      if (!stage) return;

      if (userId === followingUserId) {
        stage.follow(null);
        return;
      }

      const socketId = collab.socketIdFor(userId);
      if (!socketId) return;

      const name =
        collab.peers.find((peer) => peer.userId === userId)?.name ?? "Guest";
      stage.follow({ socketId, name });
    },
    [collab, followingUserId],
  );

  async function commitTitle() {
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      setTitle(board.title);
      return;
    }
    if (trimmed === board.title) return;

    try {
      const updated = await clientApi.updateBoard(board.id, { title: trimmed });
      setTitle(updated.title);
      router.refresh();
    } catch {
      setTitle(board.title);
    }
  }

  /**
   * Flipping visibility is one PATCH; the server also evicts anyone who is no
   * longer allowed, so this only has to keep the local chip honest. A failure
   * leaves the state untouched rather than showing a lie.
   */
  async function commitVisibility() {
    if (!canManage || visibilityPending) return;

    const next: BoardVisibility =
      visibility === "private" ? "public" : "private";

    setVisibilityPending(true);
    try {
      const updated = await clientApi.updateBoard(board.id, {
        visibility: next,
      });
      setVisibility(updated.visibility);
      router.refresh();
    } catch {
      // Keep the previous chip; the board did not change.
    } finally {
      setVisibilityPending(false);
    }
  }

  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <BoardHeader
        boardId={board.id}
        ownerId={board.ownerId}
        title={title}
        onTitleChange={setTitle}
        onTitleCommit={() => void commitTitle()}
        status={collab.status}
        peers={collab.peers}
        selfUserId={collab.selfUserId}
        isGuest={isGuest}
        selfName={identity?.name ?? "Guest"}
        onRenameSelf={rename}
        followingUserId={followingUserId}
        onFollowUser={followUser}
        visibility={visibility}
        canManage={canManage}
        visibilityPending={visibilityPending}
        onToggleVisibility={() => void commitVisibility()}
        waiting={waiting !== null}
        requests={collab.requests}
        onApproveGuest={collab.approveGuest}
        onDenyGuest={collab.denyGuest}
        agentBusy={isTurnInFlight(collab.agentTurn)}
        onPickTemplate={pickTemplate}
        outlineOpen={outlineOpen}
        onToggleOutline={() => setOutlineOpen((open) => !open)}
        onExport={(format) => void exportBoard(format)}
      />

      <main className="relative min-h-0 flex-1">
        {/*
          The canvas and everything that floats over it arrive as one surface —
          dissolved in once the room has said what is on the board (see
          `sceneReady`). Holding the whole layer back is what keeps this chrome
          from appearing over a placeholder that has nothing to show yet, and
          what keeps the work from being framed a moment after it is seen.
        */}
        <div
          className={`absolute inset-0 transition-opacity duration-200 ease-out motion-reduce:transition-none ${
            sceneReady ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <BoardCanvas
            transport={transport}
            onReady={handleReady}
            onFollowChange={setFollowingUserId}
          />

          {waiting === null && closed === null ? (
            <>
              {/* Pins and their cards sit over the canvas but under the app's
                  chrome, so a pin near a corner cannot cover a control. */}
              <BoardCommentsLayer
                stage={stage}
                comments={collab.comments}
                placing={commentMode}
                draft={commentDraft}
                activeId={activeThreadId}
                onActiveChange={setActiveThreadId}
                onDraftChange={setCommentDraft}
                onCancelPlace={() => setCommentMode(false)}
                onCreate={createComment}
                onReply={replyToComment}
                onResolve={(id, resolved) =>
                  collab.sendResolveComment(id, resolved)
                }
                onDelete={(id) => collab.deleteComment(id)}
              />

              {/*
                One cluster in the bottom-right corner: the minimap (map, then its
                toggle) and the shortcut sheet's button, all on the 28px control
                grid. Excalidraw's own help island is hidden, so this corner is
                the app's.

                The chat drawer owns the right edge while it is open, so the
                cluster steps left of it rather than being painted over: the chat
                toggle stays the way to close it, and the comment and minimap
                buttons stay reachable. On a screen too narrow to hold both, the
                drawer is the whole board and the cluster goes with it.
              */}
              <div
                className={`absolute bottom-3 z-30 flex flex-col items-end gap-2 transition-[right] duration-200 ease-out motion-reduce:transition-none max-sm:bottom-[5.5rem] [@media(max-height:34rem)]:bottom-[5.5rem] [@media(max-height:34rem)]:flex-row [@media(max-height:34rem)]:items-center ${
                  chatOpen ? "max-[25rem]:hidden" : ""
                }`}
                style={{
                  right: chatOpen
                    ? `calc(${CHAT_PANEL_WIDTH} + 0.75rem)`
                    : "0.75rem",
                }}
              >
                <ClusterButton
                  active={chatOpen}
                  label={chatLabel}
                  badge={unreadChat}
                  onClick={toggleChat}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M4 5.5h16v10H9l-4 3.5v-3.5H4z" />
                  </svg>
                </ClusterButton>

                <ClusterButton
                  active={false}
                  label="Add a note"
                  onClick={addSticky}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 4h14v10l-5 5H5z" />
                    <path d="M14 19v-5h5" />
                  </svg>
                </ClusterButton>

                <ClusterButton
                  active={commentMode}
                  label={
                    commentMode
                      ? "Cancel comment"
                      : `Leave a comment${
                          unresolvedComments > 0 ? ` (${unresolvedComments} open)` : ""
                        }`
                  }
                  onClick={() => {
                    if (commentMode) setCommentDraft(null);
                    setCommentMode((on) => !on);
                    setActiveThreadId(null);
                  }}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z" />
                    <circle cx="12" cy="11" r="2" />
                  </svg>
                </ClusterButton>

                {/* No minimap on a phone, or on any short viewport: Excalidraw's
                    mobile toolbar runs along the bottom edge there, and the
                    preview is 174px of canvas that is already scarce. The board
                    is its own map at that size. */}
                <div className="hidden sm:block [@media(max-height:34rem)]:hidden">
                  <BoardMinimap
                    stage={stage}
                    open={minimapOpen}
                    onToggle={() => setMinimapOpen(!minimapOpen)}
                  />
                </div>
                {/* Off on anything you cannot type on: this opens the
                    keyboard-shortcut sheet. It also buys the agent dock the
                    height it needs above Excalidraw's own toolbar. */}
                <div className="hidden sm:block [@media(pointer:coarse)]:hidden">
                  <BoardHelpButton />
                </div>
              </div>

              {/*
                The selection action, rendered only while it can act (see the
                component). The gate is stricter than the dock's: the dock also
                shows for a guest `reason: "sign-in"` as the way in, but a clean
                up spends a model call with no prompt to explain itself, so it
                needs a signed-in account the platform actually allows
                (`reason === null`). The server re-gates the call regardless.
              */}
              <SelectionActions
                stage={stage}
                boardId={board.id}
                enabled={ai.reason === null}
              />

              {graph !== null ? (
                <GraphEditor
                  key={graph.elementId}
                  graph={graph}
                  onClose={() => setGraph(null)}
                  onCommit={(spec) => {
                    stage?.commitGraph(graph.elementId, spec);
                    setGraph(null);
                  }}
                />
              ) : null}

              <BoardOutlinePanel
                stage={stage}
                open={outlineOpen}
                onClose={closeOutline}
              />

              <BoardChatPanel
                open={chatOpen}
                messages={collab.chat}
                hasOlder={collab.chatHasOlder}
                loadingOlder={collab.loadingChatHistory}
                onClose={closeChat}
                onSend={sendChat}
                onLoadOlder={loadOlderChat}
              />

              {/*
                Docked opposite the minimap and above Excalidraw's own footer, so
                the two overlays never fight for the same corner.

                The dock is shown while the platform has the agent on, or while a
                turn is still on screen. A signed-in account outside the
                allow-list never gets it; the WS handler refuses the turn as well.
              */}
              {ai.reason !== "not-whitelisted" &&
              (ai.enabled || collab.agentTurn) ? (
                // The chat drawer is 22rem of the right edge and the dock is up
                // to 30rem from the left, so below about 54rem the two cannot
                // share the canvas — the drawer is the whole board there, and
                // the dock would otherwise float over it (it is painted last at
                // the same z-index, so it would win). The cluster steps aside
                // instead of hiding because it is only 28px wide.
                <div
                  className={`absolute bottom-16 left-3 z-30 flex justify-start max-sm:right-12 max-sm:bottom-[5.5rem] [@media(max-height:34rem)]:bottom-[5.5rem] ${
                    chatOpen ? "max-[54rem]:hidden" : ""
                  }`}
                >
                  <AgentDock
                    turn={collab.agentTurn}
                    notice={collab.notice}
                    onAsk={(prompt) =>
                      // Where this tab is looking, so the turn is drawn in front of
                      // the person who asked rather than at the scene origin.
                      collab.sendAsk(
                        prompt,
                        stageRef.current?.visibleBounds() ?? undefined,
                      )
                    }
                    onDismissNotice={collab.dismissNotice}
                    onUndo={collab.sendRevert}
                    onStop={collab.sendCancel}
                    canStop={
                      collab.agentTurn !== null &&
                      collab.agentTurn.by === collab.selfUserId
                    }
                  />
                </div>
              ) : null}

              {!sceneReady && waiting === null && closed === null ? (
                <p className="sr-only" role="status">
                  Opening the board
                </p>
              ) : null}

              {collab.status === "reconnecting" ? (
                <div className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 max-sm:top-[6.5rem] max-sm:bottom-auto [@media(max-height:34rem)]:top-[6.5rem] [@media(max-height:34rem)]:bottom-auto">
                  <p className="rounded-panel border border-line bg-glass px-3 py-1.5 font-mono text-[11px] text-secondary shadow-floating backdrop-blur-md">
                    Connection lost — reconnecting…
                  </p>
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        {waiting ? (
          <JoinWaiting
            host={waiting.host}
            name={waiting.self.name}
            onRename={rename}
          />
        ) : closed !== null ? (
          <BoardClosed
            code={closed}
            denied={collab.notice?.code === "join-denied"}
          />
        ) : (
          // The placeholder owns its own exit: it is here from the first frame,
          // and fades out once the board is on the canvas behind it.
          <BoardSkeleton ready={sceneReady} />
        )}
      </main>
    </div>
  );
}
