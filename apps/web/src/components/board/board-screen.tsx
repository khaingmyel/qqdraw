"use client";

import {
  isTurnInFlight,
  scaffoldOption,
  type AiCapability,
  type BoardMeta,
  type PresenceState,
  type ScaffoldTemplate,
  type SceneElement,
  type SceneFile,
  type ViewportBounds,
} from "@qqdraw/shared";
import { useCallback, useEffect, useState } from "react";
import { useCollab } from "@/lib/collab/use-collab";
import { useIdentity } from "@/lib/identity";
import { useStoredFlag } from "@/lib/preferences";
import { BoardCanvas } from "./board-canvas";
import { BoardChatPanel } from "./board-chat-panel";
import { BoardCommentsLayer } from "./board-comments-layer";
import { BoardHeader } from "./board-header";
import { BoardOutlinePanel } from "./board-outline-panel";
import { SelectionActions } from "./selection-actions";
import { GraphEditor } from "./graph-editor";
import type { StageGraph } from "./excalidraw-stage";
import { ControlCluster } from "./screen/controls";
import { addStickyNote, exportBoard } from "./screen/helpers";
import {
  useBoardChat,
  useBoardMeta,
  useLocalClaim,
  useSceneBridge,
} from "./screen/hooks";
import { AgentDockLayer, BoardFallback, ReconnectNotice } from "./screen/panels";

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
  const { identity, rename } = useIdentity();

  const {
    title,
    setTitle,
    visibility,
    visibilityPending,
    commitTitle,
    commitVisibility,
  } = useBoardMeta({ board, canManage });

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

  const { stage, stageRef, handlers, handleReady, syncPeers, clearPresence } =
    useSceneBridge({ setTitle, setReadChat, setSceneReady });

  const collab = useCollab({ boardId: board.id, identity, handlers });

  const {
    unreadChat,
    closeChat,
    toggleChat,
    createComment,
    replyToComment,
    sendChat,
    loadOlderChat,
    unresolvedComments,
  } = useBoardChat(collab, chatOpen, readChat, setChatOpen, setReadChat);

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
    syncPeers(collab.peers);
  }, [collab.peers, syncPeers]);

  // A closed socket is in no room, so nobody's cursor on this canvas is live any
  // more. Clearing here keeps a removed tab from showing people it has left (and
  // stops it pushing a viewport to followers that are gone).
  useEffect(() => {
    if (collab.status !== "closed") return;
    clearPresence();
  }, [collab.status, clearPresence]);

  // A double-clicked plot opens the editor; a new stage re-subscribes.
  useEffect(() => {
    if (!stage) return;
    return stage.subscribeGraph(setGraph);
  }, [stage]);

  useLocalClaim({ boardId: board.id, sceneReady, stage });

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
    [collab, stageRef],
  );

  /** Stable, so the panel's Escape listener is bound once per open. */
  const closeOutline = useCallback(() => setOutlineOpen(false), []);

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
    [collab, followingUserId, stageRef],
  );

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
        onExport={(format) => void exportBoard(stageRef.current, title, format)}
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

              <ControlCluster
                chatOpen={chatOpen}
                unreadChat={unreadChat}
                onToggleChat={toggleChat}
                commentMode={commentMode}
                unresolvedComments={unresolvedComments}
                onToggleComment={() => {
                  if (commentMode) setCommentDraft(null);
                  setCommentMode((on) => !on);
                  setActiveThreadId(null);
                }}
                onAddSticky={() => addStickyNote(stageRef.current)}
                stage={stage}
                minimapOpen={minimapOpen}
                onToggleMinimap={() => setMinimapOpen(!minimapOpen)}
              />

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
                <AgentDockLayer
                  chatOpen={chatOpen}
                  turn={collab.agentTurn}
                  notice={collab.notice}
                  canStop={
                    collab.agentTurn !== null &&
                    collab.agentTurn.by === collab.selfUserId
                  }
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
                />
              ) : null}

              {!sceneReady && waiting === null && closed === null ? (
                <p className="sr-only" role="status">
                  Opening the board
                </p>
              ) : null}

              {collab.status === "reconnecting" ? <ReconnectNotice /> : null}
            </>
          ) : null}
        </div>

        <BoardFallback
          waiting={waiting}
          closed={closed}
          ready={sceneReady}
          denied={collab.notice?.code === "join-denied"}
          onRename={rename}
        />
      </main>
    </div>
  );
}
