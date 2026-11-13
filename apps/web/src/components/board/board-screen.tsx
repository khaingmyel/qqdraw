"use client";

import type {
  BoardMeta,
  Peer,
  PresenceState,
  SceneElement,
  SceneFile,
} from "@qqdraw/shared";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clientApi } from "@/lib/api";
import type { WelcomeMessage } from "@/lib/collab/connection";
import { useCollab, type CollabSceneHandlers } from "@/lib/collab/use-collab";
import { useIdentity } from "@/lib/identity";
import { useStoredFlag } from "@/lib/preferences";
import { BoardCanvas } from "./board-canvas";
import { BoardHeader } from "./board-header";
import { BoardMinimap } from "./board-minimap";
import type { CollaboratorView, StageHandle } from "./excalidraw-stage";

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

export function BoardScreen({ board }: { board: BoardMeta }) {
  const router = useRouter();
  const { identity, rename } = useIdentity();

  const [title, setTitle] = useState(board.title);
  const [hasScene, setHasScene] = useState(false);
  /** The stage handle, held in state so the minimap can subscribe to it. */
  const [stage, setStage] = useState<StageHandle | null>(null);
  const [minimapOpen, setMinimapOpen] = useStoredFlag("qqdraw-minimap", true);

  const stageRef = useRef<StageHandle | null>(null);
  const queuedRef = useRef<SceneMessage[]>([]);
  /** socketId → presence. Keyed by connection so two tabs are two cursors. */
  const presenceRef = useRef(new Map<string, PresenceRecord>());
  const peersRef = useRef<Peer[]>([]);
  const selfSocketRef = useRef<string | null>(null);

  const pushCollaborators = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const views: CollaboratorView[] = [];
    for (const [socketId, presence] of presenceRef.current) {
      if (socketId === selfSocketRef.current) continue;

      const peer = peersRef.current.find(
        (entry) => entry.userId === presence.userId,
      );
      views.push({
        socketId,
        userId: presence.userId,
        name: peer?.name ?? "Guest",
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

  const handlers = useMemo<CollabSceneHandlers>(
    () => ({
      onWelcome: (message) => {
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
        setHasScene(true);
        enqueue({ kind: "welcome", message });
        pushCollaborators();
      },
      onElements: (elements) => enqueue({ kind: "elements", elements }),
      onFiles: (files) => enqueue({ kind: "files", files }),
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
        if (!presenceRef.current.delete(socketId)) return;
        pushCollaborators();
      },
    }),
    [enqueue, pushCollaborators],
  );

  const collab = useCollab({ boardId: board.id, identity, handlers });

  useEffect(() => {
    peersRef.current = collab.peers;
    pushCollaborators();
  }, [collab.peers, pushCollaborators]);

  const handleReady = useCallback(
    (stage: StageHandle) => {
      stageRef.current = stage;
      setStage(stage);

      const queued = queuedRef.current.splice(0);
      for (const message of queued) deliver(stage, message);

      pushCollaborators();
    },
    [pushCollaborators],
  );

  const transport = {
    sendElements: (elements: SceneElement[]) => collab.sendElements(elements),
    sendFiles: (files: SceneFile[]) => collab.sendFiles(files),
    sendPresence: (presence: PresenceState) => collab.sendPresence(presence),
  };

  async function commitTitle() {
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      setTitle(board.title);
      return;
    }
    if (trimmed === board.title) return;

    try {
      const updated = await clientApi.renameBoard(board.id, trimmed);
      setTitle(updated.title);
      router.refresh();
    } catch {
      setTitle(board.title);
    }
  }

  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <BoardHeader
        boardId={board.id}
        title={title}
        onTitleChange={setTitle}
        onTitleCommit={() => void commitTitle()}
        status={collab.status}
        peers={collab.peers}
        self={identity}
        onRenameSelf={rename}
      />

      <main className="relative min-h-0 flex-1">
        <BoardCanvas transport={transport} onReady={handleReady} />

        <BoardMinimap
          stage={stage}
          open={minimapOpen}
          onToggle={() => setMinimapOpen(!minimapOpen)}
        />

        {!hasScene && collab.status !== "closed" ? (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <p className="rounded-panel border border-line bg-glass px-3 py-1.5 font-mono text-[11px] text-secondary shadow-floating backdrop-blur-md">
              Joining the board…
            </p>
          </div>
        ) : null}

        {collab.status === "reconnecting" ? (
          <div className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2">
            <p className="rounded-panel border border-line bg-glass px-3 py-1.5 font-mono text-[11px] text-secondary shadow-floating backdrop-blur-md">
              Connection lost — reconnecting…
            </p>
          </div>
        ) : null}
      </main>
    </div>
  );
}
