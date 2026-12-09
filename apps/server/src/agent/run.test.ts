import { describe, expect, test } from "bun:test";
import {
  readAgentProvenance,
  type AgentTurn,
  type SceneElement,
  type SceneFile,
  type ServerMessage,
} from "@qqdraw/shared";
import { stubPartition } from "./partition";
import {
  askOrigin,
  clearPlacement,
  DRAW_BUDGET_MS,
  LocalOrchestrator,
  paceWave,
  PLACEMENT_GAP,
  roomBoard,
  routeArrows,
  type AgentBoard,
  type Point,
} from "./run";
import type { ArtifactStop } from "./build";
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
  uploads: { from: string; files: SceneFile[] }[];
  seats: string[];
  unseats: string[];
  moves: Map<string, number>;
};

function recordingBoard(): Recording {
  const turns: AgentTurn[] = [];
  const batches: { from: string; elements: SceneElement[] }[] = [];
  const uploads: { from: string; files: SceneFile[] }[] = [];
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
    addFiles(files, from) {
      uploads.push({ from, files });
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

  return { board, turns, batches, uploads, seats, unseats, moves };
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

    // The flowchart is drawn a stop at a time; the sequence lands whole, because
    // its rows are read as one timeline.
    expect(
      recorded.batches.filter((batch) => batch.from === "agent:req-2:flow").length,
    ).toBeGreaterThan(1);
    expect(
      recorded.batches.filter(
        (batch) => batch.from === "agent:req-2:handshake",
      ),
    ).toHaveLength(1);

    const frames = drawn.filter((element) => element.type === "frame");
    expect(frames).toHaveLength(2);
    // Packed beside each other rather than reserved in the same place.
    expect(frames[0]!.x).not.toBe(frames[1]!.x);
  });

  test("draws a cloud answer's boundaries inside the region's frame", async () => {
    const recorded = recordingBoard();
    const planner = {
      partition: async () => ({
        mode: "diagram",
        regions: [
          {
            role: "deployed",
            title: "Orders, deployed",
            mermaid:
              "flowchart TD\n  subgraph vpc [VPC 10.0.0.0/16]\n    api[Orders API]\n  end\n  user((Customer)) -->|HTTPS| api",
          },
        ],
      }),
    };

    const result = await orchestrator().run({
      board: recorded.board,
      planner,
      prompt: "our aws architecture",
      by: "user-alice",
      requestId: "req-cloud",
    });

    expect(result.state).toBe("done");

    const drawn = recorded.batches.flatMap((batch) => batch.elements);
    const boundary = drawn.find((element) => element.id === "req-cloud-deployed-g-vpc");

    expect(boundary).toBeDefined();
    expect(boundary!.type).toBe("rectangle");
    // The words that name a place are drawn with it, as a caption.
    const label = drawn.find(
      (element) => element.id === "req-cloud-deployed-g-vpc-t",
    );
    expect(label?.text).toBe("VPC 10.0.0.0/16");

    // A boundary is content, so it lives inside the region's own frame.
    const frame = drawn.find((element) => element.type === "frame")!;
    const at = (key: string) => Number(boundary![key]);
    expect(at("x")).toBeGreaterThanOrEqual(Number(frame.x));
    expect(at("y")).toBeGreaterThanOrEqual(Number(frame.y));
    expect(at("x") + at("width")).toBeLessThanOrEqual(
      Number(frame.x) + Number(frame.width),
    );
    expect(at("y") + at("height")).toBeLessThanOrEqual(
      Number(frame.y) + Number(frame.height),
    );

    // A boundary is a stop of its own, so it has to count towards the worker's
    // progress — otherwise the bar overshoots what it promised.
    const worker = recorded.turns
      .at(-1)!
      .nodes.find((node) => node.role === "deployed")!;
    expect(worker.progress.done).toBe(worker.progress.total);
  });

  test("draws a calculation a line at a time, under one worker", async () => {
    const recorded = recordingBoard();
    const planner = {
      partition: async () => ({
        mode: "diagram",
        regions: [
          {
            role: "solution",
            title: "Solving 2x + 3 = 11",
            math: {
              steps: [
                { tex: "2x + 3 = 11", note: "the equation" },
                { tex: "2x = 8", note: "subtract 3 from both sides" },
                { tex: "x = 4", note: "divide both sides by 2" },
              ],
            },
          },
        ],
      }),
    };

    const result = await orchestrator().run({
      board: recorded.board,
      planner,
      prompt: "solve 2x + 3 = 11",
      by: "user-alice",
      requestId: "req-math",
    });

    expect(result.state).toBe("done");
    expect(result.regions).toBe(1);

    const drawn = recorded.batches.flatMap((batch) => batch.elements);
    expect(drawn.filter((element) => element.type === "image")).toHaveLength(3);

    // One stop per line, each carrying that line's caption and its picture, so the
    // maths does not appear a beat before the reason for it.
    const worker = recorded.batches.filter(
      (batch) => batch.from === "agent:req-math:solution",
    );
    expect(worker).toHaveLength(4);
    for (const batch of worker.slice(1)) {
      expect(batch.elements.some((element) => element.type === "image")).toBe(true);
      expect(batch.elements.some((element) => element.type === "text")).toBe(true);
    }

    // Progress is the working, not its captions.
    const node = recorded.turns.at(-1)!.nodes.find(
      (entry) => entry.role === "solution",
    )!;
    expect(node.progress).toEqual({ done: 3, total: 3 });
  });

  test("hands the room a calculation's images before the elements that show them", async () => {
    const recorded = recordingBoard();
    const order: string[] = [];

    const board: AgentBoard = {
      ...recorded.board,
      add(elements, from) {
        recorded.board.add(elements, from);
        order.push(
          elements.some((element) => element.type === "image")
            ? "element:image"
            : "element:other",
        );
      },
      addFiles(files) {
        order.push(`files:${files.length}`);
      },
    };

    const result = await orchestrator().run({
      board,
      planner: {
        partition: async () => ({
          mode: "diagram",
          regions: [
            {
              role: "solution",
              title: "Solving",
              math: { steps: [{ tex: "2x = 8" }, { tex: "x = 4" }] },
            },
          ],
        }),
      },
      prompt: "solve it",
      by: "user-alice",
      requestId: "req-math",
    });

    expect(result.state).toBe("done");
    // An image element that arrives before its bytes is a box with nothing in it.
    expect(order).toContain("files:2");
    expect(order.indexOf("files:2")).toBeLessThan(order.indexOf("element:image"));
  });

  test("hands the room a plot's curve before the element that shows it", async () => {
    const recorded = recordingBoard();
    const order: string[] = [];

    const board: AgentBoard = {
      ...recorded.board,
      add(elements, from) {
        recorded.board.add(elements, from);
        order.push(
          elements.some((element) => element.type === "image")
            ? "element:image"
            : "element:other",
        );
      },
      addFiles(files) {
        order.push(`files:${files.length}`);
      },
    };

    const result = await orchestrator().run({
      board,
      planner: {
        partition: async () => ({
          mode: "sketch",
          sketch: {
            title: "A sin x + B",
            actions: [
              { op: "plot", id: "p1", expression: "A*sin(x)+B", variables: ["A", "B"] },
            ],
          },
        }),
      },
      prompt: "graph y = A sin x + B",
      by: "user-alice",
      requestId: "req-plot",
    });

    expect(result.state).toBe("done");
    expect(order).toContain("files:1");
    expect(order.indexOf("files:1")).toBeLessThan(order.indexOf("element:image"));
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
    // Progress is counted in boxes and arrows, and a finished region has drawn
    // all of them.
    expect(workers.every((node) => node.progress.done === node.progress.total)).toBe(
      true,
    );
    expect(lead!.progress).toEqual({ done: workers.length, total: workers.length });
  });

  test("reserves every frame before any worker draws", async () => {
    const recorded = recordingBoard();
    await run(recorded);

    const [reservation, ...contents] = recorded.batches;

    expect(reservation!.elements.length).toBe(stubPartition("x").regions.length);
    expect(reservation!.elements.every((element) => element.type === "frame")).toBe(
      true,
    );

    // A region is drawn a stop at a time, so there are more content batches than
    // regions — but the reservation is still one batch, before any of them, and
    // a worker never redraws the frame it is filling.
    expect(contents.length).toBeGreaterThanOrEqual(reservation!.elements.length);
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
    const workers = new Map<string, Set<string>>();

    for (const batch of recorded.batches.slice(1)) {
      const owning = new Set(batch.elements.map((element) => element.frameId));
      expect(owning.size).toBe(1);

      const [frameId] = [...owning];
      expect(frameIds).toContain(frameId as string);

      const drawn = workers.get(frameId as string) ?? new Set<string>();
      drawn.add(batch.from);
      workers.set(frameId as string, drawn);
    }

    // Every reserved frame gets work, and each is filled by one cursor: a region
    // drawn in several stops is still one worker's region.
    expect([...workers.keys()].sort()).toEqual([...frameIds].sort());
    for (const drawn of workers.values()) expect(drawn.size).toBe(1);
  });

  test("draws a diagram a box and an arrow at a time, not as one paste", async () => {
    const recorded = recordingBoard();
    await run(recorded);

    const region = stubPartition("x").regions[0]!;
    const id = `agent:req-1:${region.role}`;
    const prefix = `req-1-${region.role}`;
    const mine = recorded.batches.filter((batch) => batch.from === id);

    // A heading, three boxes, two arrows: six actions, each under the cursor.
    expect(mine).toHaveLength(6);
    expect(recorded.moves.get(id)).toBeGreaterThanOrEqual(mine.length);

    // The box and its label are one action, so they never land apart.
    const box = mine.find((batch) =>
      batch.elements.some((element) => element.id === `${prefix}-n-visitor`),
    );
    expect(box!.elements.map((element) => element.id)).toEqual([
      `${prefix}-n-visitor`,
      `${prefix}-t-visitor`,
    ]);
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

  test("stops part-way through a block, keeping what had already landed", async () => {
    const recorded = recordingBoard();
    const controller = new AbortController();
    let batches = 0;

    const board: AgentBoard = {
      ...recorded.board,
      add(elements, from) {
        recorded.board.add(elements, from);
        // Abort once the heading is down, which is when a person watching an
        // undo would hit it: mid-drawing, with boxes still to come.
        if (++batches === 2) controller.abort();
      },
    };

    const result = await orchestrator().run({
      board,
      planner: {
        partition: async () => ({
          regions: [
            {
              role: "flow",
              title: "Flow",
              mermaid: "flowchart TD\n  a[One] --> b[Two]",
            },
          ],
        }),
      },
      prompt: "x",
      by: "user-alice",
      requestId: "req-1",
      signal: controller.signal,
    });

    expect(result.state).toBe("cancelled");
    // The reservation and the heading, and nothing after the abort.
    expect(recorded.batches).toHaveLength(2);
    expect(recorded.batches[1]!.elements.some((e) => e.type === "frame")).toBe(
      false,
    );
    expect([...recorded.unseats].sort()).toEqual([...recorded.seats].sort());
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
    // it step instead of glide. The 90 ms rest at a stop does not scale either:
    // it matches the window the browser paints a batch over, which is real time
    // on the client and knows nothing about this knob.
    expect([...new Set(delays)].sort((a, b) => a - b)).toEqual([
      0, 40, 90, 200, 400,
    ]);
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

describe("paceWave", () => {
  const STEP_MS = 40;
  const BASE = {
    stepMs: STEP_MS,
    minSpeed: 1_625,
    maxSpeed: 2_600,
    minDwellMs: 45,
  };

  /** What a plan actually costs, counted the way the cursor spends it. */
  const cost = (
    plan: { speed: number; dwells: number[] },
    hops: readonly number[],
  ): number => {
    const perStep = Math.max(1, (plan.speed * STEP_MS) / 1000);
    const travel = hops.reduce(
      (total, hop) => total + Math.max(1, Math.ceil(hop / perStep)) * STEP_MS,
      0,
    );
    return travel + plan.dwells.reduce((total, dwell) => total + dwell, 0);
  };

  test("keeps the unhurried pace when the wave already fits", () => {
    const hops = [200, 200, 200];
    const plan = paceWave({ ...BASE, hops, dwells: [90, 90, 90], budgetMs: 5_000 });

    expect(plan.speed).toBe(BASE.minSpeed);
    expect(plan.dwells).toEqual([90, 90, 90]);
  });

  test("spends the budget on speed before it spends it on rest", () => {
    const hops = [800, 800, 800, 800, 800];
    const plan = paceWave({
      ...BASE,
      hops,
      dwells: [90, 90, 90, 90, 90],
      budgetMs: 2_100,
    });

    // The walk is what gives: a longer hop still shows where the cursor went,
    // while a shorter rest hides the thing being drawn.
    expect(plan.speed).toBeGreaterThan(BASE.minSpeed);
    expect(plan.dwells).toEqual([90, 90, 90, 90, 90]);
    expect(cost(plan, hops)).toBeLessThanOrEqual(2_100);
  });

  test("cuts the rest only once the cursor is at its ceiling", () => {
    const hops = [1_000, 1_000, 1_000, 1_000, 1_000];
    const plan = paceWave({
      ...BASE,
      hops,
      dwells: [120, 120, 120, 120, 120],
      budgetMs: 2_300,
    });

    expect(plan.speed).toBe(BASE.maxSpeed);
    expect(plan.dwells.every((dwell) => dwell < 120)).toBe(true);
    expect(cost(plan, hops)).toBeLessThanOrEqual(2_300);
  });

  test("never cuts a rest below one reveal tick", () => {
    const hops = Array.from({ length: 20 }, () => 1_000);
    const plan = paceWave({
      ...BASE,
      hops,
      dwells: Array.from({ length: 20 }, () => 120),
      budgetMs: 1_000,
    });

    expect(plan.speed).toBe(BASE.maxSpeed);
    expect(plan.dwells.every((dwell) => dwell === 45)).toBe(true);
  });

  test("counts every hop as at least one cadence tick", () => {
    // Three hops a unit long are not free: each still costs a waypoint, and a
    // wave is paced by waypoints rather than by distance.
    const hops = [1, 1, 1];
    const plan = paceWave({ ...BASE, hops, dwells: [0, 0, 0], budgetMs: 1_000 });

    expect(cost(plan, hops)).toBe(3 * STEP_MS);
  });
});

describe("routeArrows", () => {
  const stop = (
    kind: ArtifactStop["kind"],
    x: number,
    y: number,
  ): ArtifactStop => ({ at: { x, y }, elements: [], kind, drawables: 1 });

  test("draws the boxes in reading order, then the nearest arrow", () => {
    const routed = routeArrows(
      [
        stop("heading", 0, 0),
        stop("node", 0, 100),
        stop("node", 0, 200),
        stop("edge", 500, 500),
        stop("edge", 0, 150),
      ],
      { x: 0, y: 0 },
    );

    expect(routed.map((entry) => entry.at)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 100 },
      { x: 0, y: 200 },
      { x: 0, y: 150 },
      { x: 500, y: 500 },
    ]);
  });

  test("starts the arrows from the last box, not the first", () => {
    const routed = routeArrows(
      [
        stop("node", 0, 0),
        stop("node", 0, 1_000),
        stop("edge", 0, 10),
        stop("edge", 0, 990),
      ],
      { x: 0, y: 0 },
    );

    // The cursor is standing at the last box it drew, so the near arrow is the
    // one below it — not the one beside the box it drew a minute ago.
    expect(routed.map((entry) => entry.at)).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1_000 },
      { x: 0, y: 990 },
      { x: 0, y: 10 },
    ]);
  });
});

