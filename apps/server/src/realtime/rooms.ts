import {
  MAX_CHAT_HISTORY,
  MAX_COMMENTS_PER_BOARD,
  isTurnInFlight,
  mergeElements,
  sortByFractionalIndex,
  type AgentTurn,
  type BoardComment,
  type ChatMessage,
  type Peer,
  type PeerKind,
  type PointerPosition,
  type PresenceEntry,
  type PresenceState,
  type SceneElement,
  type SceneFile,
  type ServerMessage,
} from "@qqdraw/shared";
import {
  getBoard,
  loadAnnotations,
  loadScene,
  reconcileBoardFiles,
  saveFiles,
  saveScene,
} from "../boards/service.ts";
import { renderableElements } from "../boards/renderable.ts";
import { env } from "../env.ts";
import { dataUrlByteLength } from "../files/data-url.ts";
import { referencedFileIds } from "../files/references.ts";

export type Member = {
  socketId: string;
  userId: string;
  name: string;
  joinedAt: number;
  /** A person, or an agent drawing on one's behalf. Decided here, not by a client. */
  kind: PeerKind;
  presence: PresenceState;
  /** Sends a pre-serialised payload to this socket. */
  send: (payload: string) => void;
  close: (code?: number, reason?: string) => void;
};

/**
 * How long a file must have been here before it can be called unreferenced.
 *
 * Files arrive in their own message, so for a moment a file has no element
 * pointing at it yet. Anything younger than this is left alone.
 */
const FILE_GRACE_MS = 60_000;

/**
 * How much room one element takes, in characters of JSON.
 *
 * The same measure the wire uses (`MAX_ELEMENT_BYTES`) and the same ones the
 * flush writes, so a scene's budget means the same thing in memory, on the wire
 * and in the row. `JSON.stringify` cannot throw for a parsed frame, but a test
 * can hand this a stray value, so it answers zero rather than bringing a board
 * down over its bookkeeping.
 */
function elementByteLength(element: SceneElement): number {
  try {
    return JSON.stringify(element).length;
  } catch {
    return 0;
  }
}

export type FileIntake = { accepted: SceneFile[]; refused: SceneFile[] };

/**
 * How long a room tolerates a turn that has not finished.
 *
 * Sized from the slowest legitimate turn rather than from how long a good one
 * takes, because the cost of being wrong is asymmetric: too short and a working
 * turn is guillotined mid-draw, too long and a lost turn keeps the board's one
 * agent slot a little longer than it should.
 *
 * The arithmetic, from the parts that are bounded: a judgement (15s, its own
 * timeout), two planner attempts at `REQUEST_TIMEOUT_MS` (60s each), and the
 * drawing budget plus settle (~5s). That is ~140s; this rounds it up and leaves
 * the margin to the parts that are not bounded at all.
 *
 * This is the backstop, not the plan. A person who is tired of waiting presses
 * stop; this is what happens when nobody is watching.
 */
export const TURN_DEADLINE_MS = 180_000;

/**
 *
 * Elements are merged with Excalidraw's own last-write-wins rule
 * (`version`, then lowest `versionNonce`), so the server and every client
 * converge on the same scene without a full CRDT.
 */
export class Room {
  readonly boardId: string;
  private currentTitle: string;

  private readonly elements = new Map<string, SceneElement>();
  /** Serialized size per element, so the board's total is arithmetic. */
  private readonly elementBytes = new Map<string, number>();
  private sceneBytes = 0;
  private readonly maxElements: number;
  private readonly maxSceneBytes: number;
  private readonly files = new Map<string, SceneFile>();
  /** Decoded size per file, so the board's total is arithmetic, not a scan. */
  private readonly fileSizes = new Map<string, number>();
  /** When each file arrived; a file is not orphaned while it is this new. */
  private readonly fileReceivedAt = new Map<string, number>();
  private fileBytes = 0;
  private readonly maxFileBytes: number;
  private readonly fileGraceMs: number;
  private readonly members = new Map<string, Member>();

