import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { SceneElement } from "@qqdraw/shared";
import { act, renderHook } from "@testing-library/react";
import type { Identity } from "../identity";
import type {
  CollabHandlers,
  CollabOptions,
  CollabStatus,
} from "./connection";
import type { CollabSceneHandlers } from "./use-collab";

/**
 * A stand-in for the socket client.
 *
 * The hook owns React state; `CollabConnection` owns the network. Swapping the
 * latter for this fake lets a test drive the exact messages the socket would
 * deliver (`emit("onWelcome", …)`) without a WebSocket, and makes the outbound
 * calls (connect/disconnect, send*) observable.
 */
class FakeCollabConnection {
  static instances: FakeCollabConnection[] = [];

  readonly options: CollabOptions;
  readonly handlers: CollabHandlers;
  /** Mirrors the real class: the hook reads this to gate `requestOlderChat`. */
  status: CollabStatus = "closed";
  private readonly calls = new Map<string, unknown[][]>();

  constructor(options: CollabOptions) {
    this.options = options;
    this.handlers = options.handlers;
    FakeCollabConnection.instances.push(this);
  }

  private record(name: string, args: unknown[]): void {
    const list = this.calls.get(name) ?? [];
    list.push(args);
    this.calls.set(name, list);
  }

  count(name: string): number {
    return this.calls.get(name)?.length ?? 0;
  }

  last(name: string): unknown[] | undefined {
    return this.calls.get(name)?.at(-1);
  }

  connect(): void {
    this.record("connect", []);
  }

  disconnect(): void {
    this.record("disconnect", []);
    this.status = "closed";
  }

  /** Set the status the way the real client would, and notify the hook. */
  emitStatus(status: CollabStatus): void {
    this.status = status;
    this.handlers.onStatus(status);
  }

  sendElements(elements: unknown): void {
    this.record("sendElements", [elements]);
  }
  sendFiles(files: unknown): void {
    this.record("sendFiles", [files]);
  }
  sendPresence(presence: unknown): void {
    this.record("sendPresence", [presence]);
  }
  sendFollow(...args: unknown[]): void {
    this.record("sendFollow", args);
  }
  sendViewport(bounds: unknown): void {
    this.record("sendViewport", [bounds]);
  }
  sendAsk(...args: unknown[]): void {
    this.record("sendAsk", args);
  }
  sendCancel(): void {
    this.record("sendCancel", []);
  }
  sendRevert(requestId: unknown): void {
    this.record("sendRevert", [requestId]);
  }
  approveGuest(socketId: unknown): void {
    this.record("approveGuest", [socketId]);
  }
  denyGuest(socketId: unknown): void {
    this.record("denyGuest", [socketId]);
  }
  sendComment(comment: unknown): void {
    this.record("sendComment", [comment]);
  }
  sendResolveComment(...args: unknown[]): void {
    this.record("sendResolveComment", args);
  }
  deleteComment(id: unknown): void {
    this.record("deleteComment", [id]);
  }
  sendChat(...args: unknown[]): void {
    this.record("sendChat", args);
  }
  requestChatHistory(cursor: unknown): void {
    this.record("requestChatHistory", [cursor]);
  }
}

mock.module("./connection", () => ({ CollabConnection: FakeCollabConnection }));

// Imported after the mock is registered, so the hook binds to the fake.
const { useCollab } = await import("./use-collab");

const ANNA: Identity = { userId: "u1", name: "Ann" };

const conn = () => FakeCollabConnection.instances.at(-1)!;

/** Deliver a server message to the hook through the connection's handlers. */
function emit(name: keyof CollabHandlers, ...args: unknown[]): void {
  act(() => {
    const handler = conn().handlers[name] as unknown as (
      ...params: unknown[]
    ) => void;
    handler(...args);
  });
}

function element(id: string): SceneElement {
  return {
    id,
    type: "rectangle",
    version: 1,
    versionNonce: 1,
  } as unknown as SceneElement;
}

