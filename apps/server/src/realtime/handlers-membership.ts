import type { ClientMessage } from "@qqdraw/shared";
import { boardForViewer, boardHostName } from "../boards/service.ts";
import { roomRegistry } from "./rooms.ts";
import {
  type ActiveSession,
  closeQuietly,
  EMPTY_PRESENCE,
  MAX_PENDING_PER_BOARD,
  pendingFor,
  pendingJoins,
  type PendingJoin,
  send,
  type Session,
  sessions,
  tellOwner,
} from "./state.ts";

type HelloMessage = Extract<ClientMessage, { t: "hello" }>;
type JoinDecisionMessage = Extract<ClientMessage, { t: "approve" | "deny" }>;

/**
 * The id an anonymous connection is given.
 *
 * Namespaced so it cannot collide with an account id (a UUID) and derived from
 * the connection so it is unique per tab — which is what makes two tabs two
 * cursors. Never the id the client asked for: that value is what the roster and
 * eviction are keyed on, so trusting it would let a guest claim to be the owner
 * and survive the board being closed.
 */
function guestIdentityFor(socketId: string): string {
  return `guest:${socketId}`;
}

export async function handleHello(
  session: Session,
  message: HelloMessage,
): Promise<void> {
  // The account decides access, not anything the client sent: `hello.user` is
  // the per-connection identity a guest picked, and must never be able to claim
  // membership of a private board.
  const account = await session.account;
  const viewerId = account?.id ?? null;

  const board = await boardForViewer(message.boardId, viewerId);
  if (!board) {
    send(session, {
      t: "error",
      code: "not-found",
      message: "Board not found",
    });
    closeQuietly(session, 4404, "Board not found");
    return;
  }

  if (session.helloTimeout) {
    clearTimeout(session.helloTimeout);
    session.helloTimeout = null;
  }

  // Signed in: the account decides, and `hello.user` is ignored. Guests keep the
  // name the client picked — that is what makes the door read like a person — but
  // not the id: an id is what the room roster and `evictExcept` are keyed on, and
  // a browser that names itself the owner's account id would survive the moment
  // the board is closed. So the id is the server's, derived from the connection.
  const userId = account?.id ?? guestIdentityFor(session.socketId);
  const name = account?.name ?? message.user.name;

  session.boardId = message.boardId;
  session.userId = userId;
  session.accountId = account?.id ?? null;
  session.isOwner = account !== null && board.ownerId === account.id;

  // A guest is a knock, not a seat. The link still reaches a public board — that
  // is what makes it public — but who comes in is the host's call, and the
  // request carries the name this tab would join under.
  if (account === null) {
    if (pendingFor(message.boardId).length >= MAX_PENDING_PER_BOARD) {
      send(session, {
        t: "error",
        code: "too-many-requests",
        message: "Too many guests are already waiting to join",
      });
      closeQuietly(session, 4429, "Too many join requests");
      return;
    }

    const request: PendingJoin = {
      socketId: session.socketId,
      userId,
      name,
      requestedAt: Date.now(),
      boardId: message.boardId,
    };
    pendingJoins.set(request.socketId, request);
    session.state = "pending";

    tellOwner(message.boardId, {
      t: "join-request",
      request: {
        socketId: request.socketId,
        userId: request.userId,
        name: request.name,
        requestedAt: request.requestedAt,
      },
    });

    // Looking up the host is a database read, and the owner may admit this guest
    // the instant the knock lands. Building the payload across that await would
    // let the admitted guest's `welcome` go out first and this frame follow it —
    // telling a socket that is already in the room that it is still at the door,
    // which paints the waiting screen over a live board. If they are already in,
    // the knock has been answered and there is nothing left to say.
    const host = await boardHostName(board.ownerId);
    if (session.state !== "pending") return;

    send(session, {
      t: "join-pending",
      board: { id: board.id, title: board.title },
      self: { socketId: session.socketId, userId, name },
      host,
    });
    return;
  }

  session.state = "joined";
  await seat(session, { userId, name, joinedAt: Date.now() });
}

