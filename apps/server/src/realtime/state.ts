import {
  type AccountUser,
  type JoinRequest,
  type PresenceState,
  type ServerMessage,
} from "@qqdraw/shared";
import { SocketBudget } from "./limits.ts";

export const HELLO_TIMEOUT_MS = 10_000;

export const EMPTY_PRESENCE: PresenceState = {
  pointer: null,
  button: "up",
  selectedElementIds: [],
};

/**
 * The subset of Bun's `ServerWebSocket` we depend on. Keeping this structural
 * means the room layer never leaks Bun/Elysia types.
 */
export type SocketTransport = {
  send(data: string): unknown;
  close(code?: number, reason?: string): void;
  ping(): unknown;
};

export type Session = {
  socketId: string;
  raw: SocketTransport;
  /**
   * Where this connection is: before `hello`, waiting at the door, or inside.
   *
   * A guest is `pending` until the host admits them, so `boardId` can be set
   * while there is still no room membership to clean up.
   */
  state: "hello" | "pending" | "joined";
  boardId: string | null;
  userId: string | null;
  /**
   * The name this connection joined under.
   *
   * Kept on the session because a comment or a chat line is stamped with it at
   * the moment it is written; resolving it from the roster afterwards would
   * attribute a message to whoever happens to hold the name now.
   */
  name: string | null;
  /**
   * The signed-in account behind this connection, if there is one.
   *
   * Kept apart from `userId` because a guest also has an id — one the client
   * chose — and the two must not be confused by anything that costs money.
   */
  accountId: string | null;
  /** Whether that account owns the board, so it may admit or refuse guests. */
  isOwner: boolean;
  /**
   * The account behind this upgrade, resolved once from the session cookie and
   * kept as a promise: `open` may return before the lookup does, and `hello`
   * must never race it.
   */
  account: Promise<AccountUser | null>;
  helloTimeout: ReturnType<typeof setTimeout> | null;
  /** What this socket may still spend on the wire, so one cannot flood a room. */
  budget: SocketBudget;
};

/**
 * A session that has passed the checks in `message`: it is joined, and it knows
 * both the board and the person it writes as.
 */
export type ActiveSession = Session & { boardId: string; userId: string };

export type PendingJoin = JoinRequest & { boardId: string };

/**
 * Guests waiting at the door, keyed by the connection that knocked.
 *
 * Deliberately not room state: the host may arrive long after the knock, and the
 * room is evicted as soon as nobody is inside it. A request belongs to an open
 * socket, so this map is what makes "waiting for the host" survive an idle room.
 */
export const pendingJoins = new Map<string, PendingJoin>();

/**
 * Bound on the queue, so an unattended board cannot be used to grow server
 * memory one connection at a time. Well above any real crowd at a door.
 */
export const MAX_PENDING_PER_BOARD = 32;

export function pendingFor(boardId: string): JoinRequest[] {
  const waiting: JoinRequest[] = [];
  for (const join of pendingJoins.values()) {
    if (join.boardId !== boardId) continue;
    waiting.push({
      socketId: join.socketId,
      userId: join.userId,
      name: join.name,
      requestedAt: join.requestedAt,
    });
  }
  return waiting.sort((a, b) => a.requestedAt - b.requestedAt);
}

/**
 * Tells the board's owner, in every tab they have open, and nobody else.
 *
 * Not a room broadcast: the queue is the owner's to act on, and the names of
 * people waiting at a door are not something the rest of the room needs.
 */
export function tellOwner(boardId: string, message: ServerMessage): void {
  for (const session of sessions.values()) {
    if (session.state !== "joined" || !session.isOwner) continue;
    if (session.boardId !== boardId) continue;
    send(session, message);
  }
}

export const sessions = new Map<string, Session>();

/**
 * The agent turn a socket asked for, so it can be stopped when that socket goes.
 *
 * One request per connection, not per room: a room's turn already refuses a
 * second asker, so this map answers "who is still waiting", which is what
 * `close` needs.
 */
export const turns = new Map<string, AbortController>();

/**
 * How many characters a frame costs its author's budget.
 *
 * Text is the normal case and binary is the other; an already-parsed object is
 * the fallback Elysia may hand over for a JSON payload, and measuring it by
 * re-serialising is what keeps that path from being a hole in the accounting —
 * a client should not be able to spend a 30 MB frame for free by making the
 * runtime parse it first.
 */
export function frameSize(raw: unknown): number {
  if (typeof raw === "string") return raw.length;
  if (raw instanceof Uint8Array) return raw.byteLength;
  try {
    return JSON.stringify(raw).length;
  } catch {
    return 0;
  }
}

export function toTransport(raw: unknown): SocketTransport {
  return raw as SocketTransport;
}

export function send(session: Pick<Session, "raw">, message: ServerMessage): void {
  try {
    session.raw.send(JSON.stringify(message));
  } catch {
    // Socket already closing; nothing useful to do.
  }
}

export function closeQuietly(
  session: Pick<Session, "raw">,
  code: number,
  reason: string,
): void {
  try {
    session.raw.close(code, reason);
  } catch {
    // ignore
  }
}