describe("a drawing wave's budget", () => {
  /** A block of `count` boxes in a chain, which is the tallest thing a plan allows. */
  function chain(count: number) {
    return {
      role: "chain",
      title: "A long chain",
      plan: {
        title: "A long chain",
        nodes: Array.from({ length: count }, (_, index) => ({
          id: `n${index}`,
          label: `Step ${index + 1}`,
        })),
        edges: Array.from({ length: count - 1 }, (_, index) => ({
          from: `n${index}`,
          to: `n${index + 1}`,
        })),
      },
    };
  }

  /**
   * Runs a turn and adds up every pause it asked for.
   *
   * The wave is the sum of what it sleeps, so this measures the ceiling without
   * making the suite wait five seconds to prove it.
   */
  async function waited(count: number) {
    const recorded = recordingBoard();
    let total = 0;

    const result = await new LocalOrchestrator({
      sleep: async (ms) => {
        total += ms;
      },
    }).run({
      board: recorded.board,
      planner: { partition: async () => ({ regions: [chain(count)] }) },
      prompt: "a long chain",
      by: "user-alice",
      requestId: "req-chain",
    });

    return { result, total, recorded };
  }

  test("lands a small block inside the ceiling without hurrying", async () => {
    const { result, total, recorded } = await waited(4);

    expect(result.state).toBe("done");
    expect(total).toBeLessThanOrEqual(DRAW_BUDGET_MS);
    // Four boxes, three arrows and a heading: still drawn one action at a time.
    expect(recorded.batches.length).toBeGreaterThan(4);
  });

  test("lands a plan at the model's limit inside the ceiling too", async () => {
    const { result, total, recorded } = await waited(40);

    expect(result.state).toBe("done");
    expect(total).toBeLessThanOrEqual(DRAW_BUDGET_MS);
    // A chain this tall cannot be walked box by box inside five seconds, so it
    // lands as fewer, larger batches. The ceiling wins over the granularity —
    // but it still arrives as drawing rather than as one paste.
    expect(recorded.batches.length).toBeGreaterThan(1);
  });
});

