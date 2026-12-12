import { Elysia } from "elysia";
import { parseClientMessage } from "@qqdraw/shared";
import { sessionUser } from "../auth/session.ts";
import { env } from "../env.ts";
import { SocketBudget } from "./limits.ts";
import { roomRegistry } from "./rooms.ts";
import {
  type ActiveSession,
  closeQuietly,
  frameSize,
  HELLO_TIMEOUT_MS,
  pendingJoins,
  send,
  sessions,
  tellOwner,
  toTransport,
  turns,
} from "./state.ts";
import { handleAsk, handleCancel, handleRevert } from "./handlers-agent.ts";
import {
  handleChat,
  handleChatHistory,
  handleComment,
  handleCommentDelete,
  handleCommentResolve,
} from "./handlers-chat.ts";
import { handleHello, handleJoinDecision } from "./handlers-membership.ts";
import {
  handleElements,
  handleFiles,
  handleFollow,
  handlePresence,
  handleViewport,
} from "./handlers-scene.ts";

const HEARTBEAT_MS = 30_000;

export const realtime = new Elysia({ name: "realtime" }).ws("/ws", {
  /**
   * Room for a file message the protocol is still allowed to accept.
   *
   * `parseSceneFile` caps one data URL at 32 MB, and the runtime default (16 MiB)
   * sits below that — so an image between the two limits would be killed by
   * transport instead of being answered. The ceiling here is deliberately above
   * the protocol's, which lets the parser refuse an oversized image with a
   * message the client can show rather than a dead socket.
   */
  maxPayloadLength: 40 * 1024 * 1024,
  open(ws) {
    const socketId = ws.id;

    // A websocket is not a `fetch`: CORS never runs, so the upgrade is the one
    // request a browser will make to this origin without asking it first. The
    // cookie is `SameSite=Lax` and so is not attached cross-site today, which is
    // what keeps this from being exploitable — but that is a property of a
    // cookie attribute, not of this endpoint, and one `SameSite=None` for some
    // future embed would quietly remove it. So the origin is checked here, where
    // it is free to check.
    //
    // Absent is allowed: a browser always sends `Origin` on a websocket, so no
    // header means something that is not a browser (a script, a test, a native
    // client) and there is no cookie for a hostile page to borrow.
    const origin = ws.data.request.headers.get("origin");
    if (origin !== null && !env.allowedOrigins.includes(origin)) {
      // The browser cannot tell this apart from a revoked share — both are 4403
      // — so this line is the only place the real cause is visible. In practice
      // it is a dev server that landed on a port missing from WEB_ORIGINS.
      console.warn(
        `[ws] refused origin ${origin} (allowed: ${env.allowedOrigins.join(", ")})`,
      );
      closeQuietly({ raw: toTransport(ws.raw) }, 4403, "Origin not allowed");
      return;
    }

    sessions.set(socketId, {
      socketId,
      raw: toTransport(ws.raw),
      state: "hello",
      boardId: null,
      userId: null,
      name: null,
      accountId: null,
      isOwner: false,
      // The browser sends the session cookie with the upgrade, so the server
      // can decide who this is without asking the client. A failed lookup is a
      // guest, not a broken socket.
      account: sessionUser(ws.data.request).catch(() => null),
      budget: new SocketBudget(),
      helloTimeout: setTimeout(() => {
        const session = sessions.get(socketId);
        if (session && session.state === "hello") {
          closeQuietly(session, 4001, "Expected hello");
        }
      }, HELLO_TIMEOUT_MS),
    });
  },

  async message(ws, raw) {
    const session = sessions.get(ws.id);
    if (!session) {
      closeQuietly({ raw: toTransport(ws.raw) }, 4002, "Unknown session");
      return;
    }

    // Before parsing: the cost of a frame is the frame, and a client that is
    // over budget should not be able to make the server read it.
    if (!session.budget.take(frameSize(raw))) {
      send(session, {
        t: "error",
        code: "rate-limited",
        message: "That is more traffic than a board needs. Slow down a moment.",
      });
      return;
    }

    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      send(session, { t: "error", code: "bad-message", message: parsed.error });
      return;
    }

    const message = parsed.value;

    if (session.state === "hello") {
      if (message.t !== "hello") {
        send(session, {
          t: "error",
          code: "expected-hello",
          message: "First message must be hello",
        });
        return;
      }

      await handleHello(session, message);
      return;
    }

    if (message.t === "hello") {
      send(session, {
        t: "error",
        code: "already-joined",
        message: "This socket has already joined a board",
      });
      return;
    }

    if (session.state === "pending") {
      // At the door there is nothing to say yet. Heartbeats still answer, so a
      // waiting tab does not look dead, but nothing else may touch the board.
      if (message.t === "ping") send(session, { t: "pong" });
      return;
    }

    if (!session.boardId || !session.userId) return;

    const room = await roomRegistry.join(session.boardId);
    if (!room) {
      send(session, {
        t: "error",
        code: "not-found",
        message: "Board is no longer available",
      });
      return;
    }

    const active = session as ActiveSession;

    switch (message.t) {
      case "elements": {
        handleElements(active, message, room);
        break;
      }

      case "files": {
        handleFiles(active, message, room);
        break;
      }

      case "presence": {
        handlePresence(active, message, room);
        break;
      }

      case "follow": {
        handleFollow(active, message, room);
        break;
      }

      case "viewport": {
        handleViewport(active, message, room);
        break;
      }

      case "ask": {
        await handleAsk(active, message, room);
        break;
      }

      case "cancel": {
        handleCancel(active);
        break;
      }

      case "revert": {
        handleRevert(active, message, room);
        break;
      }

      case "comment": {
        handleComment(active, message, room);
        break;
      }

      case "comment-resolve": {
        handleCommentResolve(message, room);
        break;
      }

      case "comment-delete": {
        handleCommentDelete(active, message, room);
        break;
      }

      case "chat": {
        handleChat(active, message, room);
        break;
      }

      case "chat-history": {
        await handleChatHistory(active, message, room);
        break;
      }

      case "approve":
      case "deny": {
        await handleJoinDecision(active, message);
        break;
      }

      case "ping": {
        send(session, { t: "pong" });
        break;
      }
    }
  },

  close(ws) {
    const session = sessions.get(ws.id);
    if (!session) return;

    sessions.delete(ws.id);
    if (session.helloTimeout) clearTimeout(session.helloTimeout);

    // The person who asked has gone; stop drawing on their behalf rather than
    // spending the rest of the turn on a board they are no longer watching.
    const turn = turns.get(ws.id);
    if (turn) {
      turn.abort();
      turns.delete(ws.id);
    }

    if (session.state === "pending") {
      // A knock belongs to the socket. Nobody inside needs to act, but the host's
      // list must stop offering an admission that can no longer happen.
      const boardId = session.boardId;
      if (pendingJoins.delete(ws.id) && boardId) {
        tellOwner(boardId, { t: "join-request-gone", socketId: ws.id });
      }
      return;
    }

    if (session.state !== "joined" || !session.boardId) return;

    const boardId = session.boardId;
    void (async () => {
      const room = await roomRegistry.join(boardId);
      if (!room) return;

      const left = room.removeMember(session.socketId);
      if (!left) return;

      // Per connection, not per user: the peer keeps their slot in the roster
      // if another tab of theirs is still here, but this cursor has to go.
      room.broadcast({
        t: "peer-left",
        userId: left.userId,
        socketId: left.socketId,
      });

      if (room.isEmpty) {
        roomRegistry.markEmpty(boardId);
      }
    })();
  },
});

/**
 * Bun does not expose a per-socket idle timeout through Elysia's config, so we
 * keep connections warm and let dead peers get reaped by `close`.
 */
export function startHeartbeat(): ReturnType<typeof setInterval> {
  return setInterval(() => {
    for (const session of sessions.values()) {
      try {
        session.raw.ping();
      } catch {
        // Socket is gone; `close` will clean up the session.
      }
    }
  }, HEARTBEAT_MS);
}
