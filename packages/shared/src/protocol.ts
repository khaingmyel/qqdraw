import {
  MAX_SCAFFOLD_TITLE,
  SCAFFOLDS,
  isScaffoldTemplate,
  type ScaffoldRequest,
} from "./scaffold-catalog";
import type { SceneElement, SceneFile } from "./scene";

export const MAX_BOARD_TITLE_LENGTH = 120;
export const MAX_NAME_LENGTH = 48;
export const MAX_ELEMENTS_PER_MESSAGE = 5000;
export const MAX_FILES_PER_MESSAGE = 16;
export const MAX_SELECTED_IDS = 1000;
/**
 * How long one comment or one chat line may be, in characters.
 *
 * A comment is a note pinned to the board, not a document: past this it is a
 * conversation that belongs in chat. Counted after the body is normalised, so
 * whitespace a client chose to send does not spend the budget.
 */
export const MAX_ANNOTATION_BODY_LENGTH = 2000;
/** Bound on a board's stored comment threads, replies included. */
export const MAX_COMMENTS_PER_BOARD = 2000;
/** How much chat a board keeps, and how much a late join is handed. */
export const MAX_CHAT_HISTORY = 300;
/**
 * Generous bound for a viewport in scene coordinates. Large enough for any
 * board a person could actually navigate, small enough that a hostile client
 * cannot make everyone else's canvas jump to 1e300.
 */
export const MAX_VIEWPORT_BOUNDS = 10_000_000;
/**
 * How large one serialized element may be, in characters of JSON.
 *
 * A bound rather than a guess: a freedraw element carries every point of its
 * stroke, so a legitimate one can be tens of kilobytes, while a hostile one can
 * be as large as the frame allows. Half a megabyte leaves room for a long
 * stroke and refuses an element that is really an upload wearing a shape.
 */
export const MAX_ELEMENT_BYTES = 512 * 1024;
/**
 * The media types a board file may claim.
 *
 * The canvas draws files through `<img>`, and nothing else here serves their
 * bytes, so this is not what stands between a script and the origin — but a
 * board is a shared, long-lived store, and only pictures belong in it. Anything
 * an image element cannot draw is refused at the door rather than stored and
 * echoed back for ever.
 */
export const IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/svg+xml",
  "image/bmp",
  "image/tiff",
  "image/x-icon",
  "image/vnd.microsoft.icon",
] as const;

const IMAGE_MIME_TYPE_SET: ReadonlySet<string> = new Set(IMAGE_MIME_TYPES);

/** Whether a media type may be stored as a board file. Case-insensitive. */
export function isImageMimeType(value: unknown): value is string {
  return (
    typeof value === "string" &&
    IMAGE_MIME_TYPE_SET.has(value.trim().toLowerCase())
  );
}

export type Peer = {
  userId: string;
  name: string;
  joinedAt: number;
  /**
   * Whether this participant is a person or an agent acting for one.
   *
   * Decided by the server, never claimed by a client, so it can be trusted for
   * how a cursor is drawn. It says nothing about permission: an agent acts on
   * behalf of the connection that asked for it, and that connection's access
   * was already checked.
   *
   * Optional on the wire so a peer from an older build still arrives, and reads
   * as a person — the same lenient defaulting the pointer's tool uses.
   */
  kind?: PeerKind;
};

export const PEER_KINDS = ["human", "agent"] as const;

export type PeerKind = (typeof PEER_KINDS)[number];

/**
 * Tools a peer can hold. Mirrors the tool types the canvas reports, plus
 * `selection` for the default state where no tool is armed.
 *
 * It travels with presence so a remote cursor can wear the tool its owner is
 * holding — the cheapest way to read intent from someone else's pointer without
 * a cursor chat. Anything outside this list is treated as plain pointing, which
 * is also what a client that predates the field gets.
 */
export const POINTER_TOOLS = [
  "selection",
  "hand",
  "rectangle",
  "diamond",
  "ellipse",
  "arrow",
  "line",
  "freedraw",
  "text",
  "image",
  "eraser",
  "frame",
  "embeddable",
  "laser",
] as const;

export type PointerTool = (typeof POINTER_TOOLS)[number];

export type PointerPosition = {
  x: number;
  y: number;
  /** Absent means "not saying", which renders as a plain pointer. */
  tool?: PointerTool;
};

export type PresenceState = {
  pointer: PointerPosition | null;
  button: "up" | "down";
  selectedElementIds: string[];
};

/**
 * Presence belongs to a **connection**, not to a user.
 *
 * Two tabs of one browser share a user id, and each of them deserves its own
 * cursor. Keying presence by `socketId` (the server's connection id) is what
 * makes that possible; `userId` stays on the entry so the client can still
 * resolve a name and the identity colour.
 */