describe("a sketch wave's budget", () => {
  /** A table with a label in every cell: the largest thing a sketch draws. */
  function table(columns: number, rows: number) {
    const cells = [];
    for (let r = 1; r <= rows; r += 1) {
      for (let c = 1; c <= columns; c += 1) {
        cells.push({ c, r, label: `${c}.${r}` });
      }
    }
    return { op: "grid", id: "t1", columns, rows, cells };
  }

  async function waited(actions: unknown[]) {
    const recorded = recordingBoard();
    let total = 0;

    const result = await new LocalOrchestrator({
      sleep: async (ms) => {
        total += ms;
      },
    }).run({
      board: recorded.board,
      planner: {
        partition: async () => ({
          mode: "sketch",
          sketch: { title: "A table", actions },
        }),
      },
      prompt: "a table",
      by: "user-alice",
      requestId: "req-table",
    });

    return { result, total, recorded };
  }

  test("lands a table inside the ceiling, a row at a time", async () => {
    const { result, total, recorded } = await waited([table(18, 7)]);

    expect(result.state).toBe("done");
    // Travel across a table is most of the wave, so this is the case that broke
    // the promise: at the hand pace the hops alone ran past five seconds.
    expect(total).toBeLessThanOrEqual(DRAW_BUDGET_MS);

    const drawn = recorded.batches.flatMap((batch) => batch.elements);
    expect(
      drawn.filter((element) => element.type === "rectangle"),
    ).toHaveLength(18 * 7);

    // Still a wave, not a paste: the worker crosses the table row by row.
    expect(recorded.batches.length).toBeGreaterThan(7);

    const sketch = recorded.turns
      .at(-1)!
      .nodes.find((node) => node.role === "sketch")!;
    expect(sketch.progress.done).toBe(sketch.progress.total);
  });

  test("keeps the unhurried pace when a drawing already fits", async () => {
    // One shape is one stop near the middle of its own frame: almost no travel
    // and a single beat. If the budget shortened it, this is where it would.
    const { total } = await waited([
      { op: "shape", id: "s1", shape: "ellipse", at: { anchor: "center" } },
    ]);

    // settle (850) plus one beat of at most 425, and a waypoint or two.
    expect(total).toBeLessThan(1_600);
  });
});