/**
 * Puts this connection in the room and hands it the snapshot.
 *
 * Shared by the two ways in — a signed-in account's hello, and the host
 * admitting a guest — so an admitted guest is an ordinary member from that point
 * on, presence and cursor included. Access has already been resolved.
 */
async function seat(
  session: Session,
  who: { userId: string; name: string; joinedAt: number },
): Promise<boolean> {
  const boardId = session.boardId;
  if (!boardId) return false;

  const room = await roomRegistry.join(boardId);
  if (!room) {
    send(session, {
      t: "error",
      code: "not-found",
      message: "Board not found",
    });
    closeQuietly(session, 4404, "Board not found");
    return false;
  }

  const { userId, name, joinedAt } = who;

  // Remember who this connection writes as, for comments and chat.
  session.name = name;

  room.addMember({
    socketId: session.socketId,
    userId,
    name,
    joinedAt,
    // Everything that arrives over /ws is a person at a browser. An agent is
    // seated by the room itself, with its own connection id, and never by a
    // client claiming to be one.
    kind: "human",
    presence: EMPTY_PRESENCE,
    send: (payload) => {
      try {
        session.raw.send(payload);
      } catch {
        // ignore
      }
    },
    close: (code, reason) => {
      try {
        session.raw.close(code, reason);
      } catch {
        // ignore
      }
    },
  });

  const self = {
    userId,
    name,
    joinedAt,
    socketId: session.socketId,
    kind: "human" as const,
    // Said here rather than inferred by the client: a guest's id is the server's
    // now, so comparing it with the id the browser asked for would answer
    // "not a guest" for every guest.
    guest: session.accountId === null,
  };

  send(session, {
    t: "welcome",
    board: { id: room.boardId, title: room.title },
    self,
    elements: room.elementList,
    files: room.fileList,
    peers: room.peers(),
    presence: room.presenceSnapshot(),
    agent: room.agentTurn,
    comments: room.commentList,
    chat: room.chatList,
    chatHasOlder: room.hasOlderChat,
    // The queue is the host's to act on; handing it to everyone else would share
    // names of people they cannot admit.
    ...(session.isOwner ? { requests: pendingFor(boardId) } : {}),
  });

  room.broadcast(
    { t: "peer-joined", peer: self, socketId: session.socketId },
    session.socketId,
  );

  return true;
}

export async function handleJoinDecision(
  session: ActiveSession,
  message: JoinDecisionMessage,
): Promise<void> {
  // Admitting is the owner's call, exactly like inviting or kicking. The
  // check is here because the button is only a client convenience.
  if (!session.isOwner) {
    send(session, {
      t: "error",
      code: "not-owner",
      message: "Only the board's owner can admit guests",
    });
    return;
  }

  const waiting = pendingJoins.get(message.socketId);
  if (!waiting || waiting.boardId !== session.boardId) {
    // Admitted from another tab, withdrawn, or naming another board. Tell
    // the list to drop the row instead of offering a dead action.
    send(session, { t: "join-request-gone", socketId: message.socketId });
    return;
  }

  pendingJoins.delete(waiting.socketId);

  const guest = sessions.get(waiting.socketId);
  if (guest) {
    if (message.t === "deny") {
      send(guest, {
        t: "error",
        code: "join-denied",
        message: "The host did not let you in",
      });
      // Fatal on the client: retrying would only knock again.
      closeQuietly(guest, 4403, "Join request denied");
    } else {
      guest.state = "joined";
      guest.isOwner = false;
      await seat(guest, {
        userId: waiting.userId,
        name: waiting.name,
        joinedAt: Date.now(),
      });
    }
  }

  // One notice either way, so the owner's list drops the row however this
  // ended — and including the tab that acted.
  tellOwner(session.boardId, {
    t: "join-request-gone",
    socketId: waiting.socketId,
  });
}
