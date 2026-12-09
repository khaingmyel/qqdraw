import { describe, expect, test } from "bun:test";
import {
  PLOT_SIZE,
  STICKY_FILL,
  graphSpecFromCustomData,
  isSticky,
  readAgentProvenance,
  type SceneElement,
} from "@qqdraw/shared";
import { parseAgentPlan } from "./partition";
import { parseSketch, resolveSketch, type Sketch } from "./sketch";
import { agentUserId, LocalOrchestrator, type AgentBoard, type Point } from "./run";

const OPTIONS = {
  requestId: "req-1",
  by: "user-alice",
  now: 1_700_000_000_000,
};

/** A 900×600 window in the middle of a scene. */
const VIEWPORT = { x: 1000, y: 600, width: 900, height: 600 };

function parsed(value: unknown): Sketch {
  const result = parseSketch(value);
  if (!result.ok) throw new Error(result.error);
  return result.sketch;
}

function byType(elements: SceneElement[], type: string): SceneElement[] {
  return elements.filter((element) => element.type === type);
}

function centreOf(element: SceneElement): { x: number; y: number } {
  const x = Number(element.x);
  const y = Number(element.y);
  const width = Number(element.width);
  const height = Number(element.height);
  return { x: x + width / 2, y: y + height / 2 };
}