  /**
   * Comments and chat, kept live alongside the scene.
   *
   * Like elements, they live here so a late join is handed a complete board
   * instead of replaying a stream, and so two people writing at once converge on
   * one order. Unlike the scene they are small and low-frequency, so they are
   * persisted the moment they change rather than on the scene's debounce.
   */
  private readonly comments = new Map<string, BoardComment>();
  private readonly chat: ChatMessage[] = [];
  /**
   * Whether older chat exists than this room holds.
   *
   * The window is bounded, Postgres is not, so this is what tells the panel it
   * can scroll further back. It is never unset: lines are only ever appended, so
   * once something older exists it keeps existing.
   */
  private chatHasOlder = false;

  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushInFlight: Promise<void> | null = null;

  /**
   * The turn in flight, kept in the room rather than in a request handler.
   *
   * A turn lasts seconds, so someone joining or reconnecting mid-run has to be
   * told what is happening instead of seeing an empty board and then elements
   * appearing from nowhere. Live state, deliberately not persisted: a restarted
   * server has no cursor to show, and claiming otherwise would be a lie.
   */
  private turn: AgentTurn | null = null;
  /**
   * When the turn in flight started, for the staleness rule below.
   *
   * Reset on a terminal state, so the question "how long has this been running"
   * is asked of a live turn only.
   */
  private turnStartedAt: number | null = null;
  private readonly turnDeadlineMs: number;
  private readonly now: () => number;

  constructor(
    boardId: string,
    title: string,
    scene: {
      elements: SceneElement[];
      files: SceneFile[];
      fileSizes?: Record<string, number>;
      comments?: BoardComment[];
      chat?: ChatMessage[];
      chatHasOlder?: boolean;
    },
    options: {
      maxFileBytes?: number;
      fileGraceMs?: number;
      maxElements?: number;
      maxSceneBytes?: number;
      /** Injected so a test can age a turn without waiting two minutes. */
      turnDeadlineMs?: number;
      now?: () => number;
    } = {},
  ) {
    this.boardId = boardId;
    this.currentTitle = title;
    this.turnDeadlineMs = options.turnDeadlineMs ?? TURN_DEADLINE_MS;
    this.now = options.now ?? Date.now;
    this.maxFileBytes = options.maxFileBytes ?? env.maxBoardFileBytes;
    this.fileGraceMs = options.fileGraceMs ?? FILE_GRACE_MS;
    this.maxElements = options.maxElements ?? env.maxBoardElements;
    this.maxSceneBytes = options.maxSceneBytes ?? env.maxBoardSceneBytes;
    // A stored element the canvas cannot render would take the whole board down
    // when it is next painted, so it stops here rather than at the renderer.
    for (const element of renderableElements(scene.elements)) {
      this.elements.set(element.id, element);
      const bytes = elementByteLength(element);
      this.elementBytes.set(element.id, bytes);
      this.sceneBytes += bytes;
    }
    for (const file of scene.files) {
      this.files.set(file.id, file);
      const sizeBytes =
        scene.fileSizes?.[file.id] ?? dataUrlByteLength(file.dataURL);
      this.fileSizes.set(file.id, sizeBytes);
      this.fileBytes += sizeBytes;
      // Stored files are old by definition.
      this.fileReceivedAt.set(file.id, 0);
    }
    for (const comment of scene.comments ?? []) {
      this.comments.set(comment.id, comment);
    }
    // Chat is already capped by the load query; trim again so a caller passing a
    // larger array cannot grow the room past its bound.
    const window = (scene.chat ?? []).slice(-MAX_CHAT_HISTORY);
    this.chat.push(...window);
    this.chatHasOlder =
      scene.chatHasOlder === true || window.length < (scene.chat ?? []).length;
  }

  get isEmpty(): boolean {
    return this.members.size === 0;
  }

  get title(): string {
    return this.currentTitle;
  }

  /**
   * Renames the room and tells everyone inside it.
   *
   * The database write is the caller's; this only keeps the in-memory authority
   * — and therefore every `welcome` — from disagreeing with it. Equal titles are
   * not broadcast, so a save that changes nothing costs nothing.
   */
  setTitle(title: string): void {
    if (title === this.currentTitle) return;
    this.currentTitle = title;
    this.broadcast({ t: "board-title", title });
  }

