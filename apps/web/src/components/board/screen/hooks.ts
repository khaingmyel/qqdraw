"use client";

import type {
  BoardComment,
  BoardMeta,
  BoardVisibility,
  ChatCursor,
  ChatMessage,
  Peer,
} from "@qqdraw/shared";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clientApi } from "@/lib/api";
import { ElementReveal } from "@/lib/collab/reveal";
import type { CollabSceneHandlers } from "@/lib/collab/use-collab";
import {
  clearLocalBoard,
  readLocalElements,
  readLocalFiles,
  takeClaim,
} from "@/lib/local-scene";
import type { CollaboratorView, StageHandle } from "../excalidraw-stage";
import { deliver, type PresenceRecord, type SceneMessage } from "./helpers";

/** The collab surface the chat drawer drives, so this module stays structural. */
type CollabChat = {
  chat: ChatMessage[];
  comments: BoardComment[];
  sendComment: (input: {
    id: string;
    parentId: string | null;
    x: number;
    y: number;
    body: string;
  }) => void;
  sendChat: (id: string, body: string) => void;
  requestOlderChat: (before: ChatCursor | null) => void;
};

/**
 * The header's title and visibility, and the two commits that write them.
 *
 * Both are owner-only, so a failure leaves the previous chip rather than
 * showing a lie about what the server holds.
 */
export function useBoardMeta({
  board,
  canManage,
}: {
  board: BoardMeta;
  canManage: boolean;
}) {
  const router = useRouter();

  const [title, setTitle] = useState(board.title);
  const [visibility, setVisibility] = useState(board.visibility);
  const [visibilityPending, setVisibilityPending] = useState(false);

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

  return {
    title,
    setTitle,
    visibility,
    visibilityPending,
    commitTitle,
    commitVisibility,
  };
}

/**
 * The bridge between the socket and the canvas: the stage handle, the queue
 * that holds messages until it exists, and the collaborators drawn on it.
 */
export function useSceneBridge({
  setTitle,
  setReadChat,
  setSceneReady,
}: {
  setTitle: (title: string) => void;
  setReadChat: (read: { id: string | null } | null) => void;
  setSceneReady: (ready: boolean) => void;
}) {
  /** The stage handle, held in state so the minimap can subscribe to it. */
  const [stage, setStage] = useState<StageHandle | null>(null);

  const stageRef = useRef<StageHandle | null>(null);
  /** Whether a welcome has arrived, so a late-mounting canvas knows to reveal. */
  const welcomedRef = useRef(false);
  const queuedRef = useRef<SceneMessage[]>([]);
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
    [enqueue, pushCollaborators, setReadChat, setSceneReady, setTitle],
  );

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
    [pushCollaborators, setSceneReady],
  );

  /** Point the stage at the current roster; called whenever peers change. */
  const syncPeers = useCallback(
    (peers: Peer[]) => {
      peersRef.current = peers;
      pushCollaborators();
    },
    [pushCollaborators],
  );

  /**
   * Forget every live connection, for a socket that stopped for good.
   *
   * A closed socket is in no room, so nobody's cursor on this canvas is live any
   * more. Clearing here keeps a removed tab from showing people it has left (and
   * stops it pushing a viewport to followers that are gone).
   */
  const clearPresence = useCallback(() => {
    presenceRef.current.clear();
    followersRef.current.clear();
    stageRef.current?.setFollowers([]);
    pushCollaborators();
  }, [pushCollaborators]);

  return { stage, stageRef, handlers, handleReady, syncPeers, clearPresence };
}

/** The comment and chat wiring, plus the counts their buttons draw. */
export function useBoardChat(
  collab: CollabChat,
  chatOpen: boolean,
  readChat: { id: string | null } | null,
  setChatOpen: (open: boolean) => void,
  setReadChat: (read: { id: string | null } | null) => void,
) {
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

  return {
    unreadChat,
    closeChat,
    toggleChat,
    createComment,
    replyToComment,
    sendChat,
    loadOlderChat,
    unresolvedComments,
  };
}

/**
 * A drawing made in this browser before there was an account.
 *
 * `/local` names the board that should receive it, and this screen takes that
 * name once — on the first frame that can carry it. That is after the welcome,
 * which is the earliest point the room accepts elements, and with the canvas
 * mounted, so the work lands where it can be seen instead of waiting behind a
 * loading chunk.
 */
export function useLocalClaim({
  boardId,
  sceneReady,
  stage,
}: {
  boardId: string;
  sceneReady: boolean;
  stage: StageHandle | null;
}): void {
  /** Whether this tab has already taken the local board's hand-over marker. */
  const claimRef = useRef(false);

  useEffect(() => {
    if (!sceneReady || !stage || claimRef.current) return;
    if (!takeClaim(boardId)) return;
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
  }, [boardId, sceneReady, stage]);
}