export type PresenceEntry = PresenceState & {
  socketId: string;
  userId: string;
};

/**
 * Who can open a board.
 *
 * - `public`: the link is the invitation. Guests open it and draw; that is the
 *   product's original behaviour and stays the default.
 * - `private`: the owner and invited members only. A guest — or a signed-in
 *   stranger — is told the board does not exist.
 */
export const BOARD_VISIBILITIES = ["public", "private"] as const;

export type BoardVisibility = (typeof BOARD_VISIBILITIES)[number];

export function isBoardVisibility(value: unknown): value is BoardVisibility {
  return value === "public" || value === "private";
}

export type BoardMeta = {
  id: string;
  title: string;
  visibility: BoardVisibility;
  /** Null only for boards created before accounts existed. */
  ownerId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type BoardListItem = BoardMeta & {
  elementCount: number;
};

/**
 * Someone who may open a private board.
 *
 * An invitation is an account, not a link: a guest has no id to hold a row, so
 * the invitee has to have signed in once. This list is the audience the server
 * checks, and what the owner manages from the board header.
 */
export type BoardMember = {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  /** The owner is on the board by right, not by row, and cannot be removed. */
  role: "owner" | "member";
  addedAt: string;
};

/** An invitation that has been sent but not accepted yet. */
export type PendingInvite = {
  id: string;
  email: string;
  createdAt: string;
  expiresAt: string;
};

/** An account the owner has blocked from a board. */
export type BoardBan = {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  bannedAt: string;
};

/**
 * Adding someone by email does one of two things: grants the access now, when
 * the address already has an account, or sends a link when it does not.
 */
export type AddMemberResult =
  | { status: "member"; member: BoardMember }
  | {
      status: "invited";
      email: string;
      expiresAt: string;
      /** The link itself, so the owner can pass it on when mail is not set up. */
      url: string;
      delivered: boolean;
    };

/** What the invite page shows before anything is accepted. */
export type InviteInfo = {
  boardId: string;
  boardTitle: string;
  /**
   * The address the invitation was sent to, partly masked.
   *
   * The page only has to say "this link is for that mailbox", and the token
   * travels by email, so the full address is not the page's to publish: whoever
   * the message was forwarded to should learn enough to recognise it, not enough
   * to harvest it.
   */
  email: string;
  /**
   * Whether the signed-in account is the invitee.
   *
   * Answered here because the page cannot compare against a masked address, and
   * because the answer belongs to the same authority that will accept the link.
   * `false` when nobody is signed in.
   */
  forYou: boolean;
  expiresAt: string;
};

/**
 * What one person can see, in scene coordinates.
 *
 * Following someone means copying their viewport, so this is the only thing
 * that has to travel for it: not the elements, and not our own zoom. Explicit
 * fields rather than Excalidraw's `[x1, y1, x2, y2]` tuple, so the wire stays
 * readable.
 */
export type ViewportBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * The lifecycle of one agent turn, from the question to the last element.
 *
 * These are real stages of a pipeline the server owns, not a cosmetic spinner:
 * a viewer can tell "waiting on the model" from "drawing", which is the whole
 * point of watching an agent work.
 */
export const AGENT_TURN_STATES = [
  "thinking",
  "partitioning",
  "drawing",
  "done",
  "failed",
  "cancelled",
  "reverted",
] as const;

export type AgentTurnState = (typeof AGENT_TURN_STATES)[number];

/**
 * The states in which a turn is still going.
 *
 * A turn is kept in the room after it finishes — a late arrival should see what
 * just happened — so "there is a turn" and "an agent is busy" are different
 * questions, and every surface that gates on the second must ask it the same
 * way. Asking it with `turn !== null` is the bug this list exists to prevent: a
 * finished turn would hold the board forever.
 */
export const AGENT_TURN_IN_FLIGHT = [
  "thinking",
  "partitioning",
  "drawing",
] as const;

export function isTurnInFlight(turn: AgentTurn | null | undefined): boolean {
  if (!turn) return false;
  return (AGENT_TURN_IN_FLIGHT as readonly string[]).includes(turn.state);
}

/**
 * One cursor in a turn.
 *
 * A worker's `id` is a synthetic connection id, so its cursor is real presence:
 * it is keyed, eased and cleaned up by exactly the machinery that already draws
 * a person's cursor.
 */
export const AGENT_NODE_STATES = ["waiting", "drawing", "done", "failed"] as const;

export type AgentNodeState = (typeof AGENT_NODE_STATES)[number];

export type AgentNode = {
  id: string;
  /** The supervisor's id, or null for the supervisor itself. */
  parentId: string | null;
  /** Shown on the cursor and the rail: "lead", "checkout", "api". */
  role: string;
  state: AgentNodeState;
  progress: { done: number; total: number };
};

/**
 * A turn is one supervision tree, sent whole rather than as deltas.
 *
 * The tree is tiny (one supervisor plus at most a few workers), and a snapshot
 * is idempotent: a reconnect or a late join needs no ordering guarantees, the
 * same reason `welcome` carries a presence snapshot instead of a replay.
 */
export type AgentTurn = {
  requestId: string;
  /** The person who asked, so a shared board can attribute what appeared. */
  by: string;
  state: AgentTurnState;
  nodes: AgentNode[];
};

/** Workers are capped: each one is a cursor, a model call and a region. */
export const MAX_AGENT_NODES = 6;
export const MAX_AGENT_ROLE_LENGTH = 32;

/**
 * A request is a sentence or two.
 *
 * Past this the model is being asked to invent, not to read: a long brief is a
 * conversation, and a conversation belongs in the prompt field of whatever
 * surface grows one, not in a single message a board has to carry.
 */
export const MAX_AGENT_PROMPT_LENGTH = 400;

/** Whether a follow message starts a subscription or ends one. */
export type FollowAction = "follow" | "unfollow";

/**
 * A guest waiting at the door of a public board.
 *
 * Guests are connection-scoped people whose name the client picked, so a request
 * is identified by the connection asking (`socketId`) and carries the name it
 * would join under — that is what the host reads before letting them in.
 *
 * Live only: a request belongs to an open socket, so a restart drops the queue
 * rather than admitting someone long after they asked.
 */
export type JoinRequest = {
  socketId: string;
  userId: string;
  name: string;
  requestedAt: number;
};

/**
 * Who wrote a comment or a chat line.
 *
 * Captured with the message rather than joined from the roster when it is read:
 * a board outlives the session that wrote on it, and a guest has no account row
 * to join against. `authorKind` is decided by the server, so an agent's words
 * are never mistaken for a person's.
 */
export type AnnotationAuthor = {
  authorId: string;
  authorName: string;
  authorKind: PeerKind;
};

/**
 * A comment pinned to a point on the canvas, the way a Figma comment is.
 *
 * `x` and `y` are **scene** coordinates, not screen: a pin has to stay on the
 * thing it was left on as the board is panned and zoomed. A reply carries its
 * root's position and a `parentId`, so a thread is one flat list of rows — no
 * second collection on the wire, and no ordering to reconstruct.
 */
export type BoardComment = AnnotationAuthor & {
  id: string;
  /** The root comment this one answers, or null when this is a root. */
  parentId: string | null;
  x: number;
  y: number;
  body: string;
  /** Threads, not individual replies, are resolved: `resolved` lives on roots. */
  resolved: boolean;
  /** ISO 8601, like every other durable record the API returns. */
  createdAt: string;
};

/** A line in the board's chat. Board-wide, not pinned to anything. */
export type ChatMessage = AnnotationAuthor & {
  id: string;
  body: string;
  createdAt: string;
};

/**
 * Where a history page starts: the oldest line the client already holds.
 *
 * A timestamp alone is not a key — two lines can land in the same millisecond,
 * and a board busy enough to need history is exactly the one that will — so the
 * cursor carries the id too and the query breaks ties on it. The order is
 * `(createdAt, id)` everywhere: in the SQL, and in the client's merge.
 */
export type ChatCursor = { createdAt: string; id: string };

/* -------------------------------------------------------------------------- */
/*                                 client → server                            */
/* -------------------------------------------------------------------------- */

/**
 * A drawing a client has already decided on.
 *
 * The gallery's blank template is the reason this exists: a retro with three
 * empty headings is a deterministic picture, so asking a model for one would
 * spend tokens, take seconds and risk being routed somewhere else entirely. So
 * the client says what to draw and the turn skips the planner — it still runs as
 * a turn, with the same cursors, the same frame and the same revert, because a
 * template someone clicks should look like the agent drew it, not like the
 * page pasted a picture.
 *
 * Narrow on purpose. Only a scaffold, only a template the catalog names, and
 * only a title: everything else a plan can carry is content, and content is the
 * model's job. The server re-reads this with `parseAgentPlan`, which stays the
 * real gate.
 */
export type AskPlan = {
  mode: "scaffold";
  scaffold: ScaffoldRequest;
};

export type ClientMessage =
  /**
   * The first frame on every socket.
   *
   * `user` is what an anonymous connection would like to be called, and nothing
   * more. The server decides identity: a session cookie is the account, and a
   * guest is given an id of the server's own (`guest:<socket>`), because an id a
   * browser chose is an id any browser can choose — and the room keys eviction
   * and its roster on it. The name is always honoured, sanitised by length.
   */
  | { t: "hello"; boardId: string; user: { userId: string; name: string } }
  | { t: "elements"; elements: SceneElement[] }
  | { t: "files"; files: SceneFile[] }
  | ({ t: "presence" } & PresenceState)
  /**
   * You follow a *cursor*, so `target` is a connection id and a person may
   * have several. `unfollow` names the connection that was being followed, so
   * it can stop pushing its viewport; it is not "unfollow whoever" because the
   * server must be able to tell that to the right person.
   */
  | { t: "follow"; target: string; action: FollowAction }
  | { t: "viewport"; bounds: ViewportBounds }
  /**
   * Asks the room to draw something.
   *
   * No request id: the server makes one, so two people asking at once cannot
   * collide in the element ids a turn derives from it, and a client cannot pick
   * an id that would overwrite someone else's work.
   *
   * The viewport is where the asker is looking. A turn that draws at the scene
   * origin draws off-screen for anyone who has panned, and an agent cursor
   * nobody can see is not much of a collaborator — so the board is told where to
   * put the work. Optional: an older client simply does not say.
   *
   * `plan` is a drawing the client composed itself, which skips the planner. An
   * ask that carries one still names a prompt, because the prompt is what the
   * turn is recorded and replayed as; it is simply not sent to a model.
   */
  | { t: "ask"; prompt: string; viewport?: ViewportBounds; plan?: AskPlan }
  /**
   * Stops the turn this connection started, if one is still running.
   *
   * Names no request on purpose: a connection starts at most one turn, so "mine"
   * is unambiguous, and a client that has lost track of the id cannot cancel
   * somebody else's work. What has already been drawn stays — a half-finished
   * diagram a person can keep editing beats a board that empties itself — and the
   * turn reports `cancelled`, so the rail offers to undo it.
   */
  | { t: "cancel" }
  /**
   * Undo one agent turn.
   *
   * Names a request rather than elements: the board already records which turn
   * produced each element, so undoing is a tombstone per element of that turn
   * rather than an inference about what looks related. Ids are the server's, so
   * this can only name work that exists.
   */
  | { t: "revert"; requestId: string }
  /**
   * Pins a comment, or answers one when `parentId` is set.
   *
   * The id is the client's, so an optimistic pin and the server's echo are the
   * same row and a retry after a reconnect is idempotent. The server still owns
   * the author, the timestamp and `resolved`; the wire only names the content.
   * `x`/`y` are scene coordinates; a reply repeats its root's position so a
   * client that has not seen the root yet can still place it.
   */
  | {
      t: "comment";
      id: string;
      parentId: string | null;
      x: number;
      y: number;
      body: string;
    }
  /** Resolves or reopens a thread. Answered with the updated root comment. */
  | { t: "comment-resolve"; id: string; resolved: boolean }
  /** Removes one comment; a root takes its replies with it. */
  | { t: "comment-delete"; id: string }
  /** A chat line. Also client-id'd, for the same reason comments are. */
  | { t: "chat"; id: string; body: string }
  /**
   * Asks for a page of chat older than `before`.
   *
   * Chat is written through as it is said, so a board talked on for days has
   * more than any single `welcome` should carry. `before: null` asks for the
   * newest page, which is how a client that has just arrived reads back without
   * having to guess where the room's window starts. The answer is
   * `chat-history`, and asking again with the oldest id it holds walks the rest.
   */
  | { t: "chat-history"; before: ChatCursor | null }
  /**
   * The host admitting a guest whose request they were shown.
   *
   * Names the connection, not the guest's user id: two tabs of one browser are
   * two people, and only one of them asked. The server checks that this socket
   * is the owner of the board before it seats anyone.
   */
  | { t: "approve"; socketId: string }
  | { t: "deny"; socketId: string }
  | { t: "ping" };

/* -------------------------------------------------------------------------- */
/*                                 server → client                            */
/* -------------------------------------------------------------------------- */

export type ServerMessage =
  | {
      t: "welcome";
      board: { id: string; title: string };
      self: Peer & {
        socketId: string;
        /**
         * Whether this connection is anonymous.
         *
         * Said by the server rather than inferred from `userId`: a guest's id is
         * the server's, so comparing it with the id the browser asked for would
         * answer "not a guest" for every guest.
         */
        guest: boolean;
      };
      elements: SceneElement[];
      files: SceneFile[];
      peers: Peer[];
      /** Keyed by socket id, so every connection is a cursor. */
      presence: Record<string, PresenceEntry>;
      /** A turn already in flight, so a late join sees "drawing 3 of 5". */
      agent?: AgentTurn | null;
      /** The board's comment threads, so a late join sees every pin. */
      comments?: BoardComment[];
      /** Recent chat, oldest first, so a late join can read back. */
      chat?: ChatMessage[];
      /**
       * Whether there is chat older than `chat`.
       *
       * The welcome window is the newest few hundred lines, so a board with days
       * of talk says so here and the panel offers to load the rest rather than
       * pretending the conversation began at the top of the window.
       */
      chatHasOlder?: boolean;
      /**
       * Guests waiting at the door. Sent to the owner, so a host who arrives
       * after the knock still finds the request instead of an empty board.
       */
      requests?: JoinRequest[];
    }
  /**
   * This guest is not in the room: the board is waiting on its host.
   *
   * A distinct message rather than an error, because nothing went wrong — the
   * client should say who it is waiting for, and keep the socket open.
   */
  | {
      t: "join-pending";
      board: { id: string; title: string };
      self: { socketId: string; userId: string; name: string };
      /** The owner's name, so the guest knows who has to let them in. */
      host: string | null;
    }
  /** A guest knocked. Only the owner can act on it. */
  | { t: "join-request"; request: JoinRequest }
  /** The guest gave up, was denied, or was admitted elsewhere. */
  | { t: "join-request-gone"; socketId: string }
  /**
   * A batch of elements, and whether an agent authored it.
   *
   * `from` is a user id, and a guest chooses their own id, so it cannot answer
   * this: a person who named themselves `agent:x` would otherwise be drawn
   * progressively like an agent's artifact. The server knows which it is, so it
   * says so.
   */
  | { t: "elements"; elements: SceneElement[]; from: string; agent?: boolean }
  | { t: "files"; files: SceneFile[]; from: string }
  | ({ t: "presence"; socketId: string; userId: string } & PresenceState)
  | { t: "peer-joined"; peer: Peer; socketId: string }
  | { t: "peer-left"; userId: string; socketId: string }
  /**
   * The owner renamed the board while people were inside it.
   *
   * Visibility has no equivalent message: closing a board evicts the people who
   * may no longer see it, so there is nobody left to tell.
   */
  | { t: "board-title"; title: string }
  /** `from` started or stopped following `target`. */
  | { t: "follow"; from: string; target: string; action: FollowAction }
  /** The followed connection's viewport, pushed only while it is followed. */
  | { t: "viewport"; from: string; bounds: ViewportBounds }
  /** A comment was added, or a thread was resolved. Idempotent by `id`. */
  | { t: "comment"; comment: BoardComment }
  /** Comments that are gone. A deleted thread names its root and its replies. */
  | { t: "comments-deleted"; ids: string[] }
  /** A chat line. */
  | { t: "chat"; message: ChatMessage }
  /**
   * One page of chat, oldest-first, plus whether anything older survives.
   *
   * `hasMore` is what stops the client from asking forever: a page shorter than
   * the size is the end of the conversation, and the next request would return
   * nothing but would still cost a round trip.
   */
  | { t: "chat-history"; messages: ChatMessage[]; hasMore: boolean }
  /** The whole supervision tree, sent whenever a stage or a count changes. */
  | ({ t: "agent" } & AgentTurn)
  | { t: "error"; code: string; message: string }
  | { t: "pong" };

/* -------------------------------------------------------------------------- */
/*                                 validation                                 */
/* -------------------------------------------------------------------------- */

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isShortString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * A comment or chat body, normalised once on the way in.
 *
 * Newlines are kept (a note may be a few short lines), Windows line endings are
 * folded so the stored string is the same on every platform, and the ends are
 * trimmed so trailing whitespace does not spend the length budget. An empty or
 * oversized body is refused whole rather than silently cut.
 */
function normalizeAnnotationBody(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const body = value.replace(/\r\n/g, "\n").trim();
  if (body.length === 0 || body.length > MAX_ANNOTATION_BODY_LENGTH) return null;
  return body;
}

/**
 * A history cursor, or `null` for "the newest page".
 *
 * Normalised to the ISO form rows are read back in, so the value the server
 * compares with is the same shape the rows hold rather than whatever spelling a
 * client happened to keep.
 */
function parseChatCursor(value: unknown): ParseResult<ChatCursor | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (!isRecord(value)) return { ok: false, error: "Invalid chat cursor" };

  const { createdAt, id } = value;
  if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt))) {
    return { ok: false, error: "Invalid cursor timestamp" };
  }
  if (!isShortString(id, 128)) return { ok: false, error: "Invalid cursor id" };

  return { ok: true, value: { createdAt: new Date(createdAt).toISOString(), id } };
}

