import { Elysia } from "elysia";
import {
  parseClientMessage,
  type AccountUser,
  type BoardComment,
  type ChatMessage,
  type ClientMessage,
  type JoinRequest,
  type PresenceState,
  type ServerMessage,
} from "@qqdraw/shared";
import { sessionUser } from "../auth/session.ts";
import {
  boardForViewer,
  boardHostName,
  deleteComments,
  loadChatPage,
  saveChatMessage,
  saveComment,
  saveCommentResolved,
} from "../boards/service.ts";
import { askBudget, type AskVerdict } from "../agent/budget.ts";
import { plannerFromEnv } from "../agent/planner.ts";
import { revertTurn } from "../agent/revert.ts";
import { askOrigin, LocalOrchestrator, roomBoard } from "../agent/run.ts";
import { aiCapabilityFor, askLimitFor, getPlatformSettings } from "../platform/settings.ts";
import { env } from "../env.ts";
import { roomRegistry, TURN_DEADLINE_MS } from "./rooms.ts";
import { SocketBudget } from "./limits.ts";

const HELLO_TIMEOUT_MS = 10_000;
const HEARTBEAT_MS = 30_000;

/** For a limit a person reads, not a number a machine parses. */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

const EMPTY_PRESENCE: PresenceState = {
  pointer: null,
  button: "up",
  selectedElementIds: [],
};

/**
 * The subset of Bun's `ServerWebSocket` we depend on. Keeping this structural
 * means the room layer never leaks Bun/Elysia types.
 */
type SocketTransport = {
  send(data: string): unknown;
  close(code?: number, reason?: string): void;
  ping(): unknown;
};