type HookProps = {
  boardId: string;
  identity: Identity | null;
  handlers: CollabSceneHandlers;
};

function noopHandlers(): CollabSceneHandlers {
  return {
    onWelcome: () => {},
    onElements: () => {},
    onFiles: () => {},
    onPresence: () => {},
    onPeerLeft: () => {},
    onFollow: () => {},
    onViewport: () => {},
  };
}

function setup(
  identity: Identity | null,
  overrides: Partial<CollabSceneHandlers> = {},
) {
  const handlers = { ...noopHandlers(), ...overrides };
  return renderHook((props: HookProps) => useCollab(props), {
    initialProps: { boardId: "b1", identity, handlers },
  });
}

/** The `welcome` snapshot the server sends on join. */
function welcome(overrides: Record<string, unknown> = {}) {
  return {
    t: "welcome",
    self: { socketId: "s1", userId: "u1", guest: false },
    presence: {
      s1: { socketId: "s1", userId: "u1" },
      s2: { socketId: "s2", userId: "u2" },
    },
    peers: [{ userId: "u2", name: "Bea" }],
    comments: [],
    chat: [],
    requests: [],
    ...overrides,
  };
}

beforeEach(() => {
  FakeCollabConnection.instances = [];
});

describe("useCollab", () => {
  test("starts connecting, with an empty roster", () => {
    const { result } = setup(ANNA);

    expect(result.current.status).toBe("connecting");
    expect(result.current.peers).toEqual([]);
    expect(result.current.selfUserId).toBeNull();
  });

  test("with no identity yet, no socket is opened", () => {
    setup(null);
    expect(FakeCollabConnection.instances).toHaveLength(0);
  });

  test("mounting opens one connection for this board and identity", () => {
    setup(ANNA);

    expect(FakeCollabConnection.instances).toHaveLength(1);
    expect(conn().options.boardId).toBe("b1");
    expect(conn().options.identity).toEqual(ANNA);
    expect(conn().count("connect")).toBe(1);
  });

  test("unmounting disconnects", () => {
    const { unmount } = setup(ANNA);
    unmount();
    expect(conn().count("disconnect")).toBe(1);
  });

  test("a rename re-handshakes: the old socket closes and a new one opens", () => {
    const { rerender } = setup(ANNA);
    const first = conn();

    act(() =>
      rerender({
        boardId: "b1",
        identity: { userId: "u1", name: "Annabel" },
        handlers: noopHandlers(),
      }),
    );

    expect(first.count("disconnect")).toBe(1);
    expect(FakeCollabConnection.instances).toHaveLength(2);
    expect(conn().count("connect")).toBe(1);
  });

  test("a welcome fills the roster and records who we are", () => {
    const onWelcome = mock((message: unknown) => message);
    const { result } = setup(ANNA, { onWelcome });

    emit("onWelcome", welcome());

    expect(result.current.peers).toHaveLength(1);
    expect(result.current.selfUserId).toBe("u1");
    expect(result.current.selfGuest).toBe(false);
    expect(result.current.socketIdFor("u2")).toBe("s2");
    expect(result.current.socketIdFor("nobody")).toBeNull();
    expect(onWelcome).toHaveBeenCalledTimes(1);
  });

  test("status follows the connection", () => {
    const { result } = setup(ANNA);
    act(() => conn().emitStatus("open"));
    expect(result.current.status).toBe("open");
  });

  test("peer join adds to the roster; a last socket leaving removes the person", () => {
    const onPeerLeft = mock((socketId: string) => socketId);
    const { result } = setup(ANNA, { onPeerLeft });
    emit("onWelcome", welcome());

    emit("onPeerJoined", { userId: "u3", name: "Cy" }, "s3");
    expect(result.current.peers.map((p) => p.userId)).toContain("u3");
    expect(result.current.socketIdFor("u3")).toBe("s3");

    // u2 had one socket (s2); it leaves, so the person leaves the roster.
    emit("onPeerLeft", "u2", "s2");
    expect(result.current.peers.map((p) => p.userId)).not.toContain("u2");
    expect(onPeerLeft).toHaveBeenCalledWith("s2");
  });

  test("a second socket for the same person keeps them in the roster", () => {
    const { result } = setup(ANNA);
    emit(
      "onWelcome",
      welcome({
        presence: {
          s1: { socketId: "s1", userId: "u1" },
          s2: { socketId: "s2", userId: "u2" },
          s9: { socketId: "s9", userId: "u2" },
        },
        peers: [{ userId: "u2", name: "Bea" }],
      }),
    );

    emit("onPeerLeft", "u2", "s2");
    // The second socket (s9) is still here, so Bea stays.
    expect(result.current.peers.map((p) => p.userId)).toContain("u2");
  });

  test("send* methods forward to the connection once it exists", () => {
    const { result } = setup(ANNA);

    act(() => result.current.sendElements([element("a")]));
    act(() =>
      result.current.sendPresence({
        pointer: null,
        button: "up",
        selectedElementIds: [],
      }),
    );
    act(() => result.current.sendAsk("draw a box"));
    act(() => result.current.sendChat("m1", "hello"));

    expect(conn().count("sendElements")).toBe(1);
    expect(conn().count("sendPresence")).toBe(1);
    expect(conn().last("sendAsk")).toEqual(["draw a box"]);
    expect(conn().last("sendChat")).toEqual(["m1", "hello"]);
  });

  test("sending before the socket exists is a no-op, not a crash", () => {
    const { result } = setup(null);
    expect(() => result.current.sendElements([element("a")])).not.toThrow();
  });

  test("older chat is only requested on an open socket", () => {
    const { result } = setup(ANNA);

    // Closed: the request would never be answered, so it is not made.
    act(() => result.current.requestOlderChat(null));
    expect(conn().count("requestChatHistory")).toBe(0);
    expect(result.current.loadingChatHistory).toBe(false);

    act(() => conn().emitStatus("open"));
    act(() => result.current.requestOlderChat(null));
    expect(conn().count("requestChatHistory")).toBe(1);
    expect(result.current.loadingChatHistory).toBe(true);

    emit("onChatHistory", [], false);
    expect(result.current.loadingChatHistory).toBe(false);
    expect(result.current.chatHasOlder).toBe(false);
  });

  test("a closed socket clears the room state", () => {
    const { result } = setup(ANNA);
    emit("onWelcome", welcome());
    expect(result.current.peers).toHaveLength(1);

    emit("onClosed", 4409);

    expect(result.current.closedCode).toBe(4409);
    expect(result.current.peers).toEqual([]);
    expect(result.current.selfGuest).toBeNull();
  });

  test("a refusal becomes a notice the caller can dismiss", () => {
    const { result } = setup(ANNA);

    emit("onError", { code: "busy", message: "Still drawing" });
    expect(result.current.notice).toEqual({
      code: "busy",
      message: "Still drawing",
    });

    act(() => result.current.dismissNotice());
    expect(result.current.notice).toBeNull();
  });

  test("comments upsert by id and stay in creation order", () => {
    const { result } = setup(ANNA);
    const first = { id: "c1", createdAt: "2024-01-01T00:00:00Z", body: "one" };
    const second = { id: "c2", createdAt: "2024-01-02T00:00:00Z", body: "two" };

    emit("onComment", second);
    emit("onComment", first);
    emit("onComment", { ...first, body: "one!" });

    expect(result.current.comments.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(result.current.comments[0]?.body).toBe("one!");
  });

  test("chat ignores a duplicate id", () => {
    const { result } = setup(ANNA);
    const line = { id: "m1", createdAt: "2024-01-01T00:00:00Z", body: "hi" };

    emit("onChat", line);
    emit("onChat", line);

    expect(result.current.chat).toHaveLength(1);
  });
});
