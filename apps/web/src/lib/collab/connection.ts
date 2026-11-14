"use client";

import type {
  AskPlan,
  BoardComment,
  ChatCursor,
  ChatMessage,
  ClientMessage,
  FollowAction,
  JoinRequest,
  Peer,
  PresenceState,
  SceneElement,
  SceneFile,
  ServerMessage,
  ViewportBounds,
} from "@qqdraw/shared";
import type { Identity } from "../identity";

export type CollabStatus = "connecting" | "open" | "reconnecting" | "closed";

export type WelcomeMessage = Extract<ServerMessage, { t: "welcome" }>;

export type CollabHandlers = {
  onStatus(status: CollabStatus): void;
  onWelcome(message: WelcomeMessage): void;
  onElements(elements: SceneElement[], from: string, agent?: boolean): void;
  onFiles(files: SceneFile[], from: string): void;
  onPresence(message: Extract<ServerMessage, { t: "presence" }>): void;
  onPeerJoined(peer: Peer, socketId: string): void;
  onPeerLeft(userId: string, socketId: string): void;
  /** The owner renamed the board while this connection was inside it. */
  onBoardTitle(title: string): void;
  onFollow(message: Extract<ServerMessage, { t: "follow" }>): void;
  onViewport(message: Extract<ServerMessage, { t: "viewport" }>): void;
  /** The whole supervision tree, whenever a stage or a count changes. */
  onAgent(turn: Extract<ServerMessage, { t: "agent" }>): void;
  /** A refused action worth showing: too long, still busy, not signed in. */
  onError?(message: { code: string; message: string }): void;
  /** A comment was added or a thread was resolved. Idempotent by id. */
  onComment?(comment: BoardComment): void;
  /** Comments that are gone, thread and replies in one message. */
  onCommentsDeleted?(ids: string[]): void;
  /** A chat line. */
  onChat?(message: ChatMessage): void;
  /** A page of older chat, oldest-first, and whether more survives behind it. */
  onChatHistory?(messages: ChatMessage[], hasMore: boolean): void;
  /** The socket closed; `code` says why, which the chrome renders. */
  onClosed?(code: number): void;
  /**
   * This guest is at the door, not in the room.
   *
   * Carries the name the tab would join under, so the waiting screen can show
   * it without the client having to remember what it asked with.
   */
  onJoinPending(message: Extract<ServerMessage, { t: "join-pending" }>): void;
  /** A guest knocked; only the board's owner receives these. */
  onJoinRequest(request: JoinRequest): void;
  onJoinRequestGone(socketId: string): void;
};

export type CollabOptions = {
  url: string;
  boardId: string;
  identity: Identity;
  handlers: CollabHandlers;
};

const PRESENCE_INTERVAL_MS = 40;
const PING_INTERVAL_MS = 25_000;
const MAX_BACKOFF_MS = 8_000;

/**
 * Framework-free WebSocket client for the board protocol.
 *
 * Owns reconnection, heartbeats and presence throttling so the React layer can
 * stay declarative.
 */
export class CollabConnection {
  status: CollabStatus = "closed";

  private readonly options: CollabOptions;
  private handlers: CollabHandlers;
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private presenceTimer: number | null = null;
  private pendingPresence: PresenceState | null = null;
  private lastPresenceAt = 0;
  private attempt = 0;
  private disposed = false;
  private fatal = false;

  constructor(options: CollabOptions) {
    this.options = options;
    this.handlers = options.handlers;
  }

  setHandlers(handlers: CollabHandlers): void {
    this.handlers = handlers;
  }

  connect(): void {
    if (this.disposed || this.fatal) return;

    this.setStatus(this.attempt === 0 ? "connecting" : "reconnecting");

    const socket = new WebSocket(this.options.url);
    this.socket = socket;

    socket.onopen = () => {
      this.send({
        t: "hello",
        boardId: this.options.boardId,
        user: {
          userId: this.options.identity.userId,
          name: this.options.identity.name,
        },
      });
      this.startPing();
    };

    socket.onmessage = (event) => {
      if (typeof event.data === "string") {
        this.handleFrame(event.data);
      }
    };

    socket.onclose = (event) => {
      this.stopPing();
      this.socket = null;

      // These mean "this socket may not be here", not "the network blinked":
      // 4401 no session, 4403 access revoked (private, removed, banned),
      // 4404 no such board, 4409 kicked by the owner. Reconnecting would just be
      // refused again, or would undo the kick.
      if (
        event.code === 4401 ||
        event.code === 4403 ||
        event.code === 4404 ||
        event.code === 4409
      ) {
        this.fatal = true;
      }

      if (!this.disposed && !this.fatal) {
        this.scheduleReconnect();
      } else {
        this.setStatus("closed");
      }

      this.handlers.onClosed?.(event.code);
    };

    socket.onerror = () => {
      // `close` follows and handles reconnection.
    };
  }

  disconnect(): void {
    this.disposed = true;
    this.clearTimers();

    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.setStatus("closed");
  }

  sendElements(elements: readonly SceneElement[]): void {
    if (elements.length === 0) return;
    this.send({ t: "elements", elements: [...elements] });
  }

  sendFiles(files: readonly SceneFile[]): void {
    if (files.length === 0) return;
    this.send({ t: "files", files: [...files] });
  }

  /** `unfollow` names the connection that was being followed. */
  sendFollow(target: string, action: FollowAction): void {
    this.send({ t: "follow", target, action });
  }

  sendViewport(bounds: ViewportBounds): void {
    this.send({ t: "viewport", bounds });
  }