  get elementList(): SceneElement[] {
    return sortByFractionalIndex([...this.elements.values()]);
  }

  get fileList(): SceneFile[] {
    return [...this.files.values()];
  }

  addMember(member: Member): void {
    this.members.set(member.socketId, member);
  }

  removeMember(socketId: string): { userId: string; socketId: string } | null {
    const member = this.members.get(socketId);
    if (!member) return null;

    this.members.delete(socketId);
    return { userId: member.userId, socketId: member.socketId };
  }

  peers(): Peer[] {
    const byUser = new Map<string, Peer>();
    for (const member of this.members.values()) {
      const existing = byUser.get(member.userId);
      if (!existing || member.joinedAt < existing.joinedAt) {
        byUser.set(member.userId, {
          userId: member.userId,
          name: member.name,
          joinedAt: member.joinedAt,
          kind: member.kind,
        });
      }
    }
    return [...byUser.values()];
  }

  /** The turn in flight, for the welcome payload and for the agent rail. */
  get agentTurn(): AgentTurn | null {
    return this.turn;
  }

  /**
   * Whether an agent is still working.
   *
   * A finished turn is kept in the room so a late arrival can see what just
   * happened, so its presence is not the same question as "is anyone busy".
   *
   * A turn older than the deadline is not busy either. That is the self-healing
   * half of the turn deadline: the watchdog stops the run, and this makes the
   * room unblock even if the watchdog was somehow lost — a promise nobody can
   * settle, a process that slept through its timer. Being wrong in this direction
   * costs a second turn running beside a phantom one; being wrong the other way
   * costs the board its agent until it restarts.
   */
  get turnInFlight(): boolean {
    if (!isTurnInFlight(this.turn)) return false;
    if (this.turnStartedAt === null) return true;
    return this.now() - this.turnStartedAt < this.turnDeadlineMs;
  }

  /**
   * Replaces the turn snapshot and tells the room.
   *
   * Whole snapshots rather than deltas: the tree is one supervisor plus a few
   * workers, so sending it whole is cheaper than the ordering guarantees a
   * delta stream would need.
   */
  setAgentTurn(turn: AgentTurn | null): void {
    this.turn = turn;
    // "In flight since" is set once, by the first publish of a turn, so a
    // progress snapshot cannot restart the clock. A terminal snapshot clears it.
    this.turnStartedAt = isTurnInFlight(turn)
      ? (this.turnStartedAt ?? this.now())
      : null;
    if (turn) {
      this.broadcast({ t: "agent", ...turn });
    }
  }

  /**
   * One entry per open connection. A user with two tabs has two entries, which
   * is what lets both of their cursors survive a reload or a late join.
   */
  presenceSnapshot(): Record<string, PresenceEntry> {
    const snapshot: Record<string, PresenceEntry> = {};
    for (const member of this.members.values()) {
      snapshot[member.socketId] = {
        socketId: member.socketId,
        userId: member.userId,
        ...member.presence,
      };
    }
    return snapshot;
  }

  broadcast(message: ServerMessage, exceptSocketId?: string): void {
    const payload = JSON.stringify(message);
    for (const member of this.members.values()) {
      if (member.socketId === exceptSocketId) continue;
      member.send(payload);
    }
  }

  /**
   * Removes every member matching `predicate` and tells the room they left.
   *
   * Collecting matches before mutating matters: each `close` can synchronously
   * re-enter the ws close handler, and iterating a Map while it shrinks skips
   * entries. Because the members are already gone from `this.members`, the
   * close handler's `removeMember` returns null and does not broadcast twice.
   */
  evict(
    predicate: (member: Member) => boolean,
    code: number,
    reason: string,
  ): number {
    const doomed = [...this.members.values()].filter(predicate);

    for (const member of doomed) {
      this.members.delete(member.socketId);
      this.broadcast(
        {
          t: "peer-left",
          userId: member.userId,
          socketId: member.socketId,
        },
        member.socketId,
      );
      member.close(code, reason);
    }

    return doomed.length;
  }

