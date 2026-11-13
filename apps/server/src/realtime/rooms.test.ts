import { describe, expect, test } from "bun:test";
import type { AgentTurn, BoardComment, ChatMessage, SceneElement } from "@qqdraw/shared";
import { MAX_CHAT_HISTORY } from "@qqdraw/shared";
import { Room, type Member } from "./rooms";

function member(socketId: string, overrides: Partial<Member> = {}): Member {
  return {
    socketId,
    userId: `user-${socketId}`,
    name: socketId,
    joinedAt: 1,
    kind: "human",
    presence: { pointer: null, button: "up", selectedElementIds: [] },
    send: () => {},
    close: () => {},
    ...overrides,
  };
}

const turn: AgentTurn = {
  requestId: "req-1",
  by: "user-alice",
  state: "drawing",
  nodes: [
    { id: "seat-lead", parentId: null, role: "lead", state: "drawing", progress: { done: 1, total: 3 } },
    { id: "seat-checkout", parentId: "seat-lead", role: "checkout", state: "drawing", progress: { done: 4, total: 12 } },
  ],
};

function room(): Room {
  return new Room("board-1", "Board", { elements: [], files: [] });
}

describe("Room renderable elements", () => {
  function element(id: string, type: string): SceneElement {
    return { id, type, version: 1, versionNonce: 1 };
  }

  test("drops a stored element the canvas cannot render", () => {
    // A triangle is an arrowhead, not a shape: it reached the renderer once and
    // took the board down, so it must not survive the load.
    const subject = new Room("board-1", "Board", {
      elements: [element("a", "ellipse"), element("b", "triangle")],
      files: [],
    });

    expect(subject.elementList.map((drawn) => drawn.id)).toEqual(["a"]);
  });

  test("drops one in an incoming batch, so one bad element costs one element", () => {
    const subject = room();

    const result = subject.applyElements([
      element("a", "ellipse"),
      element("b", "triangle"),
    ]);

    expect(result.accepted.map((drawn) => drawn.id)).toEqual(["a"]);
    expect(subject.elementList.map((drawn) => drawn.id)).toEqual(["a"]);
  });

  test("repairs a stored connector, and the repair beats the copy that was there", () => {
    // The row a board saved before the fix: a connector whose points were written
    // as objects. It crashed every client on load until the door learned to read
    // both forms.
    const broken: SceneElement = {
      id: "arrow",
      type: "arrow",
      version: 4,
      versionNonce: 9,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
    };

    const subject = new Room("board-1", "Board", {
      elements: [broken],
      files: [],
    });

    const [healed] = subject.elementList;
    expect(healed!.points).toEqual([[0, 0], [100, 0]]);

    // A tab that still holds the broken copy sends it back on reconnect. It must
    // lose to the repair, or the board would break again.
    const result = subject.applyElements([broken]);
    expect(result.accepted).toHaveLength(0);
    expect(subject.elementList[0]!.points).toEqual([[0, 0], [100, 0]]);
  });

  test("refuses a tombstone for an element it never had", () => {
    // Otherwise a client that still holds a cleaned-up tombstone can write it
    // straight back, and the board's tombstones can never be pruned.
    const subject = room();

    const result = subject.applyElements([
      { ...element("ghost", "ellipse"), isDeleted: true },
    ]);

    expect(result.accepted).toHaveLength(0);
    expect(subject.elementList).toHaveLength(0);
  });

  test("accepts a tombstone for an element it does hold", () => {
    const subject = room();
    subject.applyElements([element("a", "ellipse")]);

    const result = subject.applyElements([
      { ...element("a", "ellipse"), isDeleted: true, version: 2 },
    ]);

    expect(result.accepted.map((drawn) => drawn.id)).toEqual(["a"]);
    expect(subject.elementList[0]!.isDeleted).toBe(true);
  });
});