describe("a scaffold turn", () => {
  const RETRO = {
    mode: "scaffold",
    scaffold: {
      template: "retro",
      title: "Sprint 12 retro",
      sections: [
        { label: "Went well", items: ["shipped the import", "no incidents"] },
        { label: "Didn't work", items: ["the migration script broke"] },
        { label: "Try next", items: [] },
      ],
    },
  };

  async function draw(plan: unknown) {
    const recorded = recordingBoard();
    const result = await orchestrator().run({
      board: recorded.board,
      planner: { partition: async () => plan },
      prompt: "a retro for sprint 12",
      by: "user-alice",
      requestId: "req-retro",
    });

    return { result, recorded };
  }

  test("reserves a frame, then fills it", async () => {
    const { result, recorded } = await draw(RETRO);

    expect(result.state).toBe("done");

    // The frame is the reservation: it lands before any note does, so a person
    // knows where the agent is about to work.
    const first = recorded.batches[0]!.elements;
    expect(first).toHaveLength(1);
    expect(first[0]!.type).toBe("frame");

    const drawn = recorded.batches.flatMap((batch) => batch.elements);
    expect(drawn.filter((element) => element.type === "frame")).toHaveLength(1);

    // Three columns, each a panel with its heading bound inside it.
    const panels = drawn.filter(
      (element) =>
        element.type === "rectangle" && String(element.id).includes("-p-"),
    );
    expect(panels).toHaveLength(3);

    const notes = drawn.filter(
      (element) =>
        element.type === "rectangle" && String(element.id).includes("-c-"),
    );
    expect(notes).toHaveLength(3);
  });

  test("draws a blank template, which is what makes one instant", async () => {
    const { result, recorded } = await draw({
      mode: "scaffold",
      scaffold: { template: "kanban" },
    });

    expect(result.state).toBe("done");
    // Backlog, Doing, Done: headings with nothing under them, from the catalog.
    expect(result.elements).toBeGreaterThan(3);
    expect(recorded.batches.length).toBeGreaterThan(1);
  });

  test("names the frame after the scaffold's title", async () => {
    const { recorded } = await draw(RETRO);
    const frame = recorded.batches
      .flatMap((batch) => batch.elements)
      .find((element) => element.type === "frame")!;

    expect(frame.name).toBe("Sprint 12 retro");
  });

  test("attributes every element to the turn that drew it", async () => {
    const { recorded } = await draw(RETRO);

    for (const element of recorded.batches.flatMap((batch) => batch.elements)) {
      if (element.type === "frame") continue;
      expect(readAgentProvenance(element)).toEqual({
        requestId: "req-retro",
        workerId: "scaffold",
        by: "user-alice",
      });
    }
  });

  test("reports progress to completion on the worker and the supervisor", async () => {
    const { recorded } = await draw(RETRO);
    const nodes = recorded.turns.at(-1)!.nodes;

    const worker = nodes.find((node) => node.role === "scaffold")!;
    expect(worker.progress.done).toBe(worker.progress.total);
    expect(worker.state).toBe("done");
  });

  test("fails a scaffold it cannot parse, naming the field", async () => {
    const { result } = await draw({
      mode: "scaffold",
      scaffold: { template: "gantt" },
    });

    expect(result.state).toBe("failed");
    expect(result.reason).toContain("scaffold.template");
  });
});