  /**
   * Asks the room to draw something. The server decides the request id.
   *
   * `viewport` is where this tab is looking, so the turn is drawn in front of
   * the person who asked instead of at the scene origin.
   *
   * `plan` is a drawing this tab already decided on — the template gallery's
   * blank scaffold. The turn still runs on the server, with cursors and a revert,
   * but skips the planner, so a blank template costs nothing to decide.
   */
  sendAsk(prompt: string, viewport?: ViewportBounds, plan?: AskPlan): void {
    this.send({
      t: "ask",
      prompt,
      ...(viewport ? { viewport } : {}),
      ...(plan ? { plan } : {}),
    });
  }

  /**
   * Stops the turn this tab started, if one is still running.
   *
   * Best effort: the run stops at its next checkpoint, so whatever it had already
   * drawn stays and the turn reports `cancelled` — which is what makes the rail
   * offer to undo it.
   */
  sendCancel(): void {
    this.send({ t: "cancel" });
  }

  /**
   * Takes back one turn. The room already knows which elements that turn drew,
   * so this names the request and nothing else.
   */
  sendRevert(requestId: string): void {
    this.send({ t: "revert", requestId });
  }

  /** Pins a comment, or answers one when `parentId` is set. */
  sendComment(input: {
    id: string;
    parentId: string | null;
    x: number;
    y: number;
    body: string;
  }): void {
    this.send({ t: "comment", ...input });
  }

  sendResolveComment(id: string, resolved: boolean): void {
    this.send({ t: "comment-resolve", id, resolved });
  }

  deleteComment(id: string): void {
    this.send({ t: "comment-delete", id });
  }

  /** A chat line. The id is the client's, so a retry cannot duplicate it. */
  sendChat(id: string, body: string): void {
    this.send({ t: "chat", id, body });
  }

  /** Asks for chat older than `before`; `null` asks for the newest page. */
  requestChatHistory(before: ChatCursor | null): void {
    this.send({ t: "chat-history", before });
  }

  /**
   * Admitting a guest. Only the board's owner may send these; the server checks
   * the account rather than trusting the button.
   */
  approveGuest(socketId: string): void {
    this.send({ t: "approve", socketId });
  }

  denyGuest(socketId: string): void {
    this.send({ t: "deny", socketId });
  }

  /**
   * Pointer moves arrive at input rate; coalesce to ~25fps.
   */
  sendPresence(presence: PresenceState): void {
    this.pendingPresence = presence;

    const elapsed = Date.now() - this.lastPresenceAt;
    if (elapsed >= PRESENCE_INTERVAL_MS) {
      this.flushPresence();
      return;
    }

    if (this.presenceTimer === null) {
      this.presenceTimer = window.setTimeout(() => {
        this.presenceTimer = null;
        this.flushPresence();
      }, PRESENCE_INTERVAL_MS - elapsed);
    }
  }

  private flushPresence(): void {
    const presence = this.pendingPresence;
    this.pendingPresence = null;
    if (!presence) return;

    this.lastPresenceAt = Date.now();
    this.send({ t: "presence", ...presence });
  }

  private send(message: ClientMessage): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify(message));
  }

  private handleFrame(raw: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }

    switch (message.t) {
      case "welcome": {
        this.attempt = 0;
        this.setStatus("open");
        this.handlers.onWelcome(message);
        break;
      }
      case "elements": {
        this.handlers.onElements(message.elements, message.from, message.agent);
        break;
      }
      case "files": {
        this.handlers.onFiles(message.files, message.from);
        break;
      }
      case "presence": {
        this.handlers.onPresence(message);
        break;
      }
      case "peer-joined": {
        this.handlers.onPeerJoined(message.peer, message.socketId);
        break;
      }
      case "peer-left": {
        this.handlers.onPeerLeft(message.userId, message.socketId);
        break;
      }
      case "board-title": {
        this.handlers.onBoardTitle(message.title);
        break;
      }
      case "follow": {
        this.handlers.onFollow(message);
        break;
      }
      case "viewport": {
        this.handlers.onViewport(message);
        break;
      }
      case "agent": {
        this.handlers.onAgent(message);
        break;
      }
      case "comment": {
        this.handlers.onComment?.(message.comment);
        break;
      }
      case "comments-deleted": {
        this.handlers.onCommentsDeleted?.(message.ids);
        break;
      }
      case "chat": {
        this.handlers.onChat?.(message.message);
        break;
      }
      case "chat-history": {
        this.handlers.onChatHistory?.(message.messages, message.hasMore);
        break;
      }
      case "join-pending": {
        this.handlers.onJoinPending(message);
        break;
      }
      case "join-request": {
        this.handlers.onJoinRequest(message.request);
        break;
      }
      case "join-request-gone": {
        this.handlers.onJoinRequestGone(message.socketId);
        break;
      }
      case "error": {
        this.handlers.onError?.({ code: message.code, message: message.message });

        // A missing board will never come back by retrying.
        if (message.code === "not-found") {
          this.fatal = true;
          this.setStatus("closed");
        }
        break;
      }
      case "pong": {
        break;
      }
    }
  }

  private scheduleReconnect(): void {
    const backoff = Math.min(500 * 2 ** this.attempt, MAX_BACKOFF_MS);
    const jitter = Math.random() * 250;

    this.attempt += 1;
    this.setStatus("reconnecting");

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, backoff + jitter);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      this.send({ t: "ping" });
    }, PING_INTERVAL_MS);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearTimers(): void {
    this.stopPing();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.presenceTimer !== null) {
      window.clearTimeout(this.presenceTimer);
      this.presenceTimer = null;
    }
  }

  private setStatus(status: CollabStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.handlers.onStatus(status);
  }
}