/** A comment's scene position, bounded like a viewport so a pin cannot fly off. */
function parseAnnotationPoint(
  value: Record<string, unknown>,
): ParseResult<{ x: number; y: number }> {
  const { x, y } = value;
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
    return { ok: false, error: "comment needs a finite position" };
  }
  if (Math.abs(x) > MAX_VIEWPORT_BOUNDS || Math.abs(y) > MAX_VIEWPORT_BOUNDS) {
    return { ok: false, error: "comment position out of range" };
  }
  return { ok: true, value: { x, y } };
}

/**
 * Viewport bounds, validated wherever they arrive: the wire is not a trusted
 * place, and a bad rectangle would move every other person's canvas.
 */
function parseBounds(
  value: unknown,
): ParseResult<ViewportBounds> {
  if (!isRecord(value)) {
    return { ok: false, error: "bounds must be an object" };
  }

  const { x, y, width, height } = value;
  if (
    !isFiniteNumber(x) ||
    !isFiniteNumber(y) ||
    !isFiniteNumber(width) ||
    !isFiniteNumber(height)
  ) {
    return { ok: false, error: "bounds must be finite numbers" };
  }
  if (width <= 0 || height <= 0) {
    return { ok: false, error: "bounds must have a positive size" };
  }
  if (
    Math.abs(x) > MAX_VIEWPORT_BOUNDS ||
    Math.abs(y) > MAX_VIEWPORT_BOUNDS ||
    width > MAX_VIEWPORT_BOUNDS ||
    height > MAX_VIEWPORT_BOUNDS
  ) {
    return { ok: false, error: "bounds out of range" };
  }

  return { ok: true, value: { x, y, width, height } };
}

