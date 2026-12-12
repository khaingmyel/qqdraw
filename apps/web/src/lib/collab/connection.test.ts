import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { SceneElement, SceneFile } from "@qqdraw/shared";
import type { CollabHandlers, CollabStatus } from "./connection";
import { CollabConnection } from "./connection";

/**
 * The client is tested against a fake socket and a fake clock.
 *
 * `CollabConnection` reaches for `WebSocket`, `window.setTimeout/setInterval`
 * and `Date.now`, so the test replaces all three and drives them by hand: a
 * frame is `socket.message(...)`, a close is `socket.serverClose(code)`, and
 * time only moves when `advance(ms)` says so.
 */
class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(String(data));
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
  }

  // --- test controls -------------------------------------------------------

  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  message(frame: unknown): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }

  raw(data: unknown): void {
    this.onmessage?.({ data });
  }

  serverClose(code: number): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code });
  }

  frames(): Record<string, unknown>[] {
    return this.sent.map((raw) => JSON.parse(raw) as Record<string, unknown>);
  }
}

// --- fake timers, sharing one clock with Date.now -------------------------

let clock = 0;
let sequence = 1;
type FakeTimer = {
  id: number;
  fn: () => void;
  due: number;
  interval: number | null;
};
let timers: FakeTimer[] = [];

const restores: Array<() => void> = [];

function patch(target: object, key: string, value: unknown): void {
  const descriptor = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, {
    value,
    configurable: true,
    writable: true,
  });
  restores.push(() => {
    if (descriptor) Object.defineProperty(target, key, descriptor);
    else Reflect.deleteProperty(target, key);
  });
}

function fakeSetTimeout(fn: () => void, ms = 0): number {
  const id = sequence++;
  timers.push({ id, fn, due: clock + ms, interval: null });
  return id;
}

function fakeSetInterval(fn: () => void, ms: number): number {
  const id = sequence++;
  timers.push({ id, fn, due: clock + ms, interval: ms });
  return id;
}

function fakeClear(id: number): void {
  timers = timers.filter((timer) => timer.id !== id);
}

/** Move the clock forward, running every timer that falls due, in order. */
function advance(ms: number): void {
  const target = clock + ms;
  for (;;) {
    let next: FakeTimer | null = null;
    for (const timer of timers) {
      if (timer.due <= target && (next === null || timer.due < next.due)) {
        next = timer;
      }
    }
    if (next === null) break;

    clock = next.due;
    if (next.interval !== null) next.due = clock + next.interval;
    else timers = timers.filter((timer) => timer !== next);
    next.fn();
  }
  clock = target;
}

/** Records the arguments of each call, typed, with no matcher gymnastics. */
class Spy<A extends unknown[]> {
  readonly calls: A[] = [];
  readonly fn = (...args: A): void => {
    this.calls.push(args);
  };
}

function setup() {
  const h = {
    onStatus: new Spy<[CollabStatus]>(),
    onWelcome: new Spy<[unknown]>(),
    onElements: new Spy<[unknown[], string, boolean | undefined]>(),
    onFiles: new Spy<[unknown[], string]>(),
    onPresence: new Spy<[unknown]>(),
    onPeerJoined: new Spy<[unknown, string]>(),
    onPeerLeft: new Spy<[string, string]>(),
    onBoardTitle: new Spy<[string]>(),
    onFollow: new Spy<[unknown]>(),
    onViewport: new Spy<[unknown]>(),
    onAgent: new Spy<[unknown]>(),
    onError: new Spy<[{ code: string; message: string }]>(),
    onComment: new Spy<[unknown]>(),
    onCommentsDeleted: new Spy<[string[]]>(),
    onChat: new Spy<[unknown]>(),
    onChatHistory: new Spy<[unknown[], boolean]>(),
    onClosed: new Spy<[number]>(),
    onJoinPending: new Spy<[unknown]>(),
    onJoinRequest: new Spy<[unknown]>(),
    onJoinRequestGone: new Spy<[string]>(),
  };

  const handlers = {
    onStatus: h.onStatus.fn,
    onWelcome: h.onWelcome.fn,
    onElements: h.onElements.fn,
    onFiles: h.onFiles.fn,
    onPresence: h.onPresence.fn,
    onPeerJoined: h.onPeerJoined.fn,
    onPeerLeft: h.onPeerLeft.fn,
    onBoardTitle: h.onBoardTitle.fn,
    onFollow: h.onFollow.fn,
    onViewport: h.onViewport.fn,
    onAgent: h.onAgent.fn,
    onError: h.onError.fn,
    onComment: h.onComment.fn,
    onCommentsDeleted: h.onCommentsDeleted.fn,
    onChat: h.onChat.fn,
    onChatHistory: h.onChatHistory.fn,
    onClosed: h.onClosed.fn,
    onJoinPending: h.onJoinPending.fn,
    onJoinRequest: h.onJoinRequest.fn,
    onJoinRequestGone: h.onJoinRequestGone.fn,
  } as unknown as CollabHandlers;

  const connection = new CollabConnection({
    url: "ws://test/ws",
    boardId: "b1",
    identity: { userId: "u1", name: "Ann" },
    handlers,
  });

  return { connection, h };
}