describe("Room agent turn", () => {
  test("keeps the turn for whoever joins next", () => {
    // The whole point of holding it here: a late join must see "drawing 4/12"
    // rather than an empty board and then elements from nowhere.
    const subject = room();
    subject.setAgentTurn(turn);

    expect(subject.agentTurn).toEqual(turn);
  });

  test("broadcasts the whole snapshot, not a delta", () => {
    const subject = room();
    const sent: string[] = [];
    subject.addMember(member("s1", { send: (payload) => sent.push(payload) }));

    subject.setAgentTurn(turn);

    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!)).toMatchObject({
      t: "agent",
      requestId: "req-1",
      state: "drawing",
      nodes: [{ role: "lead" }, { role: "checkout" }],
    });
  });

  test("clearing the turn stops being reported", () => {
    const subject = room();
    subject.setAgentTurn(turn);
    subject.setAgentTurn(null);

    expect(subject.agentTurn).toBeNull();
  });

  test("carries kind, so a roster can tell an agent from a person", () => {
    const subject = room();
    subject.addMember(member("s1"));
    subject.addMember(member("s2", { userId: "agent:board-1:lead", kind: "agent" }));

    const byId = new Map(subject.peers().map((peer) => [peer.userId, peer.kind]));
    expect(byId.get("user-s1")).toBe("human");
    expect(byId.get("agent:board-1:lead")).toBe("agent");
  });

  test("knows whether someone is still working", () => {
    const subject = room();
    expect(subject.turnInFlight).toBe(false);

    subject.setAgentTurn(turn);
    expect(subject.turnInFlight).toBe(true);

    // A finished turn is kept so a late arrival can see what just happened, so
    // "there is a turn" and "someone is busy" are different questions.
    for (const state of ["done", "failed", "cancelled"] as const) {
      subject.setAgentTurn({ ...turn, state });
      expect(subject.turnInFlight).toBe(false);
    }
  });

  test("stops counting a turn that has outlived its deadline", () => {
    // The board has one agent slot, and a turn nobody can settle must not hold it
    // for the rest of the process's life.
    let clock = 1_000;
    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      { turnDeadlineMs: 60_000, now: () => clock },
    );

    subject.setAgentTurn(turn);
    expect(subject.turnInFlight).toBe(true);

    clock += 59_000;
    expect(subject.turnInFlight).toBe(true);

    clock += 2_000;
    expect(subject.turnInFlight).toBe(false);
  });

  test("ages the turn from its first publish, not from its latest", () => {
    // Progress arrives every second or so. Restarting the clock on each snapshot
    // would make a wedged turn immortal, which is the bug the deadline exists for.
    let clock = 1_000;
    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      { turnDeadlineMs: 10_000, now: () => clock },
    );

    subject.setAgentTurn(turn);
    for (let step = 0; step < 12; step++) {
      clock += 1_000;
      subject.setAgentTurn({
        ...turn,
        nodes: turn.nodes.map((node) => ({
          ...node,
          progress: { done: step, total: 12 },
        })),
      });
    }

    // Twelve snapshots over twelve seconds, and the deadline still elapsed.
    expect(subject.turnInFlight).toBe(false);
  });

  test("a finished turn gives the clock back", () => {
    let clock = 1_000;
    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      { turnDeadlineMs: 10_000, now: () => clock },
    );

    subject.setAgentTurn(turn);
    clock += 20_000;
    subject.setAgentTurn({ ...turn, state: "done" });

    // A stale turn is over; the next one is measured from its own start rather
    // than inheriting an already-spent deadline.
    clock += 1_000;
    subject.setAgentTurn({ ...turn, requestId: "req-2" });
    expect(subject.turnInFlight).toBe(true);
  });
});