/**
 * A client-composed drawing, read as loosely as it can safely be.
 *
 * What is checked here is what a client cannot be trusted to get right and what
 * needs no context: that it names a template the catalog has, so a stale tab
 * cannot ask for a layout this build does not draw. The rest is passed through
 * for the server's own parser, which is the gate that turns a plan into elements
 * and names whatever it could not read.
 */
function parseAskPlan(value: unknown): ParseResult<AskPlan> {
  if (!isRecord(value)) {
    return { ok: false, error: "plan must be an object" };
  }
  if (value.mode !== "scaffold") {
    return { ok: false, error: 'plan mode must be "scaffold"' };
  }
  if (!isRecord(value.scaffold)) {
    return { ok: false, error: "plan needs a scaffold" };
  }

  const { template, title } = value.scaffold;
  if (typeof template !== "string" || !isScaffoldTemplate(template)) {
    return {
      ok: false,
      error: `plan template must be one of ${SCAFFOLDS.map((entry) => entry.id).join(", ")}`,
    };
  }
  if (title !== undefined && typeof title !== "string") {
    return { ok: false, error: "plan title must be a string" };
  }

  // Clipped rather than refused: a gallery that sends a long name for its own
  // template has not misunderstood the request.
  const named =
    typeof title === "string"
      ? title.replace(/\s+/g, " ").trim().slice(0, MAX_SCAFFOLD_TITLE)
      : "";

  return {
    ok: true,
    value: {
      mode: "scaffold",
      scaffold: { template, ...(named.length > 0 ? { title: named } : {}) },
    },
  };
}