const ws = () => FakeWebSocket.instances.at(-1)!;

/** A connected, welcomed socket, which is the state most tests start from. */
function openAndWelcome() {
  const ctx = setup();
  ctx.connection.connect();
  ws().open();
  ws().message({
    t: "welcome",
    self: { socketId: "s1", userId: "u1", guest: false },
    presence: {},
    peers: [],
  });
  return ctx;
}

const element = (id: string) =>
  ({ id, type: "rectangle", version: 1, versionNonce: 1 } as unknown as SceneElement);

const file = (id: string) =>
  ({
    id,
    mimeType: "image/png",
    dataURL: "data:,",
    created: 0,
    version: 1,
  } as unknown as SceneFile);

beforeEach(() => {
  clock = 1_000_000;
  sequence = 1;
  timers = [];
  FakeWebSocket.instances = [];

  patch(Date, "now", () => clock);
  patch(Math, "random", () => 0); // deterministic reconnect jitter
  patch(globalThis, "WebSocket", FakeWebSocket);
  patch(window, "setTimeout", fakeSetTimeout);
  patch(window, "setInterval", fakeSetInterval);
  patch(window, "clearTimeout", fakeClear);
  patch(window, "clearInterval", fakeClear);
});

afterEach(() => {
  while (restores.length > 0) restores.pop()!();
});

describe("connecting", () => {
  test("opens a socket and says hello with the board and identity", () => {
    const { connection, h } = setup();

    connection.connect();

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(ws().url).toBe("ws://test/ws");
    expect(h.onStatus.calls).toContainEqual(["connecting"]);

    // Nothing is sent until the socket is open.
    expect(ws().sent).toHaveLength(0);

    ws().open();
    expect(ws().frames()[0]).toEqual({
      t: "hello",
      boardId: "b1",
      user: { userId: "u1", name: "Ann" },
    });
  });

  test("a welcome opens the connection and is forwarded", () => {
    const { connection, h } = setup();
    connection.connect();
    ws().open();

    ws().message({
      t: "welcome",
      self: { socketId: "s1", userId: "u1", guest: false },
      presence: {},
      peers: [],
    });

    expect(connection.status).toBe("open");
    expect(h.onStatus.calls).toContainEqual(["open"]);
    expect(h.onWelcome.calls).toHaveLength(1);
  });
});