describe("Room file ceiling", () => {
  const image = (
    id: string,
    fileId: string,
    deleted = false,
    version = 1,
  ): SceneElement => ({
    id,
    type: "image",
    version,
    versionNonce: 1,
    fileId,
    ...(deleted ? { isDeleted: true } : {}),
  });

  /** A file whose bytes are `size` long; only the length matters here. */
  const file = (id: string, size: number) => ({
    id,
    mimeType: "image/png",
    dataURL: `data:image/png;base64,${Buffer.alloc(size).toString("base64")}`,
    created: 1,
  });

  test("accepts what fits and refuses what does not", () => {
    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      { maxFileBytes: 10 },
    );

    const intake = subject.registerFiles([file("a", 6), file("b", 6)]);

    expect(intake.accepted.map((entry) => entry.id)).toEqual(["a"]);
    expect(intake.refused.map((entry) => entry.id)).toEqual(["b"]);
    expect(subject.fileList.map((entry) => entry.id)).toEqual(["a"]);
  });

  test("a file already held costs nothing, so a retry is not refused", () => {
    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      { maxFileBytes: 10 },
    );

    subject.registerFiles([file("a", 10)]);
    const again = subject.registerFiles([file("a", 10)]);

    expect(again.accepted).toHaveLength(0);
    expect(again.refused).toHaveLength(0);
  });

  test("deleting the image frees the bytes it was holding", () => {
    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      { maxFileBytes: 10, fileGraceMs: 0 },
    );

    subject.registerFiles([file("a", 10)]);
    subject.applyElements([image("img", "a")]);
    expect(subject.registerFiles([file("b", 10)]).refused).toHaveLength(1);

    // A tombstone is a deletion that already won, so its file stops counting.
    // It carries a newer version, as a real deletion does.
    subject.applyElements([image("img", "a", true, 2)]);

    expect(subject.registerFiles([file("b", 10)]).accepted).toHaveLength(1);
  });

  test("a fresh file is not called orphaned before its element arrives", () => {
    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      { maxFileBytes: 10 },
    );

    // No element yet, and it is still inside the grace window: it stays.
    subject.registerFiles([file("a", 10)]);

    expect(subject.fileList).toHaveLength(1);
    expect(subject.registerFiles([file("b", 1)]).refused).toHaveLength(1);
  });

  test("files loaded from the database count towards the ceiling", () => {
    const subject = new Room(
      "board-1",
      "Board",
      {
        elements: [image("img", "a")],
        files: [file("a", 8)],
        fileSizes: { a: 8 },
      },
      { maxFileBytes: 10 },
    );

    expect(subject.registerFiles([file("b", 3)]).refused).toHaveLength(1);
  });
});

describe("Room scene ceilings", () => {
  function shape(id: string, version = 1): SceneElement {
    return { id, type: "rectangle", version, versionNonce: 1, x: 0, y: 0 };
  }

  test("refuses a new element once the board is full", () => {
    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      { maxElements: 2 },
    );

    const first = subject.applyElements([shape("a"), shape("b"), shape("c")]);

    expect(first.accepted.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(first.dropped.map((entry) => entry.id)).toEqual(["c"]);
  });

  test("a full board still accepts edits and deletions", () => {
    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      { maxElements: 2 },
    );

    subject.applyElements([shape("a"), shape("b")]);

    // Moving an element the board already holds is not growth.
    const moved = subject.applyElements([{ ...shape("a", 2), x: 40 }]);
    expect(moved.accepted).toHaveLength(1);
    expect(moved.dropped).toHaveLength(0);

    // ...and neither is deleting one, which is how room is made again.
    const deleted = subject.applyElements([
      { ...shape("b", 2), isDeleted: true },
    ]);
    expect(deleted.accepted).toHaveLength(1);
  });

  test("refuses growth past the scene's byte budget", () => {
    const first = { ...shape("a"), text: "x".repeat(150) };
    const second = { ...shape("b"), text: "x".repeat(150) };
    // Same shape and same id length, so the two cost exactly the same.
    const size = JSON.stringify(first).length;

    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      { maxSceneBytes: size * 2 - 1 },
    );

    expect(subject.applyElements([first]).accepted).toHaveLength(1);

    const refused = subject.applyElements([second]);
    expect(refused.accepted).toHaveLength(0);
    expect(refused.dropped).toHaveLength(1);
  });

  test("replacing an element is charged for its new size, not both", () => {
    const before = { ...shape("a"), text: "x".repeat(150) };
    const after = { ...shape("a", 2), text: "x".repeat(150) };
    const other = { ...shape("b"), text: "x".repeat(150) };
    const size = JSON.stringify(before).length;

    const subject = new Room(
      "board-1",
      "Board",
      { elements: [], files: [] },
      // Room for two elements, not three: only a replacement's *new* size may
      // count, or the second element here would be refused.
      { maxSceneBytes: size * 2 + 1 },
    );

    subject.applyElements([before]);

    const both = subject.applyElements([after, other]);
    expect(both.accepted.map((entry) => entry.id)).toEqual(["a", "b"]);
  });
});