function parseSceneElement(value: unknown): SceneElement | null {
  if (!isRecord(value)) return null;
  if (!isShortString(value.id, 256)) return null;
  if (!isShortString(value.type, 64)) return null;
  if (!isFiniteNumber(value.version)) return null;
  if (!isFiniteNumber(value.versionNonce)) return null;

  // Elements are kept as the client sent them, because the renderer needs
  // fields this layer does not model. That makes the whole object the payload,
  // so its size is what has to be bounded — see `MAX_ELEMENT_BYTES`.
  let bytes: number;
  try {
    bytes = JSON.stringify(value).length;
  } catch {
    return null;
  }
  if (bytes > MAX_ELEMENT_BYTES) return null;

  return {
    ...value,
    id: value.id,
    type: value.type,
    version: value.version,
    versionNonce: value.versionNonce,
    index: typeof value.index === "string" ? value.index : null,
    isDeleted: value.isDeleted === true,
  };
}

function parseSceneFile(value: unknown): SceneFile | null {
  if (!isRecord(value)) return null;
  if (!isShortString(value.id, 256)) return null;
  if (!isImageMimeType(value.mimeType)) return null;
  if (!isShortString(value.dataURL, 32 * 1024 * 1024)) return null;
  if (!value.dataURL.startsWith("data:")) return null;

  return {
    id: value.id,
    mimeType: value.mimeType.trim().toLowerCase(),
    dataURL: value.dataURL,
    created: isFiniteNumber(value.created) ? value.created : Date.now(),
    version: isFiniteNumber(value.version) ? value.version : undefined,
  };
}

