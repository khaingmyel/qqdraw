import type { ClientMessage, PresenceState } from "@qqdraw/shared";
import { env } from "../env.ts";
import type { Room } from "./rooms.ts";
import { type ActiveSession, send } from "./state.ts";

/** For a limit a person reads, not a number a machine parses. */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

type ElementsMessage = Extract<ClientMessage, { t: "elements" }>;
type FilesMessage = Extract<ClientMessage, { t: "files" }>;
type PresenceMessage = Extract<ClientMessage, { t: "presence" }>;
type FollowMessage = Extract<ClientMessage, { t: "follow" }>;
type ViewportMessage = Extract<ClientMessage, { t: "viewport" }>;

export function handleElements(
  session: ActiveSession,
  message: ElementsMessage,
  room: Room,
): void {
  const { accepted, rejected, dropped } = room.applyElements(message.elements);

  if (accepted.length > 0) {
    room.broadcast(
      { t: "elements", elements: accepted, from: session.userId },
      session.socketId,
    );
  }

  // Tell the author which of their edits lost, so their optimistic local
  // state converges with the room instead of drifting.
  if (rejected.length > 0) {
    send(session, { t: "elements", elements: rejected, from: "server" });
  }

  // The board is full. Said to the author because they are the one who can
  // delete something, and said once per batch rather than once per element.
  if (dropped.length > 0) {
    send(session, {
      t: "error",
      code: "board-full",
      message:
        "This board has reached its size limit. Delete something to make room.",
    });
  }
}

export function handleFiles(
  session: ActiveSession,
  message: FilesMessage,
  room: Room,
): void {
  const { accepted, refused } = room.registerFiles(message.files);

  if (accepted.length > 0) {
    room.broadcast(
      { t: "files", files: accepted, from: session.userId },
      session.socketId,
    );
  }

  // The ceiling is per board, so this is aimed at the person who pasted
  // the image: they are the one who can delete something or shrink it.
  if (refused.length > 0) {
    send(session, {
      t: "error",
      code: "file-limit",
      message: `This board is at its ${formatBytes(
        env.maxBoardFileBytes,
      )} image limit. Delete an image to make room.`,
    });
  }
}

export function handlePresence(
  session: ActiveSession,
  message: PresenceMessage,
  room: Room,
): void {
  const presence: PresenceState = {
    pointer: message.pointer,
    button: message.button,
    selectedElementIds: message.selectedElementIds,
  };
  const member = room.updatePresence(session.socketId, presence);
  if (member) {
    room.broadcast(
      {
        t: "presence",
        socketId: member.socketId,
        userId: member.userId,
        ...presence,
      },
      session.socketId,
    );
  }
}

export function handleFollow(
  session: ActiveSession,
  message: FollowMessage,
  room: Room,
): void {
  // Keyed by connection, so it goes to the room with the sender's socket
  // id: the target has to know *which* viewer to push its viewport to.
  room.broadcast(
    {
      t: "follow",
      from: session.socketId,
      target: message.target,
      action: message.action,
    },
    session.socketId,
  );
}

export function handleViewport(
  session: ActiveSession,
  message: ViewportMessage,
  room: Room,
): void {
  room.broadcast(
    { t: "viewport", from: session.socketId, bounds: message.bounds },
    session.socketId,
  );
}