  /**
   * Applies a batch of elements, within the board's ceilings.
   *
   * `dropped` is the part that would have made the board bigger than it is
   * allowed to be. Edits to work the board already holds are never dropped — a
   * full board still accepts a move, a rename or a delete — so the ceilings bound
   * growth rather than freezing the board at whatever filled it. The caller tells
   * the author, who is the one person who can delete something to make room.
   */
  applyElements(incoming: readonly SceneElement[]): {
    accepted: SceneElement[];
    rejected: SceneElement[];
    dropped: SceneElement[];
  } {
    const acceptable = renderableElements(incoming).filter(
      // A tombstone says "delete this". For an element we have never had there is
      // nothing to delete, so the tombstone carries no information — and
      // accepting it would let any client put back a cleaned-up tombstone, or
      // accumulate new ones forever. A tombstone for an element we do hold is
      // accepted, because other clients still have to hear about it.
      (element) => element.isDeleted !== true || this.elements.has(element.id),
    );

    // Split before merging, because the accounting depends on what a merge would
    // do: an update replaces bytes rather than adding them, and a losing version
    // changes nothing at all.
    const kept: SceneElement[] = [];
    const dropped: SceneElement[] = [];
    const claimed = new Set<string>();
    let elements = this.elements.size;
    let bytes = this.sceneBytes;

    for (const element of acceptable) {
      const existing = this.elements.get(element.id);
      const previous = existing ? (this.elementBytes.get(element.id) ?? 0) : 0;
      const next = elementByteLength(element);

      // An existing id is a replacement; a new one (or a second sighting in the
      // same batch) is growth.
      const isNew = !existing && !claimed.has(element.id);
      if (isNew && elements + 1 > this.maxElements) {
        dropped.push(element);
        continue;
      }
      if (bytes - previous + next > this.maxSceneBytes) {
        dropped.push(element);
        continue;
      }

      claimed.add(element.id);
      if (isNew) elements += 1;
      bytes = bytes - previous + next;
      kept.push(element);
    }

    const result = mergeElements(this.elements, kept);

    // Account for what actually won: a replacement replaces its bytes, and a
    // version that lost changes nothing.
    for (const element of result.accepted) {
      const previous = this.elementBytes.get(element.id) ?? 0;
      const size = elementByteLength(element);
      this.elementBytes.set(element.id, size);
      this.sceneBytes += size - previous;
    }

    if (result.accepted.length > 0) this.scheduleFlush();
    return { ...result, dropped };
  }

  /**
   * Takes a batch of files, up to the board's image ceiling.
   *
   * The ceiling is the board's stored bytes, not a per-file size: a thousand
   * images is the same problem as one enormous one, and only a total bounds a
   * collection. A file that does not fit is refused whole — half a picture is
   * not a picture — and the caller tells its author why.
   */
  registerFiles(files: readonly SceneFile[]): FileIntake {
    this.releaseUnreferencedFiles();

    const accepted: SceneFile[] = [];
    const refused: SceneFile[] = [];

    for (const file of files) {
      if (this.files.has(file.id)) continue;

      const sizeBytes = dataUrlByteLength(file.dataURL);
      if (this.fileBytes + sizeBytes > this.maxFileBytes) {
        refused.push(file);
        continue;
      }

      this.files.set(file.id, file);
      this.fileSizes.set(file.id, sizeBytes);
      this.fileReceivedAt.set(file.id, Date.now());
      this.fileBytes += sizeBytes;
      accepted.push(file);
    }

    if (accepted.length > 0) {
      void saveFiles(this.boardId, accepted).catch((error) => {
        console.error(`[room ${this.boardId}] failed to persist files`, error);
      });
    }

    return { accepted, refused };
  }

  /**
   * Forgets files nothing on the canvas points at any more.
   *
   * This is what makes deleting an image free space: the bytes stop counting
   * against the ceiling as soon as the deletion is seen, and the rows and blobs
   * themselves are collected when the room is evicted. Called from `registerFiles`
   * rather than every element batch, because files arrive rarely and the scene
   * can change constantly.
   */
  private releaseUnreferencedFiles(): void {
    const referenced = referencedFileIds([...this.elements.values()]);
    const now = Date.now();

    for (const [id, sizeBytes] of this.fileSizes) {
      if (referenced.has(id)) continue;
      if (now - (this.fileReceivedAt.get(id) ?? 0) < this.fileGraceMs) continue;

      this.files.delete(id);
      this.fileSizes.delete(id);
      this.fileReceivedAt.delete(id);
      this.fileBytes -= sizeBytes;
    }
  }