function parsePointerTool(value: unknown): PointerTool | undefined {
  return typeof value === "string" &&
    (POINTER_TOOLS as readonly string[]).includes(value)
    ? (value as PointerTool)
    : undefined;
}

function parsePresence(value: Record<string, unknown>): PresenceState {
  let pointer: PresenceState["pointer"] = null;
  if (isRecord(value.pointer)) {
    const tool = parsePointerTool(value.pointer.tool);
    pointer = {
      x: isFiniteNumber(value.pointer.x) ? value.pointer.x : 0,
      y: isFiniteNumber(value.pointer.y) ? value.pointer.y : 0,
      ...(tool ? { tool } : {}),
    };
  }

  const selectedElementIds = Array.isArray(value.selectedElementIds)
    ? value.selectedElementIds
        .filter((id): id is string => typeof id === "string")
        .slice(0, MAX_SELECTED_IDS)
    : [];

  return {
    pointer,
    button: value.button === "down" ? "down" : "up",
    selectedElementIds,
  };
}

/**
 * Validates an untrusted WebSocket payload. Runtimes disagree on whether a
 * text frame arrives as a string (raw Bun) or an already-parsed object
 * (Elysia runs `JSON.parse` on `{`/`[` payloads), so both are accepted.
 * Returns a discriminated result so callers can reply with a protocol error
 * instead of dropping the connection.
 */