describe("parseSketch", () => {
  test("accepts the smallest useful answer: one ellipse in the middle", () => {
    const result = parseSketch({
      actions: [{ op: "shape", shape: "ellipse", at: { anchor: "center" }, size: "large" }],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.sketch.actions).toHaveLength(1);
    // An id is assigned when the model does not give one, so a connection can
    // still name it.
    expect(result.sketch.actions[0]!.id).toBe("a1");
  });

  test("refuses a shape the canvas has no primitive for", () => {
    // Regression: `triangle` is an arrowhead in Excalidraw, not a shape. It was
    // accepted once, reached the renderer, and stopped the whole board drawing.
    const result = parseSketch({
      actions: [{ op: "shape", shape: "triangle" }],
    });

    expect(result.ok).toBe(false);
  });

  test("names the failing path when a shape is not a shape", () => {
    const result = parseSketch({
      actions: [{ op: "shape", shape: "hexagon" }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("actions[0].shape");
  });

  test("refuses a connection to something that is not a shape", () => {
    const result = parseSketch({
      actions: [
        { op: "text", text: "hello" },
        { op: "connect", from: "a1", to: "a1" },
      ],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("actions[1].from");
  });

  test("keeps a connection that names a shape declared later", () => {
    const result = parseSketch({
      actions: [
        { op: "connect", from: "left", to: "right" },
        { op: "shape", id: "left", shape: "ellipse" },
        { op: "shape", id: "right", shape: "ellipse" },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sketch.actions).toHaveLength(3);
  });

  test("clamps a fraction the model pushed past the edge", () => {
    const result = parseSketch({
      actions: [{ op: "shape", shape: "rectangle", at: { x: 4, y: -2 } }],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sketch.actions[0]).toMatchObject({ at: { x: 1, y: 0 } });
  });
});

describe("parseAgentPlan", () => {
  test("reads a sketch answer", () => {
    const result = parseAgentPlan({
      mode: "sketch",
      sketch: { actions: [{ op: "shape", shape: "ellipse" }] },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.kind).toBe("sketch");
  });

  test("reads a diagram answer", () => {
    const result = parseAgentPlan({
      mode: "diagram",
      regions: [
        {
          role: "checkout",
          plan: { title: "Checkout", nodes: [{ id: "a", label: "Cart" }] },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.kind).toBe("diagram");
  });

  test("reads a mode-less answer as a diagram, so an older planner still works", () => {
    const result = parseAgentPlan({
      regions: [
        {
          role: "checkout",
          plan: { title: "Checkout", nodes: [{ id: "a", label: "Cart" }] },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.kind).toBe("diagram");
  });

  test("accepts its own parsed plan, because the planner and the orchestrator both parse", () => {
    for (const raw of [
      {
        mode: "sketch",
        sketch: { actions: [{ op: "shape", shape: "ellipse" }] },
      },
      {
        mode: "diagram",
        regions: [
          {
            role: "checkout",
            plan: { title: "Checkout", nodes: [{ id: "a", label: "Cart" }] },
          },
        ],
      },
    ]) {
      const once = parseAgentPlan(raw);
      if (!once.ok) throw new Error(once.error);

      const twice = parseAgentPlan(once.plan);
      expect(twice.ok).toBe(true);
      if (!twice.ok) return;
      expect(twice.plan).toEqual(once.plan);
    }
  });
});

describe("grid", () => {
  /** A periodic table laid out where it belongs: 18 columns, groups and periods. */
  function periodic(): unknown {
    const cells = [{ c: 1, r: 1, label: "H" }, { c: 18, r: 1, label: "He" }];
    for (let c = 1; c <= 18; c++) {
      cells.push({ c, r: 2, label: `${c}` });
    }
    return { op: "grid", id: "tbl", columns: 18, rows: 7, cells };
  }

  test("parses a table and keeps the cell the model named", () => {
    const sketch = parsed({ actions: [periodic()] });
    const [action] = sketch.actions;

    expect(action!.op).toBe("grid");
    if (action!.op !== "grid") return;

    expect(action!.columns).toBe(18);
    expect(action!.rows).toBe(7);
    expect(action!.cells[0]).toEqual({ c: 1, r: 1, label: "H" });
  });

  test("accepts a cell with nothing in it, which is how a table has gaps", () => {
    const sketch = parsed({
      actions: [
        { op: "grid", columns: 3, rows: 1, cells: [{ c: 2, r: 1 }] },
      ],
    });

    const [action] = sketch.actions;
    if (action!.op !== "grid") throw new Error("not a grid");
    expect(action!.cells[0]!.label).toBeUndefined();
  });

  test("refuses a cell outside the grid it declared", () => {
    const result = parseSketch({
      actions: [
        { op: "grid", columns: 3, rows: 2, cells: [{ c: 4, r: 1, label: "x" }] },
      ],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("cells[0]");
  });

  test("refuses two entries in one cell, because that draws over itself", () => {
    const result = parseSketch({
      actions: [
        {
          op: "grid",
          columns: 3,
          rows: 2,
          cells: [
            { c: 1, r: 1, label: "a" },
            { c: 1, r: 1, label: "b" },
          ],
        },
      ],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("repeats");
  });

  test("merges a table that the model continued in a second action", () => {
    // The real failure: rows one and two in one grid, the rest in another, both
    // anchored centre under the same id. Drawing both would stack them.
    const sketch = parsed({
      actions: [
        {
          op: "grid",
          id: "pt",
          columns: 18,
          rows: 3,
          at: { anchor: "center" },
          cells: [{ c: 1, r: 1, label: "H" }, { c: 18, r: 1, label: "He" }],
        },
        {
          op: "grid",
          id: "pt",
          columns: 18,
          rows: 3,
          at: { anchor: "center" },
          cells: [{ c: 1, r: 2, label: "Li" }, { c: 1, r: 1, label: "H" }],
        },
      ],
    });

    expect(sketch.actions).toHaveLength(1);
    const [action] = sketch.actions;
    if (action!.op !== "grid") throw new Error("not a grid");

    // Unioned, and the repeat is not drawn twice.
    expect(action!.cells).toEqual([
      { c: 1, r: 1, label: "H" },
      { c: 18, r: 1, label: "He" },
      { c: 1, r: 2, label: "Li" },
    ]);
  });

  test("keeps two grids apart when they are not the same table", () => {
    const sketch = parsed({
      actions: [
        { op: "grid", id: "a", columns: 2, rows: 1, at: { anchor: "top" }, cells: [{ c: 1, r: 1 }] },
        { op: "grid", id: "b", columns: 2, rows: 1, at: { anchor: "bottom" }, cells: [{ c: 1, r: 1 }] },
      ],
    });

    expect(sketch.actions).toHaveLength(2);
  });

  test("normalises a repeated id instead of spending a repair turn on it", () => {
    const sketch = parsed({
      actions: [
        { op: "text", id: "t", text: "one" },
        { op: "text", id: "t", text: "two" },
      ],
    });

    const ids = sketch.actions.map((action) => action.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids[0]).toBe("t");
  });

  test("lays cells out in columns and rows, square and never overlapping", () => {
    const sketch = parsed({ actions: [periodic()] });
    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const cells = byType(resolved.stops.flatMap((stop) => stop.elements), "rectangle");

    // 2 in the first row plus 18 in the second.
    expect(cells).toHaveLength(20);

    for (const cell of cells) {
      // A table of unequal cells reads as a mistake.
      expect(Number(cell.width)).toBe(Number(cell.height));
    }

    for (const [index, one] of cells.entries()) {
      for (const other of cells.slice(index + 1)) {
        const apartX =
          Number(one.x) + Number(one.width) <= Number(other.x) ||
          Number(other.x) + Number(other.width) <= Number(one.x);
        const apartY =
          Number(one.y) + Number(one.height) <= Number(other.y) ||
          Number(other.y) + Number(other.height) <= Number(one.y);
        expect(apartX || apartY).toBe(true);
      }
    }
  });

  test("keeps a row level and a column straight", () => {
    const sketch = parsed({
      actions: [
        {
          op: "grid",
          columns: 3,
          rows: 3,
          cells: [
            { c: 1, r: 1 },
            { c: 2, r: 1 },
            { c: 1, r: 2 },
          ],
        },
      ],
    });

    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const cells = byType(resolved.stops.flatMap((stop) => stop.elements), "rectangle");
    const [first, second, below] = cells;

    expect(second!.y).toBe(first!.y);
    expect(Number(second!.x)).toBeGreaterThan(Number(first!.x));
    expect(below!.x).toBe(first!.x);
    expect(Number(below!.y)).toBeGreaterThan(Number(first!.y));
  });

  test("draws a row at a time, so a big table does not take minutes", () => {
    const sketch = parsed({ actions: [periodic()] });
    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });

    // Two rows have content, and the second is wide enough to land in halves.
    expect(resolved.stops).toHaveLength(3);
    expect(resolved.stops[0]!.elements.length).toBe(4);
    expect(resolved.stops[1]!.elements.length).toBe(18);
    expect(resolved.stops[2]!.elements.length).toBe(18);
  });

  test("crosses a wide row, so the cursor is not idle down the middle", () => {
    const sketch = parsed({
      actions: [
        {
          op: "grid",
          columns: 18,
          rows: 1,
          cells: Array.from({ length: 18 }, (_, index) => ({
            c: index + 1,
            r: 1,
            label: String(index + 1),
          })),
        },
      ],
    });

    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const [left, right] = resolved.stops.map((stop) => stop.at);

    // A whole row in one stop left the cursor twitching a few units; halves make
    // it travel visibly across the table.
    expect(resolved.stops).toHaveLength(2);
    expect(right!.x - left!.x).toBeGreaterThan(200);
    expect(right!.y).toBeCloseTo(left!.y, 0);
  });

  test("binds each label inside its cell, so the words never drift", () => {
    const sketch = parsed({ actions: [periodic()] });
    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const elements = resolved.stops.flatMap((stop) => stop.elements);
    const labels = byType(elements, "text");

    expect(labels).toHaveLength(20);
    for (const label of labels) {
      const cell = elements.find((entry) => entry.id === label.containerId);
      expect(cell).toBeDefined();
      expect(Number(label.x)).toBeGreaterThanOrEqual(Number(cell!.x));
    }
  });

  test("keeps the whole table on the view, and inside one frame", () => {
    const sketch = parsed({ actions: [periodic()] });
    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });

    expect(resolved.bounds.x).toBeGreaterThanOrEqual(VIEWPORT.x);
    expect(resolved.bounds.y).toBeGreaterThanOrEqual(VIEWPORT.y);
    expect(resolved.bounds.x + resolved.bounds.width).toBeLessThanOrEqual(
      VIEWPORT.x + VIEWPORT.width,
    );
    expect(resolved.bounds.y + resolved.bounds.height).toBeLessThanOrEqual(
      VIEWPORT.y + VIEWPORT.height,
    );

    for (const element of resolved.stops.flatMap((stop) => stop.elements)) {
      expect(element.frameId).toBeString();
    }
  });

  test("is deterministic, so a rebuild is a no-op", () => {
    const sketch = parsed({ actions: [periodic()] });
    const one = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const two = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });

    expect(one.stops.flatMap((stop) => stop.elements)).toEqual(
      two.stops.flatMap((stop) => stop.elements),
    );
  });
});

describe("resolveSketch", () => {
  test("draws a big circle in the centre, large and round", () => {
    const sketch = parsed({
      actions: [{ op: "shape", shape: "ellipse", at: { anchor: "center" }, size: "large" }],
    });

    const resolved = resolveSketch(sketch, {
      ...OPTIONS,
      viewport: VIEWPORT,
    });

    const [ellipse] = byType(resolved.stops.flatMap((stop) => stop.elements), "ellipse");
    expect(ellipse).toBeDefined();

    // Round, because a circle that is an oval is a bug the asker can see.
    expect(Number(ellipse!.width)).toBe(Number(ellipse!.height));
    expect(Number(ellipse!.width)).toBeGreaterThan(150);

    const centre = centreOf(ellipse!);
    expect(centre.x).toBeCloseTo(VIEWPORT.x + VIEWPORT.width / 2, 0);
    expect(centre.y).toBeCloseTo(VIEWPORT.y + VIEWPORT.height / 2, 0);
  });

  test("lays a pile of unplaced items out in rows instead of stacking them", () => {
    const sketch = parsed({
      actions: Array.from({ length: 18 }, (_, index) => ({
        op: "text",
        text: String(index + 1),
      })),
    });

    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const centres = resolved.stops.map((stop) => stop.at);

    // Eighteen labels on one point is what "a periodic table" looked like.
    const points = new Set(
      centres.map((point) => `${Math.round(point.x)}:${Math.round(point.y)}`),
    );
    expect(points.size).toBe(18);

    for (const point of centres) {
      expect(point.x).toBeGreaterThanOrEqual(VIEWPORT.x);
      expect(point.x).toBeLessThanOrEqual(VIEWPORT.x + VIEWPORT.width);
      expect(point.y).toBeGreaterThanOrEqual(VIEWPORT.y);
      expect(point.y).toBeLessThanOrEqual(VIEWPORT.y + VIEWPORT.height);
    }

    // The frame is the union of what was drawn, so a flowed pile is a wide
    // drawing rather than one small box.
    expect(resolved.bounds.width).toBeGreaterThan(400);
  });

  test("keeps one unplaced shape in the middle, because that is what was asked", () => {
    const sketch = parsed({ actions: [{ op: "shape", shape: "ellipse" }] });

    const [stop] = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops;
    expect(stop!.at.x).toBeCloseTo(VIEWPORT.x + VIEWPORT.width / 2, 0);
    expect(stop!.at.y).toBeCloseTo(VIEWPORT.y + VIEWPORT.height / 2, 0);
  });

  test("flows three items that all claim the centre", () => {
    const sketch = parsed({
      actions: Array.from({ length: 3 }, () => ({
        op: "shape",
        shape: "rectangle",
        at: { anchor: "center" },
        size: "small",
      })),
    });

    const centres = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops.map(
      (stop) => stop.at,
    );
    const points = new Set(
      centres.map((point) => `${Math.round(point.x)}:${Math.round(point.y)}`),
    );
    expect(points.size).toBe(3);
  });

  test("leaves a pair that shares an anchor alone, because overlapping can be the drawing", () => {
    const sketch = parsed({
      actions: [
        { op: "shape", shape: "ellipse", at: { anchor: "center" }, size: "large" },
        { op: "shape", shape: "ellipse", at: { anchor: "center" }, size: "small" },
      ],
    });

    const [outer, inner] = resolveSketch(sketch, {
      ...OPTIONS,
      viewport: VIEWPORT,
    }).stops.map((stop) => stop.at);

    expect(outer!.x).toBeCloseTo(inner!.x, 0);
    expect(outer!.y).toBeCloseTo(inner!.y, 0);
  });

  test("does not move anything that says where it goes", () => {
    const sketch = parsed({
      actions: [
        { op: "shape", shape: "rectangle", at: { x: 0.25, y: 0.25 }, size: "small" },
        { op: "shape", shape: "rectangle", at: { x: 0.75, y: 0.75 }, size: "small" },
      ],
    });

    const [first, second] = resolveSketch(sketch, {
      ...OPTIONS,
      viewport: VIEWPORT,
    }).stops.map((stop) => stop.at);

    expect(first!.x).toBeCloseTo(VIEWPORT.x + 0.25 * VIEWPORT.width, 0);
    expect(second!.x).toBeCloseTo(VIEWPORT.x + 0.75 * VIEWPORT.width, 0);
  });

  test("numbers everything after the frame, in draw order", () => {
    const sketch = parsed({
      title: "Two",
      actions: [
        { op: "shape", id: "one", shape: "ellipse" },
        { op: "shape", id: "two", shape: "diamond", label: "peak" },
      ],
    });

    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const elements = resolved.stops.flatMap((stop) => stop.elements);
    const indices = elements.map((element) => element.index as string);

    for (let position = 1; position < indices.length; position++) {
      expect(indices[position - 1]! < indices[position]!).toBe(true);
    }

    // A label never sorts before the shape it is bound into.
    const label = elements.find((element) => element.type === "text")!;
    const shape = elements.find((element) => element.id === label.containerId)!;
    expect((label.index as string) > (shape.index as string)).toBe(true);
  });

  test("binds an arrow to both shapes, so it moves with them", () => {
    const sketch = parsed({
      actions: [
        { op: "shape", id: "a", shape: "ellipse", at: { anchor: "left" } },
        { op: "shape", id: "b", shape: "rectangle", at: { anchor: "right" } },
        { op: "connect", from: "a", to: "b", label: "to" },
      ],
    });

    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const elements = resolved.stops.flatMap((stop) => stop.elements);
    const arrow = byType(elements, "arrow")[0]!;
    const a = elements.find((element) => element.id === "req-1-sketch-a-s")!;
    const b = elements.find((element) => element.id === "req-1-sketch-b-s")!;

    expect(arrow.startBinding).toMatchObject({ elementId: a.id });
    expect(arrow.endBinding).toMatchObject({ elementId: b.id });
    expect(a.boundElements).toContainEqual({ id: arrow.id, type: "arrow" });
    expect(b.boundElements).toContainEqual({ id: arrow.id, type: "arrow" });
  });

  test("gives every element provenance, which is how one turn is undone", () => {
    const sketch = parsed({
      actions: [{ op: "text", text: "hello" }],
    });

    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });

    for (const element of resolved.stops.flatMap((stop) => stop.elements)) {
      expect(readAgentProvenance(element)).toEqual({
        requestId: "req-1",
        workerId: "sketch",
        by: "user-alice",
      });
    }
  });

  test("is deterministic, so a rebuild is a no-op", () => {
    const sketch = parsed({
      actions: [
        { op: "shape", shape: "ellipse", at: { anchor: "center" }, size: "large" },
        { op: "text", text: "hi", at: { anchor: "bottom" } },
      ],
    });

    const one = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const two = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });

    expect(one.bounds).toEqual(two.bounds);
    expect(one.stops.flatMap((stop) => stop.elements)).toEqual(
      two.stops.flatMap((stop) => stop.elements),
    );
  });
});

describe("a sketch turn", () => {
  const SKETCH_PLANNER = {
    partition: async () => ({
      mode: "sketch",
      sketch: {
        title: "Circle",
        actions: [
          { op: "shape", id: "c1", shape: "ellipse", at: { anchor: "center" }, size: "large" },
        ],
      },
    }),
  };

  function recording() {
    const batches: { from: string; elements: SceneElement[] }[] = [];
    const seats: string[] = [];
    const seatings: { id: string; name: string; at: Point }[] = [];
    const turns: { state: string; nodes: { role: string; state: string }[] }[] = [];

    const board: AgentBoard = {
      seat({ id, name, at }) {
        seats.push(id);
        seatings.push({ id, name, at });
      },
      move(_id: string, _at: Point | null) {},
      unseat() {},
      add(elements, from) {
        batches.push({ from, elements });
      },
      publish(turn) {
        turns.push({
          state: turn.state,
          nodes: turn.nodes.map((node) => ({ role: node.role, state: node.state })),
        });
      },
    };

    return { board, batches, seats, seatings, turns };
  }

  function turn(recorded: ReturnType<typeof recording>) {
    return new LocalOrchestrator({
      timings: { staggerMs: 0, cursorStepMs: 0, cursorSpeed: 600, settleMs: 0, packWidth: 4_000 },
      now: () => OPTIONS.now,
      sleep: async () => {},
    }).run({
      board: recorded.board,
      planner: SKETCH_PLANNER,
      prompt: "draw a big circle in the center",
      by: OPTIONS.by,
      requestId: "req-1",
      viewport: VIEWPORT,
    });
  }

  test("parks the supervisor on the frame's corner instead of on the drawing", async () => {
    const recorded = recording();
    await turn(recorded);

    const lead = recorded.seatings.find((seat) => seat.name === "lead")!;
    const worker = recorded.seatings.find((seat) => seat.name === "drawing")!;
    const frame = byType(
      recorded.batches.flatMap((batch) => batch.elements),
      "frame",
    )[0]!;

    // A supervisor inside the frame is drawn on top of the work, and when the
    // worker starts from the same point the two cursors read as one idle one.
    expect(lead.at.x).toBeLessThan(Number(frame.x));
    expect(lead.at.y).toBeLessThan(Number(frame.y));
    expect(lead.at).not.toEqual(worker.at);
  });

  test("draws a freeform request instead of a grid of boxes", async () => {
    const recorded = recording();

    const result = await turn(recorded);

    expect(result.state).toBe("done");
    expect(result.regions).toBe(1);

    const shapes = recorded.batches.flatMap((batch) => batch.elements);

    // A frame to reserve the space, then the circle. No nodes, no edges, no grid.
    expect(byType(shapes, "frame")).toHaveLength(1);
    expect(byType(shapes, "ellipse")).toHaveLength(1);
    expect(byType(shapes, "rectangle")).toHaveLength(0);
    expect(byType(shapes, "arrow")).toHaveLength(0);

    // A cursor is seated, and it is the one that draws.
    expect(recorded.seats).toContain(agentUserId("req-1", "sketch"));
    expect(recorded.batches.at(-1)!.from).toBe(agentUserId("req-1", "sketch"));

    expect(recorded.turns.at(-1)!.state).toBe("done");
  });
});

describe("line", () => {
  test("draws a horizontal rule centred on its anchor", () => {
    const sketch = parsed({
      actions: [
        { op: "line", length: 0.5, at: { anchor: "center" } },
      ],
    });

    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const [line] = byType(resolved.stops.flatMap((stop) => stop.elements), "line");
    expect(line).toBeDefined();

    // 0.5 of a 900-wide view is 450 px, split evenly either side of the centre.
    expect(Number(line!.width)).toBeCloseTo(450, 0);
    expect(Number(line!.height)).toBe(0);
    expect(centreOf(line!).x).toBeCloseTo(VIEWPORT.x + VIEWPORT.width / 2, 0);

    // Stored with the first point as the origin, so nothing is negative.
    expect(line!.points).toEqual([[0, 0], [450, 0]]);
    expect(line!.startArrowhead).toBeNull();
    expect(line!.endArrowhead).toBeNull();
  });

  test("keeps a vertical rule in the box rather than at a negative width", () => {
    const sketch = parsed({
      actions: [{ op: "line", length: 0.4, angle: 90 }],
    });

    const [line] = byType(
      resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops.flatMap(
        (stop) => stop.elements,
      ),
      "line",
    );

    expect(Number(line!.width)).toBe(0);
    expect(Number(line!.height)).toBeCloseTo(0.4 * VIEWPORT.width, 0);
    // The first point is at the top of the bbox, not behind it.
    expect(line!.points).toEqual([[0, 0], [0, Number(line!.height)]]);
  });

  test("stores a polyline with its first point as the origin", () => {
    const sketch = parsed({
      actions: [
        {
          op: "line",
          at: { anchor: "center" },
          points: [
            { x: -0.2, y: 0 },
            { x: 0, y: -0.1 },
            { x: 0.2, y: 0 },
          ],
        },
      ],
    });

    const [line] = byType(
      resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops.flatMap(
        (stop) => stop.elements,
      ),
      "line",
    );

    // 0.2 of 900 px right, 0.1 of 600 px up, on both sides of the anchor.
    expect(Number(line!.width)).toBeCloseTo(360, 0);
    expect(Number(line!.height)).toBeCloseTo(60, 0);
    // The box's corner is not the origin: the canvas's editor requires the
    // first stored point to be [0, 0] and moves the line on first edit when it
    // is not.
    expect(line!.points).toEqual([[0, 0], [180, -60], [360, 0]]);
  });

  test("starts every line's points at the element's own origin", () => {
    const actions = [
      { op: "line", length: 0.5, at: { anchor: "center" } },
      { op: "line", length: 0.4, angle: 90 },
      {
        op: "line",
        at: { anchor: "center" },
        points: [
          { x: -0.2, y: 0.2 },
          { x: 0.2, y: -0.2 },
        ],
      },
      {
        op: "line",
        at: { anchor: "center" },
        points: [
          { x: 0.3, y: -0.3 },
          { x: -0.1, y: 0.1 },
        ],
      },
    ];

    for (const action of actions) {
      const sketch = parsed({ actions: [action] });
      const lines = byType(
        resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops.flatMap(
          (stop) => stop.elements,
        ),
        "line",
      );

      expect(lines).toHaveLength(1);
      expect((lines[0]!.points as number[][])[0]).toEqual([0, 0]);
    }
  });

  test("sizes the reservation around points that run above their origin", () => {
    // The frame clips its children, so a polygon whose first vertex is not its
    // topmost one was previously cut off at the top.
    const sketch = parsed({
      actions: [
        {
          op: "line",
          at: { anchor: "center" },
          points: [
            { x: 0, y: 0 },
            { x: 0.3, y: -0.4 },
            { x: 0.6, y: 0 },
            { x: 0, y: 0 },
          ],
        },
      ],
    });

    const resolved = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT });
    const [line] = byType(
      resolved.stops.flatMap((stop) => stop.elements),
      "line",
    );
    expect(line).toBeDefined();

    for (const [px, py] of line!.points as number[][]) {
      const x = Number(line!.x) + px!;
      const y = Number(line!.y) + py!;

      expect(x).toBeGreaterThanOrEqual(resolved.bounds.x);
      expect(x).toBeLessThanOrEqual(resolved.bounds.x + resolved.bounds.width);
      expect(y).toBeGreaterThanOrEqual(resolved.bounds.y);
      expect(y).toBeLessThanOrEqual(resolved.bounds.y + resolved.bounds.height);
    }
  });

  test("refuses a line with neither a length nor points", () => {
    // This is the empty-answer failure the grid schema had: an action that
    // satisfies the shape of the request and draws nothing.
    const result = parseSketch({ actions: [{ op: "line" }] });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("actions[0]");
    expect(result.error).toContain("length");
  });

  test("refuses points that are not offsets", () => {
    const result = parseSketch({
      actions: [{ op: "line", points: [{ x: 0, y: 0 }] }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("actions[0].points");
  });

  test("marks the stroke dashed when asked", () => {
    const sketch = parsed({ actions: [{ op: "line", length: 0.3, dashed: true }] });

    const [line] = byType(
      resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops.flatMap(
        (stop) => stop.elements,
      ),
      "line",
    );

    expect(line!.strokeStyle).toBe("dashed");
  });

  test("moves a stroke back inside the view rather than letting it hang off", () => {
    const sketch = parsed({
      actions: [
        {
          op: "freedraw",
          at: { x: 0.95, y: 0.5 },
          points: [
            { x: 0, y: 0 },
            { x: 0.5, y: 0.2 },
          ],
        },
      ],
    });

    const [stroke] = byType(
      resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops.flatMap(
        (stop) => stop.elements,
      ),
      "freedraw",
    );

    // Moved, not squashed: the stroke keeps its size and ends inside the view.
    expect(Number(stroke!.width)).toBeCloseTo(0.5 * VIEWPORT.width, 0);
    expect(Number(stroke!.x) + Number(stroke!.width)).toBeLessThanOrEqual(
      VIEWPORT.x + VIEWPORT.width,
    );
  });
});

describe("freedraw", () => {
  test("draws a hand-drawn stroke with a constant pressure", () => {
    const sketch = parsed({
      actions: [
        {
          op: "freedraw",
          at: { anchor: "center" },
          points: [
            { x: -0.1, y: 0.1 },
            { x: 0, y: -0.1 },
            { x: 0.1, y: 0.1 },
          ],
        },
      ],
    });

    const [stroke] = byType(
      resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops.flatMap(
        (stop) => stop.elements,
      ),
      "freedraw",
    );
    expect(stroke).toBeDefined();

    expect(stroke!.simulatePressure).toBe(false);
    expect((stroke!.pressures as number[]).length).toBe(3);
    expect(stroke!.points).toHaveLength(3);
    // The box still measures the stroke, so width and height stay positive.
    expect(Number(stroke!.width)).toBeCloseTo(0.2 * VIEWPORT.width, 0);
    expect(Number(stroke!.height)).toBeCloseTo(0.2 * VIEWPORT.height, 0);
  });

  test("starts the stroke's points at its origin", () => {
    // A V starts at its bottom-left, so an origin taken from the box would leave
    // the first point away from [0, 0] — and the canvas selects a freedraw
    // stroke with the same editor that asserts that.
    const sketch = parsed({
      actions: [
        {
          op: "freedraw",
          at: { anchor: "center" },
          points: [
            { x: -0.1, y: 0.1 },
            { x: 0, y: -0.1 },
            { x: 0.1, y: 0.1 },
          ],
        },
      ],
    });

    const [stroke] = byType(
      resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops.flatMap(
        (stop) => stop.elements,
      ),
      "freedraw",
    );

    expect((stroke!.points as number[][])[0]).toEqual([0, 0]);
  });

  test("makes a heavy stroke when the size says so", () => {
    const sketch = parsed({
      actions: [
        {
          op: "freedraw",
          size: "full",
          points: [{ x: 0, y: 0 }, { x: 0.1, y: 0.1 }],
        },
      ],
    });

    const [stroke] = byType(
      resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops.flatMap(
        (stop) => stop.elements,
      ),
      "freedraw",
    );

    expect(stroke!.strokeWidth).toBe(4);
  });

  test("requires at least two points", () => {
    const result = parseSketch({ actions: [{ op: "freedraw", points: [] }] });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("actions[0].points");
  });
});

describe("a closed stroke", () => {
  // A hexagon: one point per corner, the first repeated to close it, which is
  // how a model writes a polygon when it reaches for freedraw.
  const HEXAGON = [
    { x: 0, y: -0.35 },
    { x: 0.3, y: -0.17 },
    { x: 0.3, y: 0.17 },
    { x: 0, y: 0.35 },
    { x: -0.3, y: 0.17 },
    { x: -0.3, y: -0.17 },
    { x: 0, y: -0.35 },
  ];

  test("is drawn as a line, because a stroke would round its corners", () => {
    // Regression: asked for a polygon, the model answered with a freedraw, and
    // perfect-freehand smoothed every corner into a blob with a seam where the
    // loop closed — the shape asked for, drawn wrong.
    const sketch = parsed({ actions: [{ op: "freedraw", points: HEXAGON }] });
    expect(sketch.actions[0]!.op).toBe("line");

    const elements = resolveSketch(sketch, {
      ...OPTIONS,
      viewport: VIEWPORT,
    }).stops.flatMap((stop) => stop.elements);

    expect(byType(elements, "freedraw")).toHaveLength(0);

    const [polygon] = byType(elements, "line");
    expect(polygon).toBeDefined();
    // Every corner survives; a smoothed one is what is being avoided.
    expect(polygon!.points).toHaveLength(HEXAGON.length);
    expect((polygon!.points as number[][])[0]).toEqual([0, 0]);
    expect(Number(polygon!.width)).toBeCloseTo(0.6 * VIEWPORT.width, 0);
    expect(Number(polygon!.height)).toBeCloseTo(0.7 * VIEWPORT.height, 0);
  });

  test("stays a stroke when it wanders too many points to be a shape", () => {
    // A circle drawn round a word is a gesture: many points, and none of them a
    // corner anyone meant.
    const ring = Array.from({ length: 16 }, (_, index) => {
      const turn = (index / 15) * Math.PI * 2;
      return { x: Math.cos(turn) * 0.3, y: Math.sin(turn) * 0.3 };
    });

    const sketch = parsed({ actions: [{ op: "freedraw", points: ring }] });
    expect(sketch.actions[0]!.op).toBe("freedraw");
  });

  test("stays a stroke when it does not close", () => {
    const arc = HEXAGON.slice(0, 4);

    const sketch = parsed({ actions: [{ op: "freedraw", points: arc }] });
    expect(sketch.actions[0]!.op).toBe("freedraw");
  });
});

describe("plot", () => {
  function plotted(value: unknown) {
    return resolveSketch(parsed(value), { ...OPTIONS, viewport: VIEWPORT });
  }

  test("draws a graph as an image, with the bytes that fill it", () => {
    const resolved = plotted({
      actions: [{ op: "plot", expression: "A*sin(x)+B", variables: ["A", "B"] }],
    });

    const [plot] = byType(
      resolved.stops.flatMap((stop) => stop.elements),
      "image",
    );
    expect(plot).toBeDefined();

    // An image element is an empty box until the room holds its file.
    const file = resolved.files.find((entry) => entry.id === plot!.fileId);
    expect(file).toBeDefined();
    expect(file!.mimeType).toBe("image/svg+xml");
    expect(file!.dataURL.startsWith("data:image/svg+xml;base64,")).toBe(true);

    // The spec is written beside the provenance, not over it: an untagged plot
    // would survive the undo of the turn that drew it.
    expect(readAgentProvenance(plot!)).toEqual({
      requestId: "req-1",
      workerId: "sketch",
      by: "user-alice",
    });
  });

  test("carries the spec the editor opens, so the curve can be moved", () => {
    // The graph editor finds a curve by this shape rather than by how it was
    // made, so a plot the agent drew has to answer as a recognised one does.
    const resolved = plotted({
      actions: [
        {
          op: "plot",
          expression: "A*sin(x)+B",
          variables: ["A", "B"],
          title: "A sin x + B",
        },
      ],
    });

    const [plot] = byType(
      resolved.stops.flatMap((stop) => stop.elements),
      "image",
    );
    const spec = graphSpecFromCustomData(plot!.customData);

    expect(spec).not.toBeNull();
    expect(spec!.expression).toBe("A*sin(x)+B");
    expect(spec!.variables).toEqual(["A", "B"]);
    expect(spec!.values).toEqual({ A: 1, B: 1 });
  });

  test("keeps the picture's proportions, so no slope is stretched", () => {
    const resolved = plotted({ actions: [{ op: "plot", expression: "x" }] });
    const [plot] = byType(
      resolved.stops.flatMap((stop) => stop.elements),
      "image",
    );

    expect(Number(plot!.width) / Number(plot!.height)).toBeCloseTo(
      PLOT_SIZE.width / PLOT_SIZE.height,
      2,
    );
  });

  test("fits its frame around the whole picture", () => {
    // A frame clips its children, so a plot bigger than the reservation is a
    // graph with its axis cut off.
    const resolved = plotted({
      actions: [{ op: "plot", expression: "x", size: "full" }],
    });
    const [plot] = byType(
      resolved.stops.flatMap((stop) => stop.elements),
      "image",
    );
    const { bounds } = resolved;

    expect(Number(plot!.x)).toBeGreaterThanOrEqual(bounds.x);
    expect(Number(plot!.y)).toBeGreaterThanOrEqual(bounds.y);
    expect(Number(plot!.x) + Number(plot!.width)).toBeLessThanOrEqual(
      bounds.x + bounds.width,
    );
    expect(Number(plot!.y) + Number(plot!.height)).toBeLessThanOrEqual(
      bounds.y + bounds.height,
    );
  });

  test("gives a slider only to a name the curve uses", () => {
    const sketch = parsed({
      actions: [{ op: "plot", expression: "A*x^2", variables: ["A", "B"] }],
    });

    expect(sketch.actions[0]).toMatchObject({ variables: ["A"] });
  });

  test("refuses a token this build does not evaluate, naming it", () => {
    const result = parseSketch({
      actions: [{ op: "plot", expression: 'import("x")' }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("import");
  });

  test("refuses an expression with no x in it", () => {
    const result = parseSketch({ actions: [{ op: "plot", expression: "2 + 3" }] });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("names no x");
  });

  test("refuses a curve with no values anywhere", () => {
    // Nothing can be drawn, so the model is told rather than given an empty box.
    const result = parseSketch({
      actions: [{ op: "plot", expression: "sqrt(-x^2 - 1)" }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("no curve");
  });

  test("refuses a slider on x itself", () => {
    // x is the variable being plotted, so a slider for it is a misreading.
    const result = parseSketch({
      actions: [{ op: "plot", expression: "x + a", variables: ["x", "a"] }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("actions[0].variables");
  });
});

describe("text as a heading or a paragraph", () => {
  test("hugs its words when no width is given", () => {
    const sketch = parsed({
      actions: [{ op: "text", text: "Weekly plan", size: "large" }],
    });

    const [element] = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops
      .flatMap((stop) => stop.elements);

    expect(element!.autoResize).toBe(true);
    expect(element!.fontSize).toBe(40);
    expect(element!.textAlign).toBe("center");
  });

  test("wraps into a fixed-width block when a width is given", () => {
    const sketch = parsed({
      actions: [
        {
          op: "text",
          text: "A paragraph that should wrap inside the block it was given",
          align: "left",
          w: 0.3,
        },
      ],
    });

    const [element] = resolveSketch(sketch, { ...OPTIONS, viewport: VIEWPORT }).stops
      .flatMap((stop) => stop.elements);

    expect(element!.autoResize).toBe(false);
    expect(element!.textAlign).toBe("left");
    expect(Number(element!.width)).toBeCloseTo(0.3 * VIEWPORT.width, 0);
    // Wrapped prose is taller than a single line.
    expect(Number(element!.height)).toBeGreaterThan(Number(element!.fontSize) * 1.25);
  });

  test("refuses an alignment that is not an alignment", () => {
    const result = parseSketch({
      actions: [{ op: "text", text: "hi", align: "justify" }],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("actions[0].align");
  });
});

/**
 * A sticky note, drawn by the agent.
 *
 * The point of `note` among the sketch's primitives is parity: "add a sticky
 * saying X" must produce the object the board's own note button produces, not a
 * rectangle that looks like one.
 */
describe("a note", () => {
  function draw(value: unknown) {
    return resolveSketch(parsed(value), { ...OPTIONS, viewport: VIEWPORT })
      .stops.flatMap((stop) => stop.elements);
  }

  test("is the board's note, not a rectangle wearing one", () => {
    const elements = draw({
      actions: [{ op: "shape", shape: "note", label: "buy milk" }],
    });

    expect(elements.map((element) => element.type)).toEqual(["rectangle", "text"]);
    expect(isSticky(elements[0])).toBe(true);
    expect(isSticky(elements[1])).toBe(true);
    expect(elements[0]!.backgroundColor).toBe(STICKY_FILL);
  });

  test("binds its words inside it, so they can be typed into", () => {
    const [shape, label] = draw({
      actions: [{ op: "shape", shape: "note", label: "buy milk" }],
    });

    expect(shape!.boundElements).toEqual([{ type: "text", id: label!.id }]);
    expect(label!.containerId).toBe(shape!.id);
    expect(label!.text).toBe("buy milk");
    // Written in the middle: a note is written in, not read from the left.
    expect(label!.textAlign).toBe("center");
  });

  test("draws an empty note when the person gave it no words", () => {
    // A blank note is still useful: it is the thing someone types into next.
    const [shape, label] = draw({ actions: [{ op: "shape", shape: "note" }] });
    expect(isSticky(shape)).toBe(true);
    expect(label!.text).toBe("");
  });

  test("belongs to the turn, so it reverts with the rest", () => {
    for (const element of draw({
      actions: [{ op: "shape", shape: "note", label: "buy milk" }],
    })) {
      expect(readAgentProvenance(element)?.requestId).toBe("req-1");
    }
  });
});