  updatePresence(socketId: string, presence: PresenceState): Member | null {
    const member = this.members.get(socketId);
    if (!member) return null;
    member.presence = presence;
    return member;
  }

  /**
   * Moves one member's cursor and tells the room.
   *
   * Agents are members for exactly this reason: their cursors live in the same
   * presence map as a person's, so someone joining mid-turn is handed a snapshot
   * that already has the cursors where they are. A separate agent channel would
   * have to re-derive that, and would get it wrong after a reconnect.
   *
   * Button and selection are reset: an agent points, it does not drag or select.
   */
  moveCursor(socketId: string, pointer: PointerPosition | null): boolean {
    const member = this.members.get(socketId);
    if (!member) return false;

    member.presence = { pointer, button: "up", selectedElementIds: [] };
    this.broadcast({
      t: "presence",
      socketId,
      userId: member.userId,
      ...member.presence,
    });
    return true;
  }

  /**
   * Pins a comment, or a reply to one.
   *
   * Refuses an id the board already holds: ids are the client's, so an
   * "already here" answer must never turn into an overwrite of somebody else's
   * note. The cap bounds growth, and takes replies into account the same way it
   * takes roots, because they cost the same to store and to send.
   */
  addComment(comment: BoardComment): "ok" | "duplicate" | "full" {
    if (this.comments.has(comment.id)) return "duplicate";
    if (this.comments.size >= MAX_COMMENTS_PER_BOARD) return "full";
    this.comments.set(comment.id, comment);
    return "ok";
  }

  getComment(id: string): BoardComment | undefined {
    return this.comments.get(id);
  }

  /** Resolves or reopens a thread. Returns the root, for the broadcast. */
  resolveComment(id: string, resolved: boolean): BoardComment | null {
    const comment = this.comments.get(id);
    if (!comment) return null;
    comment.resolved = resolved;
    return comment;
  }

  /**
   * Removes a comment and, when it is a root, its replies with it.
   *
   * Returns every id that left, so the broadcast is one message rather than one
   * per row. A reply has no replies of its own; deleting one leaves the thread.
   */
  deleteComment(id: string): string[] {
    const removed = [id];
    for (const comment of this.comments.values()) {
      if (comment.parentId === id) removed.push(comment.id);
    }
    for (const each of removed) this.comments.delete(each);
    return removed;
  }

  /** Oldest first, so a thread and the chat both read in writing order. */
  get commentList(): BoardComment[] {
    return [...this.comments.values()].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
  }

  get chatList(): ChatMessage[] {
    return [...this.chat];
  }

  get hasOlderChat(): boolean {
    return this.chatHasOlder;
  }

  /**
   * Appends a chat line and keeps the log at its bound.
   *
   * A repeated id is ignored rather than appended twice: a reconnect that
   * resends what it already sent must not duplicate it for everyone else.
   */
  addChat(message: ChatMessage): boolean {
    if (this.chat.some((existing) => existing.id === message.id)) return false;
    this.chat.push(message);
    if (this.chat.length > MAX_CHAT_HISTORY) {
      this.chat.splice(0, this.chat.length - MAX_CHAT_HISTORY);
      this.chatHasOlder = true;
    }
    return true;
  }

  /**
   * Coalesces bursts of edits into a single snapshot write.
   */
  scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;

    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, env.sceneFlushMs);
  }

  async flush(): Promise<void> {
    if (!this.dirty) {
      await this.flushInFlight;
      return;
    }
    if (this.flushInFlight) {
      await this.flushInFlight;
      return this.flush();
    }

    this.dirty = false;
    const snapshot = this.elementList;

    this.flushInFlight = saveScene(this.boardId, snapshot)
      .catch((error) => {
        console.error(`[room ${this.boardId}] failed to persist scene`, error);
        this.dirty = true;
      })
      .finally(() => {
        this.flushInFlight = null;
      });

    await this.flushInFlight;
  }

  dispose(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    for (const member of this.members.values()) {
      member.close(1001, "Board closed");
    }
    this.members.clear();
  }
}