describe("inbound frames", () => {
  test("scene and roster frames reach their handlers", () => {
    const { h } = openAndWelcome();

    ws().message({
      t: "elements",
      elements: [{ id: "a" }],
      from: "u1",
      agent: true,
    });
    ws().message({ t: "files", files: [{ id: "f" }], from: "u1" });
    ws().message({
      t: "presence",
      socketId: "s1",
      userId: "u1",
      pointer: null,
      button: "up",
      selectedElementIds: [],
    });
    ws().message({ t: "peer-joined", peer: { userId: "u2" }, socketId: "s2" });
    ws().message({ t: "peer-left", userId: "u2", socketId: "s2" });
    ws().message({ t: "board-title", title: "Renamed" });

    expect(h.onElements.calls.at(-1)).toEqual([[{ id: "a" }], "u1", true]);
    expect(h.onFiles.calls.at(-1)).toEqual([[{ id: "f" }], "u1"]);
    expect(h.onPresence.calls.at(-1)?.[0]).toMatchObject({
      t: "presence",
      socketId: "s1",
    });
    expect(h.onPeerJoined.calls.at(-1)).toEqual([{ userId: "u2" }, "s2"]);
    expect(h.onPeerLeft.calls.at(-1)).toEqual(["u2", "s2"]);
    expect(h.onBoardTitle.calls.at(-1)).toEqual(["Renamed"]);
  });

  test("chat, comments, follow and control frames reach their handlers", () => {
    const { h } = openAndWelcome();

    ws().message({ t: "follow", target: "s2", action: "follow" });
    ws().message({ t: "viewport", bounds: { x: 0 } });
    ws().message({ t: "agent", phase: "running" });
    ws().message({ t: "comment", comment: { id: "c1" } });
    ws().message({ t: "comments-deleted", ids: ["c1"] });
    ws().message({ t: "chat", message: { id: "m1" } });
    ws().message({ t: "chat-history", messages: [], hasMore: true });
    ws().message({ t: "join-pending", name: "Guest" });
    ws().message({ t: "join-request", request: { socketId: "s3" } });
    ws().message({ t: "join-request-gone", socketId: "s3" });

    expect(h.onFollow.calls.at(-1)?.[0]).toMatchObject({
      t: "follow",
      target: "s2",
    });
    expect(h.onViewport.calls.at(-1)?.[0]).toMatchObject({ t: "viewport" });
    expect(h.onAgent.calls.at(-1)?.[0]).toMatchObject({ t: "agent" });
    expect(h.onComment.calls.at(-1)).toEqual([{ id: "c1" }]);
    expect(h.onCommentsDeleted.calls.at(-1)).toEqual([["c1"]]);
    expect(h.onChat.calls.at(-1)).toEqual([{ id: "m1" }]);
    expect(h.onChatHistory.calls.at(-1)).toEqual([[], true]);
    expect(h.onJoinPending.calls.at(-1)?.[0]).toMatchObject({
      t: "join-pending",
    });
    expect(h.onJoinRequest.calls.at(-1)).toEqual([{ socketId: "s3" }]);
    expect(h.onJoinRequestGone.calls.at(-1)).toEqual(["s3"]);
  });

  test("an error frame is surfaced; not-found also stops the connection", () => {
    const { connection, h } = openAndWelcome();

    ws().message({ t: "error", code: "busy", message: "Still drawing" });
    expect(h.onError.calls.at(-1)).toEqual([
      { code: "busy", message: "Still drawing" },
    ]);
    expect(connection.status).toBe("open");

    ws().message({ t: "error", code: "not-found", message: "Gone" });
    expect(connection.status).toBe("closed");
  });

  test("a pong, malformed JSON and a non-string frame are all ignored", () => {
    const { h } = openAndWelcome();
    const welcomeBefore = h.onWelcome.calls.length;
    const elementsBefore = h.onElements.calls.length;

    ws().message({ t: "pong" });
    ws().raw("{ not json");
    ws().raw(42);

    expect(h.onWelcome.calls.length).toBe(welcomeBefore);
    expect(h.onElements.calls.length).toBe(elementsBefore);
  });
});