type Session = {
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

type PendingJoin = JoinRequest & { boardId: string };

/**
 * Guests waiting at the door, keyed by the connection that knocked.
 *
 * Deliberately not room state: the host may arrive long after the knock, and the
 * room is evicted as soon as nobody is inside it. A request belongs to an open
 * socket, so this map is what makes "waiting for the host" survive an idle room.
 */
const pendingJoins = new Map<string, PendingJoin>();

/**
 * Bound on the queue, so an unattended board cannot be used to grow server
 * memory one connection at a time. Well above any real crowd at a door.
 */
const MAX_PENDING_PER_BOARD = 32;

function pendingFor(boardId: string): JoinRequest[] {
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
function tellOwner(boardId: string, message: ServerMessage): void {
  for (const session of sessions.values()) {
    if (session.state !== "joined" || !session.isOwner) continue;
    if (session.boardId !== boardId) continue;
    send(session, message);
  }
}

const sessions = new Map<string, Session>();

/**
 * The agent turn a socket asked for, so it can be stopped when that socket goes.
 *
 * One request per connection, not per room: a room's turn already refuses a
 * second asker, so this map answers "who is still waiting", which is what
 * `close` needs.
 */
const turns = new Map<string, AbortController>();

/**
 * How many characters a frame costs its author's budget.
 *
 * Text is the normal case and binary is the other; an already-parsed object is
 * the fallback Elysia may hand over for a JSON payload, and measuring it by
 * re-serialising is what keeps that path from being a hole in the accounting —
 * a client should not be able to spend a 30 MB frame for free by making the
 * runtime parse it first.
 */
function frameSize(raw: unknown): number {
  if (typeof raw === "string") return raw.length;
  if (raw instanceof Uint8Array) return raw.byteLength;
  try {
    return JSON.stringify(raw).length;
  } catch {
    return 0;
  }
}

function toTransport(raw: unknown): SocketTransport {
  return raw as SocketTransport;
}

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

function send(session: Pick<Session, "raw">, message: ServerMessage): void {
  try {
    session.raw.send(JSON.stringify(message));
  } catch {
    // Socket already closing; nothing useful to do.
  }
}

function closeQuietly(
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

    switch (message.t) {
      case "elements": {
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
        break;
      }

      case "files": {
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
        break;
      }

      case "presence": {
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
        break;
      }

      case "follow": {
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
        break;
      }

      case "viewport": {
        room.broadcast(
          { t: "viewport", from: session.socketId, bounds: message.bounds },
          session.socketId,
        );
        break;
      }

      case "ask": {
        // An agent turn costs money and takes seconds, so it belongs to someone
        // accountable rather than to whoever happened to open the link.
        if (!session.accountId) {
          send(session, {
            t: "error",
            code: "sign-in-required",
            message: "Sign in to ask the agent",
          });
          break;
        }

        // The platform switch and the allow-list. A refusal here costs no budget
        // and starts no turn; the dashboard's toggle is the same table the dock
        // read, so the UI and this check cannot drift. The row is read once: the
        // capability and the turn budget both come from it.
        const settings = await getPlatformSettings();
        const capability = await aiCapabilityFor(session.accountId, settings);
        if (!capability.enabled) {
          send(session, {
            t: "error",
            code: "ai-disabled",
            message: "The agent is turned off on this platform",
          });
          break;
        }
        if (!capability.allowed) {
          send(session, {
            t: "error",
            code: "ai-not-allowed",
            message: "The agent is not enabled for this account",
          });
          break;
        }

        if (room.turnInFlight) {
          send(session, {
            t: "error",
            code: "agent-busy",
            message: "The agent is still drawing the last request",
          });
          break;
        }

        // Checked after the busy test so a refusal that cost nothing does not
        // spend a turn of the budget. The limit is read per ask, so a change in
        // the dashboard applies to the next turn rather than at the next deploy.
        //
        // An allow-listed account is the trusted circle and is not throttled, so
        // the budget is not consulted for it — and its asks are not recorded,
        // because a turn that was never capped must not count against a cap the
        // account could be given back the moment an administrator unlists it.
        const verdict: AskVerdict = capability.unlimitedTurns
          ? { allowed: true }
          : askBudget.take(session.accountId, askLimitFor(settings));
        if (!verdict.allowed) {
          const minutes = Math.max(1, Math.ceil(verdict.retryAfterMs / 60_000));
          send(session, {
            t: "error",
            code: "agent-rate-limited",
            message: `That is ${verdict.limit} requests this hour — try again in ${minutes} minute${minutes === 1 ? "" : "s"}`,
          });
          break;
        }

        const requestId = crypto.randomUUID();
        const controller = new AbortController();
        turns.set(session.socketId, controller);

        // A turn that cannot finish must not hold the board's one agent slot.
        // The timer stops the run, and — because a promise wedged somewhere the
        // signal cannot reach would never settle — ends the turn here as well,
        // so the rail and the next ask both move on.
        const deadline = setTimeout(() => {
          console.warn(
            `[room ${room.boardId}] turn ${requestId} passed its deadline`,
          );
          controller.abort();

          const turn = room.agentTurn;
          if (turn && turn.requestId === requestId && room.turnInFlight) {
            room.setAgentTurn({ ...turn, state: "failed" });
          }
        }, TURN_DEADLINE_MS);

        // Draw where the asker is looking, not at the scene origin: a turn that
        // lands off-screen draws without a visible cursor, and one that lands on
        // the previous turn looks like the old work moved.
        const presence = room.presenceSnapshot()[session.socketId];

        // Deliberately not awaited: a turn lasts seconds, and holding the message
        // handler open would stall this socket's presence for the whole of it.
        void new LocalOrchestrator({ delayScale: env.agentDelayScale })
          .run({
            board: roomBoard(room),
            planner: plannerFromEnv(),
            prompt: message.prompt,
            by: session.userId,
            requestId,
            origin: askOrigin({
              viewport: message.viewport,
              pointer: presence?.pointer ?? null,
              elements: room.elementList,
            }),
            // A sketch is placed against the view itself: "centre" and "large"
            // only mean something relative to what the asker can see.
            viewport: message.viewport ?? null,
            // "Make it bigger" means the thing they are holding. Presence already
            // carries their selection, so this needs no wire change.
            selection: presence?.selectedElementIds ?? [],
            // A client that already decided what to draw. Passed through as it
            // arrived: the orchestrator parses it with the same reader it uses
            // for a model's answer, so neither side is trusted more than the
            // other.
            plan: message.plan,
            signal: controller.signal,
          })
          .catch((error) => {
            console.error(`[room ${room.boardId}] agent turn failed`, error);
          })
          .finally(() => {
            clearTimeout(deadline);

            if (turns.get(session.socketId) === controller) {
              turns.delete(session.socketId);
            }

            // Agent seats are members, so the room looks occupied while a turn
            // runs even if every person has gone. The close handler already
            // asked whether the room was empty and was told no; now that the
            // seats are released, ask again or the room never idle out.
            if (room.isEmpty) roomRegistry.markEmpty(room.boardId);
          });
        break;
      }

      case "cancel": {
        // Best effort, and deliberately narrow: it can only stop the turn this
        // connection started, because that is the only one it could have started.
        // Aborting rather than forgetting is what lets the run unwind at its next
        // checkpoint — unseating cursors, reporting `cancelled`, leaving behind
        // whatever it had already drawn.
        //
        // The controller stays in the map: the run's own `finally` removes it, and
        // clearing it here would let a second turn start while the first is still
        // winding down.
        turns.get(session.socketId)?.abort();
        break;
      }

      case "revert": {
        // Same rule as asking: a turn costs money and leaves work behind, so
        // taking one back belongs to an account rather than to whoever happens
        // to have the board open.
        if (!session.accountId) {
          send(session, {
            t: "error",
            code: "sign-in-required",
            message: "Sign in to undo the agent's work",
          });
          break;
        }

        // Undoing a turn that is still running would tombstone half of it and
        // then let the other half land. Stop it first, or wait.
        if (room.turnInFlight) {
          send(session, {
            t: "error",
            code: "agent-busy",
            message: "The agent is still drawing; undo when it has finished",
          });
          break;
        }

        const tombstones = revertTurn(room.elementList, message.requestId);

        // Nothing matched: a second tab undoing the same turn, or an old link.
        // Silence is right — there is nothing to report and nothing to repair.
        if (tombstones.length === 0) break;

        const { accepted } = room.applyElements(tombstones);
        if (accepted.length === 0) break;

        // Deliberately not an agent batch: an undo is a withdrawal, not a
        // drawing, so it lands at once instead of being revealed a few elements
        // at a time behind a cursor that has already gone.
        room.broadcast({ t: "elements", elements: accepted, from: session.userId });

        // The rail follows the turn, so it says what happened to it. Without
        // this the last thing on screen is a finished turn that no longer exists.
        const turn = room.agentTurn;
        if (turn && turn.requestId === message.requestId) {
          room.setAgentTurn({ ...turn, state: "reverted" });
        }
        break;
      }

      case "comment": {
        // A reply may only answer a root that this board still holds. Anything
        // else is a stale tab or a forged parent, and either way there is no
        // thread for it to join.
        if (message.parentId !== null) {
          const parent = room.getComment(message.parentId);
          if (!parent || parent.parentId !== null) {
            send(session, {
              t: "error",
              code: "comment-not-found",
              message: "That comment thread is no longer on the board",
            });
            break;
          }
        }

        const comment: BoardComment = {
          id: message.id,
          parentId: message.parentId,
          x: message.x,
          y: message.y,
          body: message.body,
          resolved: false,
          // The author is the connection, never what the frame claimed.
          authorId: session.userId,
          authorName: session.name ?? "Guest",
          authorKind: "human",
          createdAt: new Date().toISOString(),
        };

        const appended = room.addComment(comment);
        if (appended === "duplicate") break;
        if (appended === "full") {
          send(session, {
            t: "error",
            code: "board-full",
            message: "This board has too many comments. Resolve or delete some.",
          });
          break;
        }

        room.broadcast({ t: "comment", comment });
        void saveComment(room.boardId, comment).catch((error) => {
          console.error(`[room ${room.boardId}] failed to persist comment`, error);
        });
        break;
      }

      case "comment-resolve": {
        const comment = room.getComment(message.id);
        if (!comment) break;

        // Resolving is a property of the thread, so a reply resolves its root and
        // the client is told about the root it can actually render.
        const rootId = comment.parentId ?? comment.id;
        const root = room.resolveComment(rootId, message.resolved);
        if (!root) break;

        room.broadcast({ t: "comment", comment: root });
        void saveCommentResolved(room.boardId, rootId, message.resolved).catch(
          (error) => {
            console.error(
              `[room ${room.boardId}] failed to persist comment resolution`,
              error,
            );
          },
        );
        break;
      }

      case "comment-delete": {
        const comment = room.getComment(message.id);
        if (!comment) break;

        // Deleting is the author's call, or the owner's when the author has gone.
        if (!session.isOwner && comment.authorId !== session.userId) {
          send(session, {
            t: "error",
            code: "not-author",
            message: "Only the author or the board's owner can delete a comment",
          });
          break;
        }

        const removed = room.deleteComment(comment.id);
        if (removed.length === 0) break;

        room.broadcast({ t: "comments-deleted", ids: removed });
        void deleteComments(room.boardId, removed).catch((error) => {
          console.error(`[room ${room.boardId}] failed to delete comments`, error);
        });
        break;
      }

      case "chat": {
        const line: ChatMessage = {
          id: message.id,
          body: message.body,
          authorId: session.userId,
          authorName: session.name ?? "Guest",
          authorKind: "human",
          createdAt: new Date().toISOString(),
        };

        // A repeat is a retry, not a second line: the room drops it and nobody is
        // told twice.
        if (!room.addChat(line)) break;

        room.broadcast({ t: "chat", message: line });
        void saveChatMessage(room.boardId, line).catch((error) => {
          console.error(`[room ${room.boardId}] failed to persist chat`, error);
        });
        break;
      }

      case "chat-history": {
        // Read from Postgres rather than from the room: the room keeps a bounded
        // window, and the whole point of asking is to get behind it. The query is
        // keyset, so a line written while this page is in flight cannot shift it.
        try {
          const page = await loadChatPage(room.boardId, message.before);
          send(session, {
            t: "chat-history",
            messages: page.messages,
            hasMore: page.hasMore,
          });
        } catch (error) {
          console.error(`[room ${room.boardId}] failed to read chat history`, error);
          send(session, {
            t: "error",
            code: "chat-history",
            message: "Could not load older messages",
          });
        }
        break;
      }

      case "approve":
      case "deny": {
        // Admitting is the owner's call, exactly like inviting or kicking. The
        // check is here because the button is only a client convenience.
        if (!session.isOwner) {
          send(session, {
            t: "error",
            code: "not-owner",
            message: "Only the board's owner can admit guests",
          });
          break;
        }

        const waiting = pendingJoins.get(message.socketId);
        if (!waiting || waiting.boardId !== session.boardId) {
          // Admitted from another tab, withdrawn, or naming another board. Tell
          // the list to drop the row instead of offering a dead action.
          send(session, { t: "join-request-gone", socketId: message.socketId });
          break;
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

type HelloMessage = Extract<ClientMessage, { t: "hello" }>;

async function handleHello(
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