describe("Room comments and chat", () => {
  function comment(id: string, overrides: Partial<BoardComment> = {}): BoardComment {
    return {
      id,
      parentId: null,
      x: 0,
      y: 0,
      body: id,
      authorId: "user-1",
      authorName: "Ada",
      authorKind: "human",
      resolved: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      ...overrides,
    };
  }

  test("keeps seeded comments, oldest first", () => {
    const subject = new Room("board-1", "Board", {
      elements: [],
      files: [],
      comments: [
        comment("b", { createdAt: "2026-01-02T00:00:00.000Z" }),
        comment("a", { createdAt: "2026-01-01T00:00:00.000Z" }),
      ],
    });

    expect(subject.commentList.map((entry) => entry.id)).toEqual(["a", "b"]);
  });

  test("refuses a duplicate id instead of overwriting it", () => {
    const subject = room();
    expect(subject.addComment(comment("c1", { body: "first" }))).toBe("ok");

    // A client reusing an id must not be able to replace someone else's note.
    expect(subject.addComment(comment("c1", { body: "hijack" }))).toBe(
      "duplicate",
    );
    expect(subject.getComment("c1")?.body).toBe("first");
  });

  test("resolves a thread", () => {
    const subject = room();
    subject.addComment(comment("c1"));

    expect(subject.resolveComment("c1", true)?.resolved).toBe(true);
    expect(subject.resolveComment("missing", true)).toBeNull();
  });

  test("deleting a root takes its replies with it", () => {
    const subject = room();
    subject.addComment(comment("root"));
    subject.addComment(comment("reply", { parentId: "root" }));
    subject.addComment(comment("kept"));

    expect(subject.deleteComment("root").sort()).toEqual(["reply", "root"]);
    expect(subject.commentList.map((entry) => entry.id)).toEqual(["kept"]);
  });

  test("deleting a reply leaves the thread", () => {
    const subject = room();
    subject.addComment(comment("root"));
    subject.addComment(comment("reply", { parentId: "root" }));

    expect(subject.deleteComment("reply")).toEqual(["reply"]);
    expect(subject.commentList.map((entry) => entry.id)).toEqual(["root"]);
  });

  test("appends chat once, in order, and drops a repeat", () => {
    const subject = room();
    const line: ChatMessage = {
      id: "m1",
      body: "hi",
      authorId: "user-1",
      authorName: "Ada",
      authorKind: "human",
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    expect(subject.addChat(line)).toBe(true);
    expect(subject.addChat(line)).toBe(false);
    expect(subject.chatList).toHaveLength(1);
  });

  test("caps chat at the history bound", () => {
    const subject = room();
    for (let index = 0; index <= MAX_CHAT_HISTORY; index += 1) {
      subject.addChat({
        id: `m${index}`,
        body: String(index),
        authorId: "user-1",
        authorName: "Ada",
        authorKind: "human",
        createdAt: "2026-01-01T00:00:00.000Z",
      });
    }

    expect(subject.chatList).toHaveLength(MAX_CHAT_HISTORY);
    expect(subject.chatList[0]?.id).toBe("m1");
  });

  test("says whether older chat exists than the room holds", () => {
    const fresh = room();
    expect(fresh.hasOlderChat).toBe(false);

    // A window that was cut by the load query: the room cannot see the rest, but
    // it knows it is there, which is what lets the panel offer to fetch it.
    const seeded = new Room("board-1", "Board", {
      elements: [],
      files: [],
      chat: [],
      chatHasOlder: true,
    });
    expect(seeded.hasOlderChat).toBe(true);

    // ...and so does a room whose own window has just overflowed, since the line
    // it trimmed is already written down.
    const full = room();
    for (let index = 0; index <= MAX_CHAT_HISTORY; index += 1) {
      full.addChat({
        id: `m${index}`,
        body: String(index),
        authorId: "user-1",
        authorName: "Ada",
        authorKind: "human",
        createdAt: "2026-01-01T00:00:00.000Z",
      });
    }
    expect(full.hasOlderChat).toBe(true);
  });
});