/**
 * Lazy room loader + idle eviction. Rooms live in memory while people are
 * connected; Postgres is the durable copy.
 */
export class RoomRegistry {
  private readonly rooms = new Map<string, Room>();
  private readonly loading = new Map<string, Promise<Room | null>>();
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>();

  async join(boardId: string): Promise<Room | null> {
    const existing = this.rooms.get(boardId);
    if (existing) {
      this.clearIdleTimer(boardId);
      return existing;
    }

    const pending = this.loading.get(boardId);
    if (pending) return pending;

    const promise = this.load(boardId).finally(() => {
      this.loading.delete(boardId);
    });

    this.loading.set(boardId, promise);
    return promise;
  }

  private async load(boardId: string): Promise<Room | null> {
    const board = await getBoard(boardId);
    if (!board) return null;

    const scene = await loadScene(boardId);
    if (!scene) return null;

    const annotations = await loadAnnotations(boardId);

    const room = new Room(boardId, board.title, { ...scene, ...annotations });
    this.rooms.set(boardId, room);
    return room;
  }

  markEmpty(boardId: string): void {
    this.clearIdleTimer(boardId);
    this.idleTimers.set(
      boardId,
      setTimeout(() => {
        this.idleTimers.delete(boardId);
        void this.evict(boardId);
      }, env.roomIdleMs),
    );
  }

  private async evict(boardId: string): Promise<void> {
    const room = this.rooms.get(boardId);
    if (!room || !room.isEmpty) return;

    // Flush while the room is still registered so a concurrent join can't load
    // a stale snapshot in between.
    await room.flush();
    if (!room.isEmpty) return;

    // Nobody is watching and the scene is settled, so this is the one moment it
    // is safe to make the file rows match the canvas.
    await reconcileBoardFiles(boardId, room.elementList).catch((error) => {
      console.error(`[room ${boardId}] failed to reconcile files`, error);
    });

    this.rooms.delete(boardId);
  }

  /**
   * Hands a loaded room its new title. A room that is not loaded needs nothing:
   * it reads the row — already updated — the next time someone joins.
   */
  setTitle(boardId: string, title: string): void {
    this.rooms.get(boardId)?.setTitle(title);
  }

  drop(boardId: string): void {
    this.clearIdleTimer(boardId);
    const room = this.rooms.get(boardId);
    if (!room) return;

    this.rooms.delete(boardId);
    room.dispose();
  }

  /**
   * Disconnects everyone in the live room who is no longer allowed to be there.
   *
   * A room caches its own membership, so a board that just turned private has to
   * be trimmed here too — otherwise a guest who joined while it was public would
   * keep writing until they happened to reconnect. Unknown boards are a no-op:
   * nobody is connected to a room that was never loaded.
   */
  evictExcept(boardId: string, allowed: ReadonlySet<string>): void {
    const room = this.rooms.get(boardId);
    if (!room) return;

    room.evict(
      (member) => !allowed.has(member.userId),
      4403,
      "This board is now private",
    );

    if (room.isEmpty) this.markEmpty(boardId);
  }

  /**
   * Disconnects one person's connections, leaving their access alone.
   *
   * A kick is deliberately not a ban: the row stays, so they can come back. The
   * code is distinct from 4403 so the client can tell "you were removed for a
   * moment" from "you no longer have access".
   */
  evictUser(
    boardId: string,
    userId: string,
    code = 4409,
    reason = "Removed from this session",
  ): number {
    const room = this.rooms.get(boardId);
    if (!room) return 0;

    const count = room.evict(
      (member) => member.userId === userId,
      code,
      reason,
    );

    if (room.isEmpty) this.markEmpty(boardId);
    return count;
  }

  async flushAll(): Promise<void> {
    await Promise.all([...this.rooms.values()].map((room) => room.flush()));
  }

  private clearIdleTimer(boardId: string): void {
    const timer = this.idleTimers.get(boardId);
    if (timer) {
      clearTimeout(timer);
      this.idleTimers.delete(boardId);
    }
  }
}

export const roomRegistry = new RoomRegistry();