export function parseClientMessage(raw: unknown): ParseResult<ClientMessage> {
  let payload: unknown = raw;

  if (typeof raw === "string") {
    try {
      payload = JSON.parse(raw);
    } catch {
      return { ok: false, error: "Invalid JSON" };
    }
  } else if (raw instanceof Uint8Array) {
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return { ok: false, error: "Invalid JSON" };
    }
  }

  if (!isRecord(payload) || typeof payload.t !== "string") {
    return { ok: false, error: "Missing message type" };
  }

  switch (payload.t) {
    case "hello": {
      const user = payload.user;
      if (!isShortString(payload.boardId, 128)) {
        return { ok: false, error: "Invalid boardId" };
      }
      if (!isRecord(user)) {
        return { ok: false, error: "Invalid user" };
      }
      if (!isShortString(user.userId, 128)) {
        return { ok: false, error: "Invalid userId" };
      }
      if (!isShortString(user.name, MAX_NAME_LENGTH)) {
        return { ok: false, error: "Invalid name" };
      }
      return {
        ok: true,
        value: {
          t: "hello",
          boardId: payload.boardId,
          user: { userId: user.userId, name: user.name },
        },
      };
    }

    case "elements": {
      if (!Array.isArray(payload.elements)) {
        return { ok: false, error: "elements must be an array" };
      }
      if (payload.elements.length > MAX_ELEMENTS_PER_MESSAGE) {
        return { ok: false, error: "Too many elements in one message" };
      }

      const elements: SceneElement[] = [];
      for (const element of payload.elements) {
        const parsed = parseSceneElement(element);
        if (!parsed) return { ok: false, error: "Invalid element" };
        elements.push(parsed);
      }

      return { ok: true, value: { t: "elements", elements } };
    }

    case "files": {
      if (!Array.isArray(payload.files)) {
        return { ok: false, error: "files must be an array" };
      }
      if (payload.files.length > MAX_FILES_PER_MESSAGE) {
        return { ok: false, error: "Too many files in one message" };
      }

      const files: SceneFile[] = [];
      for (const file of payload.files) {
        const parsed = parseSceneFile(file);
        if (!parsed) return { ok: false, error: "Invalid file" };
        files.push(parsed);
      }

      return { ok: true, value: { t: "files", files } };
    }

    case "presence": {
      return { ok: true, value: { t: "presence", ...parsePresence(payload) } };
    }

    case "ask": {
      if (typeof payload.prompt !== "string") {
        return { ok: false, error: "ask needs a prompt" };
      }

      // Collapsed on the way in: a prompt is one sentence, and whitespace a
      // client chose to send would otherwise count against the cap.
      const prompt = payload.prompt.replace(/\s+/g, " ").trim();
      if (prompt.length === 0) {
        return { ok: false, error: "ask needs a prompt" };
      }
      if (prompt.length > MAX_AGENT_PROMPT_LENGTH) {
        return {
          ok: false,
          error: `prompt is too long (max ${MAX_AGENT_PROMPT_LENGTH})`,
        };
      }

      // An ask may say where the asker is looking, so the turn is drawn there
      // rather than at the scene origin. Bad bounds are refused whole: a
      // half-trusted rectangle would put the work somewhere nobody chose.
      let viewport: ViewportBounds | undefined;
      if (payload.viewport !== undefined) {
        const parsed = parseBounds(payload.viewport);
        if (!parsed.ok) return parsed;
        viewport = parsed.value;
      }

      // A client that already knows what to draw says so. Refused whole when it
      // names something this build cannot draw: a turn that fell back to the
      // planner would spend a model call on a template.
      let plan: AskPlan | undefined;
      if (payload.plan !== undefined) {
        const parsed = parseAskPlan(payload.plan);
        if (!parsed.ok) return parsed;
        plan = parsed.value;
      }

      return {
        ok: true,
        value: {
          t: "ask",
          prompt,
          ...(viewport ? { viewport } : {}),
          ...(plan ? { plan } : {}),
        },
      };
    }

    case "cancel": {
      // Nothing to read: the message names the connection it arrived on, which the
      // socket already is.
      return { ok: true, value: { t: "cancel" } };
    }

    case "revert": {
      if (!isShortString(payload.requestId, 64)) {
        return { ok: false, error: "revert needs a request id" };
      }
      return { ok: true, value: { t: "revert", requestId: payload.requestId } };
    }

    case "comment": {
      if (!isShortString(payload.id, 128)) {
        return { ok: false, error: "comment needs an id" };
      }

      // A root has no parent; a reply names one. `undefined` is accepted as
      // "root" so a client that only ever sends roots does not have to say null.
      let parentId: string | null = null;
      if (payload.parentId !== undefined && payload.parentId !== null) {
        if (!isShortString(payload.parentId, 128)) {
          return { ok: false, error: "Invalid parent id" };
        }
        parentId = payload.parentId;
      }

      const point = parseAnnotationPoint(payload);
      if (!point.ok) return point;

      const body = normalizeAnnotationBody(payload.body);
      if (body === null) {
        return {
          ok: false,
          error: `comment must be 1 to ${MAX_ANNOTATION_BODY_LENGTH} characters`,
        };
      }

      return {
        ok: true,
        value: {
          t: "comment",
          id: payload.id,
          parentId,
          x: point.value.x,
          y: point.value.y,
          body,
        },
      };
    }

    case "comment-resolve": {
      if (!isShortString(payload.id, 128)) {
        return { ok: false, error: "comment-resolve needs an id" };
      }
      if (typeof payload.resolved !== "boolean") {
        return { ok: false, error: "resolved must be a boolean" };
      }
      return {
        ok: true,
        value: { t: "comment-resolve", id: payload.id, resolved: payload.resolved },
      };
    }

    case "comment-delete": {
      if (!isShortString(payload.id, 128)) {
        return { ok: false, error: "comment-delete needs an id" };
      }
      return { ok: true, value: { t: "comment-delete", id: payload.id } };
    }

    case "chat": {
      if (!isShortString(payload.id, 128)) {
        return { ok: false, error: "chat needs an id" };
      }

      const body = normalizeAnnotationBody(payload.body);
      if (body === null) {
        return {
          ok: false,
          error: `message must be 1 to ${MAX_ANNOTATION_BODY_LENGTH} characters`,
        };
      }

      return { ok: true, value: { t: "chat", id: payload.id, body } };
    }

    case "chat-history": {
      const parsed = parseChatCursor(payload.before);
      if (!parsed.ok) return parsed;
      return { ok: true, value: { t: "chat-history", before: parsed.value } };
    }

    case "follow": {
      if (!isShortString(payload.target, 128)) {
        return { ok: false, error: "Invalid follow target" };
      }
      if (payload.action !== "follow" && payload.action !== "unfollow") {
        return { ok: false, error: "Invalid follow action" };
      }
      return {
        ok: true,
        value: {
          t: "follow",
          target: payload.target,
          action: payload.action,
        },
      };
    }

    case "approve":
    case "deny": {
      // The server re-checks that the sender is this board's owner; the parser
      // only guarantees it named something that could be a connection.
      if (!isShortString(payload.socketId, 128)) {
        return { ok: false, error: "Invalid socket id" };
      }
      return {
        ok: true,
        value: { t: payload.t as "approve" | "deny", socketId: payload.socketId },
      };
    }

    case "viewport": {
      const parsed = parseBounds(payload.bounds);
      if (!parsed.ok) return parsed;

      return { ok: true, value: { t: "viewport", bounds: parsed.value } };
    }

    case "ping": {
      return { ok: true, value: { t: "ping" } };
    }

    default:
      return { ok: false, error: `Unknown message type: ${payload.t}` };
  }
}