describe("a scaffold wave's budget", () => {
  test("lands a full board inside the five-second ceiling", async () => {
    // The largest board the caps allow: eight columns of twelve notes. At one stop
    // per note this is far more waypoints than the budget has ticks, so the wave
    // has to coarsen its stops rather than run long.
    const sections = Array.from({ length: 8 }, (_, column) => ({
      label: `Column ${column + 1}`,
      items: Array.from(
        { length: 12 },
        (_, note) => `note ${column + 1}.${note + 1}`,
      ),
    }));

    const recorded = recordingBoard();
    let total = 0;

    const result = await new LocalOrchestrator({
      sleep: async (ms) => {
        total += ms;
      },
    }).run({
      board: recorded.board,
      planner: {
        partition: async () => ({
          mode: "scaffold",
          scaffold: { template: "brainstorm", sections },
        }),
      },
      prompt: "a wall of ideas",
      by: "user-alice",
      requestId: "req-wall",
    });

    expect(result.state).toBe("done");
    expect(total).toBeLessThanOrEqual(DRAW_BUDGET_MS);
  });
});

describe("an edit wave's budget", () => {
  function boardElements(count: number): SceneElement[] {
    return Array.from({ length: count }, (_, index) =>
      ({
        id: `el${index}`,
        type: "rectangle",
        x: (index % 6) * 500,
        y: Math.floor(index / 6) * 400,
        width: 120,
        height: 80,
        version: 1,
        versionNonce: 1,
        isDeleted: false,
      }) as unknown as SceneElement,
    );
  }

  test("lands the maximum number of changes inside the ceiling", async () => {
    const recorded = recordingBoard();
    const elements = boardElements(30);
    let total = 0;

    const result = await new LocalOrchestrator({
      sleep: async (ms) => {
        total += ms;
      },
    }).run({
      board: { ...recorded.board, elements: () => elements },
      planner: {
        partition: async () => ({
          mode: "edit",
          edits: elements.map((_, index) => ({
            op: "move",
            target: `e${index + 1}`,
            by: { x: 0.01, y: 0 },
          })),
        }),
      },
      prompt: "nudge everything",
      by: "user-alice",
      requestId: "req-edits",
    });

    expect(result.state).toBe("done");
    // Each change used to rest half a settle, so thirty of them was a quarter of
    // a minute. The ceiling applies to this wave too.
    expect(total).toBeLessThanOrEqual(DRAW_BUDGET_MS);

    const changed = recorded.batches.flatMap((batch) => batch.elements);
    expect(changed).toHaveLength(30);
    expect(changed.every((element) => Number(element.version) === 2)).toBe(true);

    const editor = recorded.turns
      .at(-1)!
      .nodes.find((node) => node.role === "editing")!;
    expect(editor.progress).toEqual({ done: 30, total: 30 });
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

  /**
   * A calculation is the one artifact whose pixels are not element data, so the
   * room has to hold its bytes before its element can mean anything.
   */
  test("registers a calculation's images and tells the room once", () => {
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

    const files = [
      {
        id: "req-1-solution-eq-0",
        mimeType: "image/svg+xml",
        dataURL: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
        created: 0,
        version: 1,
      },
    ];

    roomBoard(room).addFiles!(files, "agent:req-1:solution");

    expect(room.fileList.map((file) => file.id)).toEqual([
      "req-1-solution-eq-0",
    ]);
    expect(inbox).toContainEqual(
      expect.objectContaining({
        t: "files",
        from: "agent:req-1:solution",
        files,
      }),
    );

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

/** An element with a real box, which is all placement ever looks at. */
function block(
  x: number,
  y: number,
  width: number,
  height: number,
  extra: Record<string, unknown> = {},
): SceneElement {
  return {
    id: `${x}:${y}`,
    type: "rectangle",
    x,
    y,
    width,
    height,
    version: 1,
    versionNonce: 1,
    isDeleted: false,
    ...extra,
  } as unknown as SceneElement;
}

/** An element's box, which `SceneElement` keeps as untyped extras. */
function boxOf(element: SceneElement): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  return element as unknown as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

/** Whether two boxes share ground at all — what a person sees as overlap. */
function overlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

describe("clearPlacement", () => {
  test("keeps the preferred spot on an empty board", () => {
    expect(
      clearPlacement({
        at: { x: 12, y: 34 },
        size: { width: 100, height: 100 },
        elements: [],
      }),
    ).toEqual({ x: 12, y: 34 });
  });

  test("steps off an element instead of drawing over it", () => {
    const occupied = { x: 0, y: 0, width: 200, height: 200 };
    const size = { width: 100, height: 100 };
    const spot = clearPlacement({
      at: { x: 0, y: 0 },
      size,
      elements: [block(0, 0, 200, 200)],
    });

    expect(overlap({ ...spot, ...size }, occupied)).toBe(false);
    // Beside it, not off in the distance: one small thing in the way must not
    // send the drawing to the far side of the board.
    expect(Math.hypot(spot.x, spot.y)).toBeLessThan(400);
  });

  test("treats a tombstone as empty ground", () => {
    // An undone turn gave that space back, so the next ask may use it.
    expect(
      clearPlacement({
        at: { x: 0, y: 0 },
        size: { width: 100, height: 100 },
        elements: [block(0, 0, 200, 200, { isDeleted: true })],
      }),
    ).toEqual({ x: 0, y: 0 });
  });

  test("clears a row of elements", () => {
    const elements = [
      block(0, 0, 200, 200),
      block(200, 0, 200, 200),
      block(400, 0, 200, 200),
    ];
    const size = { width: 100, height: 100 };
    const spot = clearPlacement({ at: { x: 0, y: 0 }, size, elements });

    for (const element of elements) {
      expect(overlap({ ...spot, ...size }, boxOf(element))).toBe(false);
    }
  });

  test("clears a zero-width box, like a vertical arrow", () => {
    // A vertical arrow has a zero-width box and is still something to draw
    // beside, so an extent is never less than a unit.
    const arrow = block(150, 0, 0, 300);
    const size = { width: 100, height: 100 };
    const spot = clearPlacement({ at: { x: 150, y: 0 }, size, elements: [arrow] });

    expect(overlap({ ...spot, ...size }, boxOf(arrow))).toBe(false);
  });
});

describe("where a turn lands", () => {
  /** The frame a previous turn left exactly where this one wants to draw. */
  const OCCUPIED = { x: 0, y: 0, width: 600, height: 400 };

  test("draws a diagram beside what is already in the asker's view", async () => {
    const recorded = recordingBoard();
    await orchestrator().run({
      board: { ...recorded.board, elements: () => [block(0, 0, 600, 400)] },
      planner: STUB,
      prompt: "the architecture of Shopify",
      by: "user-alice",
      requestId: "req-1",
      origin: { x: 0, y: 0 },
    });

    const frames = recorded.batches
      .flatMap((batch) => batch.elements)
      .filter((element) => element.type === "frame");

    expect(frames.length).toBeGreaterThan(0);
    // Covering someone's work with the agent's own is the failure this prevents.
    for (const frame of frames) {
      expect(overlap(boxOf(frame), OCCUPIED)).toBe(false);
    }
  });

  test("moves a sketch, view and all, off what is in the way", async () => {
    const recorded = recordingBoard();
    await orchestrator().run({
      board: {
        ...recorded.board,
        // Everything the asker can see is covered, so the only way out is past it.
        elements: () => [block(-5_000, -5_000, 10_000, 10_000)],
      },
      planner: {
        partition: async () => ({
          mode: "sketch",
          sketch: {
            title: "One shape",
            actions: [
              { op: "shape", id: "s1", shape: "ellipse", at: { anchor: "center" } },
            ],
          },
        }),
      },
      prompt: "a circle",
      by: "user-alice",
      requestId: "req-sketch",
      origin: { x: 0, y: 0 },
      viewport: { x: 0, y: 0, width: 800, height: 600 },
    });

    const frame = recorded.batches
      .flatMap((batch) => batch.elements)
      .find((element) => element.type === "frame")!;

    // The sketch is anchored to the view, so clearing the view is what moves it:
    // translating the elements alone would leave "centre" where it was.
    expect(frame.x).toBeGreaterThanOrEqual(5_000 + PLACEMENT_GAP);
  });

  test("does not move a sketch when the ground is free", async () => {
    async function frameBeside(elements: SceneElement[]) {
      const recorded = recordingBoard();
      await orchestrator().run({
        board: { ...recorded.board, elements: () => elements },
        planner: {
          partition: async () => ({
            mode: "sketch",
            sketch: {
              title: "One shape",
              actions: [
                { op: "shape", id: "s1", shape: "ellipse", at: { anchor: "center" } },
              ],
            },
          }),
        },
        prompt: "a circle",
        by: "user-alice",
        requestId: "req-sketch",
        origin: { x: 0, y: 0 },
        viewport: { x: 0, y: 0, width: 800, height: 600 },
      });

      return recorded.batches
        .flatMap((batch) => batch.elements)
        .find((element) => element.type === "frame")!;
    }

    const empty = await frameBeside([]);
    const far = await frameBeside([block(5_000, 5_000, 100, 100)]);

    // Nothing overlaps, so the sketch lands where it asked to: a placement step
    // that nudged a free drawing would be a bug in its own right.
    expect(far.x).toBe(empty.x);
    expect(far.y).toBe(empty.y);
  });
});

/**
 * The gallery's blank template: a picture the client already decided on.
 *
 * These assert the seam rather than the geometry — a plan reaches the same
 * drawing path a model's answer does, having cost nothing to decide.
 */
describe("a turn that arrives already planned", () => {
  const NEVER = {
    partition: async () => {
      throw new Error("the planner should not have been asked");
    },
  };

  function planned(overrides: Record<string, unknown> = {}) {
    return run(recordingBoard(), {
      planner: NEVER,
      prompt: "retrospective",
      plan: { mode: "scaffold", scaffold: { template: "retro" } },
      ...overrides,
    });
  }

  test("draws without asking a planner", async () => {
    const recorded = recordingBoard();
    const result = await orchestrator().run({
      board: recorded.board,
      planner: NEVER,
      prompt: "retrospective",
      by: "user-alice",
      requestId: "req-plan",
      plan: { mode: "scaffold", scaffold: { template: "retro" } },
    });

    expect(result.state).toBe("done");
    expect(recorded.batches.flatMap((batch) => batch.elements).length).toBeGreaterThan(0);
  });

  test("does not claim to be thinking, because nothing is being waited on", async () => {
    const recorded = recordingBoard();
    await orchestrator().run({
      board: recorded.board,
      planner: NEVER,
      prompt: "retrospective",
      by: "user-alice",
      requestId: "req-plan",
      plan: { mode: "scaffold", scaffold: { template: "retro" } },
    });

    // A rail that says "thinking" while nothing is thinking is a lie about where
    // the time is going.
    expect(recorded.turns.map((turn) => turn.state)).not.toContain("thinking");
    expect(recorded.turns.at(-1)!.state).toBe("done");
  });

  test("draws the catalog's headings when the plan has no content", async () => {
    const recorded = recordingBoard();
    await orchestrator().run({
      board: recorded.board,
      planner: NEVER,
      prompt: "retrospective",
      by: "user-alice",
      requestId: "req-plan",
      plan: { mode: "scaffold", scaffold: { template: "retro" } },
    });

    const text = recorded.batches
      .flatMap((batch) => batch.elements)
      .filter((element) => element.type === "text")
      .map((element) => String(element.text));

    expect(text).toContain("Went well");
    expect(text).toContain("Didn't work");
    expect(text).toContain("Try next");
  });

  test("names the frame after the template", async () => {
    const recorded = recordingBoard();
    await orchestrator().run({
      board: recorded.board,
      planner: NEVER,
      prompt: "retrospective",
      by: "user-alice",
      requestId: "req-plan",
      plan: { mode: "scaffold", scaffold: { template: "retro" } },
    });

    const frame = recorded.batches
      .flatMap((batch) => batch.elements)
      .find((element) => element.type === "frame");
    expect(frame?.name).toBe("Retrospective");
  });

  test("is revertible like any other turn, because it is one", async () => {
    const recorded = recordingBoard();
    await orchestrator().run({
      board: recorded.board,
      planner: NEVER,
      prompt: "retrospective",
      by: "user-alice",
      requestId: "req-plan",
      plan: { mode: "scaffold", scaffold: { template: "retro" } },
    });

    for (const element of recorded.batches.flatMap((batch) => batch.elements)) {
      expect(readAgentProvenance(element)?.requestId).toBe("req-plan");
    }
  });

  test("refuses a plan it cannot read, and names the failing part", async () => {
    const result = await planned({
      plan: { mode: "scaffold", scaffold: { template: "swimlane" } },
    });

    expect(result.state).toBe("failed");
    expect(result.reason).toContain("scaffold");
  });

  test("refuses a plan that is not a plan at all", async () => {
    const result = await planned({ plan: "retro" });

    expect(result.state).toBe("failed");
    expect(result.reason).toBe("the answer must be an object");
  });
});