describe("outbound messages", () => {
  test("nothing is sent before the socket is open", () => {
    const { connection } = setup();
    connection.connect();

    connection.sendChat("m1", "hi");

    expect(ws().sent).toHaveLength(0);
  });

  test("empty element and file batches are not sent", () => {
    const { connection } = openAndWelcome();
    ws().sent.length = 0;

    connection.sendElements([]);
    connection.sendFiles([]);

    expect(ws().sent).toHaveLength(0);
  });

  test("each send method writes its frame", () => {
    const { connection } = openAndWelcome();
    ws().sent.length = 0;

    connection.sendElements([element("a")]);
    connection.sendFiles([file("f")]);
    connection.sendPresence({
      pointer: null,
      button: "up",
      selectedElementIds: [],
    });
    connection.sendFollow("s2", "follow" as never);
    connection.sendViewport({} as never);
    connection.sendAsk("draw a box");
    connection.sendCancel();
    connection.sendRevert("r1");
    connection.sendComment({
      id: "c1",
      parentId: null,
      x: 1,
      y: 2,
      body: "hi",
    });
    connection.sendResolveComment("c1", true);
    connection.deleteComment("c1");
    connection.sendChat("m1", "hello");
    connection.requestChatHistory(null);
    connection.approveGuest("s3");
    connection.denyGuest("s3");

    const frames = ws().frames();
    expect(frames.map((frame) => frame.t)).toEqual([
      "elements",
      "files",
      "presence",
      "follow",
      "viewport",
      "ask",
      "cancel",
      "revert",
      "comment",
      "comment-resolve",
      "comment-delete",
      "chat",
      "chat-history",
      "approve",
      "deny",
    ]);
    expect(frames.at(-2)).toEqual({ t: "approve", socketId: "s3" });
    expect(frames[12]).toEqual({ t: "chat-history", before: null });
  });

  test("presence is coalesced to one frame per interval", () => {
    const { connection } = openAndWelcome();
    ws().sent.length = 0;

    const presenceFrames = () =>
      ws().frames().filter((frame) => frame.t === "presence");

    connection.sendPresence({
      pointer: null,
      button: "up",
      selectedElementIds: [],
    });
    expect(presenceFrames()).toHaveLength(1);

    // A second move inside the window is held back and sent on the timer.
    connection.sendPresence({
      pointer: { x: 5, y: 6 },
      button: "down",
      selectedElementIds: ["a"],
    });
    expect(presenceFrames()).toHaveLength(1);

    advance(40);
    expect(presenceFrames()).toHaveLength(2);
    expect(presenceFrames()[1]?.pointer).toEqual({ x: 5, y: 6 });
  });
});

describe("reconnecting", () => {
  test("a normal close schedules a reconnect after the backoff", () => {
    const { connection, h } = openAndWelcome();

    ws().serverClose(1006);

    expect(h.onClosed.calls.at(-1)).toEqual([1006]);
    expect(h.onStatus.calls).toContainEqual(["reconnecting"]);
    expect(FakeWebSocket.instances).toHaveLength(1);

    // First attempt: backoff 500 * 2^0 = 500 ms, jitter 0.
    advance(500);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(connection.status).toBe("reconnecting");
  });

  test("the backoff doubles on each failed attempt", () => {
    const { connection } = setup();
    connection.connect();
    ws().open();

    ws().serverClose(1006); // attempt 0 -> 500 ms
    advance(500);
    expect(FakeWebSocket.instances).toHaveLength(2);

    ws().open();
    ws().serverClose(1006); // attempt 1 -> 1000 ms
    advance(999);
    expect(FakeWebSocket.instances).toHaveLength(2);
    advance(1);
    expect(FakeWebSocket.instances).toHaveLength(3);
  });

  test("a fatal close code stops the connection for good", () => {
    const { connection, h } = openAndWelcome();

    ws().serverClose(4403); // access revoked

    expect(h.onClosed.calls.at(-1)).toEqual([4403]);
    expect(connection.status).toBe("closed");

    advance(30_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  test("disconnect closes the socket and never reconnects", () => {
    const { connection } = openAndWelcome();
    const socket = ws();

    connection.disconnect();

    expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
    expect(connection.status).toBe("closed");

    advance(30_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  test("an open socket pings on the interval", () => {
    const { connection } = openAndWelcome();
    ws().sent.length = 0;

    advance(25_000);

    expect(ws().frames().some((frame) => frame.t === "ping")).toBe(true);
    expect(connection.status).toBe("open");
  });
});
