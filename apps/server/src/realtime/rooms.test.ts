import { describe, expect, test } from "bun:test";
import type { AgentTurn, SceneElement } from "@qqdraw/shared";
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
});
