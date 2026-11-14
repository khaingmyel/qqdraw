import { describe, expect, test } from "bun:test";
import {
  readAgentProvenance,
  type AgentTurn,
  type SceneElement,
  type ServerMessage,
} from "@qqdraw/shared";
import { stubPartition } from "./partition";
import {
  askOrigin,
  LocalOrchestrator,
  roomBoard,
  type AgentBoard,
  type Point,
} from "./run";
import { Room } from "../realtime/rooms";

/**
 * The wave, with every pause removed.
 *
 * Zero timings and a no-op sleep keep the test about ordering and content, which
 * is what the orchestrator actually decides; pacing is a property of the
 * timings, and asserting "it was slow" would only make the suite slow.
 */
const FAST = {
  staggerMs: 0,
  cursorStepMs: 0,
  cursorSpeed: 600,
  settleMs: 0,
  packWidth: 4_000,
};

type Recording = {
  board: AgentBoard;
  turns: AgentTurn[];
  batches: { from: string; elements: SceneElement[] }[];
  seats: string[];
  unseats: string[];
  moves: Map<string, number>;
};

function recordingBoard(): Recording {
  const turns: AgentTurn[] = [];
  const batches: { from: string; elements: SceneElement[] }[] = [];
  const seats: string[] = [];
  const unseats: string[] = [];
  const moves = new Map<string, number>();

  const board: AgentBoard = {
    seat({ id }) {
      seats.push(id);
    },
    move(id: string, _at: Point | null) {
      moves.set(id, (moves.get(id) ?? 0) + 1);
    },
    unseat(id) {
      unseats.push(id);
    },
    add(elements, from) {
      batches.push({ from, elements });
    },
    publish(turn) {
      turns.push({
        ...turn,
        nodes: turn.nodes.map((node) => ({
          ...node,
          progress: { ...node.progress },
        })),
      });
    },
  };

  return { board, turns, batches, seats, unseats, moves };
}

function orchestrator() {
  return new LocalOrchestrator({
    timings: FAST,
    now: () => 1_700_000_000_000,
    sleep: async () => {},
  });
}

const STUB = { partition: async () => stubPartition("Shopify architecture") };

function run(recorded: Recording, overrides: Record<string, unknown> = {}) {
  return orchestrator().run({
    board: recorded.board,
    planner: STUB,
    prompt: "the architecture of Shopify",
    by: "user-alice",
    requestId: "req-1",
    ...overrides,
  });
}

describe("LocalOrchestrator", () => {
  test("thinks, partitions, draws, then reports done", async () => {
    const recorded = recordingBoard();
    const result = await run(recorded);

    expect(result.state).toBe("done");
    expect(recorded.turns[0]!.state).toBe("thinking");
    expect(recorded.turns[1]!.state).toBe("partitioning");
    expect(recorded.turns.at(-1)!.state).toBe("done");
    expect(recorded.turns.some((turn) => turn.state === "drawing")).toBe(true);
  });

  test("draws a sequence region beside a flowchart in the same turn", async () => {
    const recorded = recordingBoard();
    const planner = {
      partition: async () => ({
        mode: "diagram",
        regions: [
          {
            role: "flow",
            title: "Checkout",
            mermaid: "flowchart TD\n  cart[Cart] --> pay[Payments]",
          },
          {
            role: "handshake",
            title: "Login handshake",
            mermaid:
              "sequenceDiagram\n  autonumber\n  actor User\n  participant API\n  User->>+API: POST /login\n  API-->>-User: 200 OK",
          },
        ],
      }),
    };

    const result = await orchestrator().run({
      board: recorded.board,
      planner,
      prompt: "how a login handshake works",
      by: "user-alice",
      requestId: "req-2",
    });

    expect(result.state).toBe("done");
    expect(result.regions).toBe(2);

    const drawn = recorded.batches.flatMap((batch) => batch.elements);
    // One region of each kind, each drawn by its own builder.
    expect(drawn.some((element) => element.id === "req-2-flow-n-cart")).toBe(true);
    expect(drawn.some((element) => element.id === "req-2-handshake-l-0")).toBe(
      true,
    );

    const frames = drawn.filter((element) => element.type === "frame");
    expect(frames).toHaveLength(2);
    // Packed beside each other rather than reserved in the same place.
    expect(frames[0]!.x).not.toBe(frames[1]!.x);
  });

  test("publishes a supervisor with one worker per region", async () => {
    const recorded = recordingBoard();
    await run(recorded);

    const last = recorded.turns.at(-1)!;
    const [lead, ...workers] = last.nodes;

    expect(lead!.parentId).toBeNull();
    expect(lead!.role).toBe("lead");
    expect(workers.length).toBe(stubPartition("x").regions.length);
    expect(workers.every((node) => node.parentId === lead!.id)).toBe(true);
    expect(workers.every((node) => node.state === "done")).toBe(true);
    expect(lead!.progress).toEqual({ done: workers.length, total: workers.length });
  });

  test("reserves every frame before any worker draws", async () => {
    const recorded = recordingBoard();
    await run(recorded);

    const [frames, ...contents] = recorded.batches;

    expect(frames!.elements.length).toBe(stubPartition("x").regions.length);
    expect(frames!.elements.every((element) => element.type === "frame")).toBe(
      true,
    );

    // One batch per worker, and no frame among them: the reservation is already
    // on the board.
    expect(contents.length).toBe(frames!.elements.length);
    for (const batch of contents) {
      expect(batch.elements.length).toBeGreaterThan(0);
      expect(batch.elements.some((element) => element.type === "frame")).toBe(
        false,
      );
    }
  });

  test("keeps each worker's elements inside its own frame", async () => {
    const recorded = recordingBoard();
    await run(recorded);

    const frameIds = recorded.batches[0]!.elements.map(
      (element) => element.id as string,
    );
    const used = new Set<string>();

    for (const batch of recorded.batches.slice(1)) {
      const owning = new Set(batch.elements.map((element) => element.frameId));
      expect(owning.size).toBe(1);

      const [frameId] = [...owning];
      expect(frameIds).toContain(frameId as string);
      expect(used.has(frameId as string)).toBe(false);
      used.add(frameId as string);
    }

    expect(used.size).toBe(frameIds.length);
  });

  test("stamps provenance on everything, so one region can be reverted alone", async () => {
    const recorded = recordingBoard();
    await run(recorded);

    for (const batch of recorded.batches) {
      for (const element of batch.elements) {
        expect(readAgentProvenance(element)).toMatchObject({
          requestId: "req-1",
          by: "user-alice",
        });
      }
    }
  });

  test("seats a cursor for the supervisor and every worker, then clears them", async () => {
    const recorded = recordingBoard();
    await run(recorded);

    expect(recorded.seats).toContain("agent:req-1:lead");
    for (const region of stubPartition("x").regions) {
      expect(recorded.seats).toContain(`agent:req-1:${region.role}`);
    }

    // Nothing is left roaming after the turn.
    expect([...recorded.unseats].sort()).toEqual([...recorded.seats].sort());
  });

  test("walks each worker's cursor over rather than teleporting it", async () => {
    const recorded = recordingBoard();
    await run(recorded);

    const steps = stubPartition("x").regions.map(
      (region) => recorded.moves.get(`agent:req-1:${region.role}`) ?? 0,
    );

    // Every worker points at where it is working at least once. A region that
    // already sits under the supervisor has nowhere to travel, so only the far
    // ones prove the cursor moves in more than one step.
    expect(steps.every((count) => count >= 1)).toBe(true);
    expect(Math.max(...steps)).toBeGreaterThan(1);
  });

  test("stops on abort, and leaves what was drawn alone", async () => {
    const recorded = recordingBoard();
    const controller = new AbortController();

    const planner = {
      partition: async () => {
        controller.abort();
        return stubPartition("Shopify");
      },
    };

    const result = await run(recorded, { planner, signal: controller.signal });

    expect(result.state).toBe("cancelled");
    expect(recorded.batches).toHaveLength(0);
    expect(recorded.seats).toHaveLength(0);
    expect(recorded.turns.at(-1)!.state).toBe("cancelled");
  });

  test("reports a planner that throws instead of hanging the turn", async () => {
    const recorded = recordingBoard();
    const planner = {
      partition: async () => {
        throw new Error("the model refused");
      },
    };

    const result = await run(recorded, { planner });

    expect(result.state).toBe("failed");
    expect(result.reason).toContain("model refused");
    expect(recorded.turns.at(-1)!.state).toBe("failed");
  });

  test("refuses a partition it cannot draw, and says why", async () => {
    const recorded = recordingBoard();
    const planner = { partition: async () => ({ regions: [] }) };

    const result = await run(recorded, { planner });

    expect(result.state).toBe("failed");
    expect(result.reason).toContain("regions");
    expect(recorded.batches).toHaveLength(0);
  });

  test("carries the request through to every published snapshot", async () => {
    const recorded = recordingBoard();
    await run(recorded);

    for (const turn of recorded.turns) {
      expect(turn.requestId).toBe("req-1");
      expect(turn.by).toBe("user-alice");
    }
  });

  test("a slower turn doubles the waits and keeps the cursor's cadence", async () => {
    const delays: number[] = [];
    const recorded = recordingBoard();

    await new LocalOrchestrator({
      timings: {
        staggerMs: 100,
        cursorStepMs: 40,
        cursorSpeed: 600,
        settleMs: 200,
        packWidth: 4_000,
      },
      delayScale: 2,
      sleep: async (ms) => {
        delays.push(ms);
      },
    }).run({
      board: recorded.board,
      planner: STUB,
      prompt: "x",
      by: "user-alice",
      requestId: "req-1",
    });

    // Stagger and settle double (0, 200, 400 and 400). The cadence stays at 40,
    // because slowing a cursor by spacing waypoints further apart is what makes
    // it step instead of glide.
    expect([...new Set(delays)].sort((a, b) => a - b)).toEqual([0, 40, 200, 400]);
  });

  test("a slower turn means smaller hops, not fewer", async () => {
    const stepsAt = async (delayScale: number): Promise<number> => {
      const recorded = recordingBoard();
      await new LocalOrchestrator({
        timings: {
          staggerMs: 0,
          cursorStepMs: 40,
          cursorSpeed: 600,
          settleMs: 0,
          packWidth: 4_000,
        },
        delayScale,
        sleep: async () => {},
      }).run({
        board: recorded.board,
        planner: STUB,
        prompt: "x",
        by: "user-alice",
        requestId: "req-1",
      });

      return recorded.moves.get("agent:req-1:frontend") ?? 0;
    };

    expect(await stepsAt(2)).toBeGreaterThan(await stepsAt(1));
  });
});

describe("roomBoard", () => {
  test("seats an agent as a peer with a cursor, then takes it back", () => {
    const room = new Room("board-1", "Board", { elements: [], files: [] });
    const board = roomBoard(room);

    board.seat({
      id: "agent:req-1:lead",
      userId: "agent:req-1:lead",
      name: "lead",
      at: { x: 10, y: 20 },
      tool: "frame",
    });

    // The roster and the cursor map both know about it, which is what lets a
    // late joiner see an agent already at work.
    expect(room.peers()).toContainEqual(
      expect.objectContaining({ userId: "agent:req-1:lead", kind: "agent" }),
    );
    expect(room.presenceSnapshot()["agent:req-1:lead"]?.pointer).toEqual({
      x: 10,
      y: 20,
      tool: "frame",
    });

    // The tool rides along without being repeated on every move.
    board.move("agent:req-1:lead", { x: 30, y: 40 });
    expect(room.presenceSnapshot()["agent:req-1:lead"]?.pointer).toEqual({
      x: 30,
      y: 40,
      tool: "frame",
    });

    board.unseat("agent:req-1:lead");
    expect(room.peers()).toHaveLength(0);
    expect(room.presenceSnapshot()).toEqual({});

    room.dispose();
  });

  /**
   * The seat is the supervisor's only signal.
   *
   * A worker's first waypoint arrives 40 ms after it sits down, which hides a
   * silent seat; the supervisor never travels, so a seat nobody is told about is a
   * cursor nobody sees for the whole turn.
   */
  test("tells a tab that is already here where a seated agent is", () => {
    const room = new Room("board-1", "Board", { elements: [], files: [] });
    const inbox: ServerMessage[] = [];

    room.addMember({
      socketId: "sock-alice",
      userId: "user-alice",
      name: "Alice",
      joinedAt: Date.now(),
      kind: "human",
      presence: {
        pointer: { x: 1, y: 2 },
        button: "up",
        selectedElementIds: [],
      },
      send: (payload) => inbox.push(JSON.parse(payload) as ServerMessage),
      close: () => {},
    });

    roomBoard(room).seat({
      id: "agent:req-1:lead",
      userId: "agent:req-1:lead",
      name: "lead",
      at: { x: 10, y: 20 },
      tool: "frame",
    });

    // Announced before it is placed: a pointer from a peer a client has not been
    // told about is a cursor with no name to put on it.
    expect(inbox.map((message) => message.t)).toEqual([
      "peer-joined",
      "presence",
    ]);
    expect(inbox[1]).toMatchObject({
      t: "presence",
      socketId: "agent:req-1:lead",
      pointer: { x: 10, y: 20, tool: "frame" },
    });

    room.dispose();
  });
});

describe("askOrigin", () => {
  test("draws just inside the asker's viewport", () => {
    expect(askOrigin({ viewport: { x: -400, y: 250 } })).toEqual({
      x: -360,
      y: 290,
    });
  });

  test("falls back to the pointer, which is also where they are looking", () => {
    expect(askOrigin({ pointer: { x: 1_119, y: 624 } })).toEqual({
      x: 1_159,
      y: 664,
    });
  });

  test("prefers the viewport to the pointer when both are known", () => {
    expect(
      askOrigin({ viewport: { x: 10, y: 20 }, pointer: { x: 900, y: 900 } }),
    ).toEqual({ x: 50, y: 60 });
  });

  test("goes past what is already there when nobody says where they are", () => {
    const elements = [
      { id: "a", type: "frame", version: 1, versionNonce: 1, x: 0, width: 400 },
      { id: "b", type: "frame", version: 1, versionNonce: 1, x: 500, width: 200 },
      // A tombstone must not hold space: reverting a turn gives the room back.
      { id: "c", type: "frame", version: 2, versionNonce: 1, x: 2_000, width: 900, isDeleted: true },
    ] as SceneElement[];

    expect(askOrigin({ elements })).toEqual({ x: 740, y: 0 });
  });

  test("starts at the origin on an empty board", () => {
    expect(askOrigin({})).toEqual({ x: 40, y: 0 });
  });
});
