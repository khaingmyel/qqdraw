import { describe, expect, test } from "bun:test";
import { readAgentProvenance, type SceneElement } from "@qqdraw/shared";
import {
  editCandidates,
  inventoryText,
  MAX_EDITS,
  parseEdits,
  resolveEdits,
  type EditAction,
} from "./edit";
import { fillColour, strokeColour } from "./sketch";
import { LocalOrchestrator, type AgentBoard } from "./run";

const OPTIONS = {
  requestId: "req-1",
  by: "user-alice",
  now: 1_700_000_000_000,
};

/** A 900×600 window in the middle of a scene. */
const VIEWPORT = { x: 1000, y: 600, width: 900, height: 600 };

function element(id: string, patch: Record<string, unknown> = {}): SceneElement {
  return {
    id,
    type: "rectangle",
    version: 1,
    versionNonce: 1,
    x: 1000,
    y: 600,
    width: 200,
    height: 100,
    ...patch,
  } as SceneElement;
}

/**
 * A box with a label inside it and an arrow leaving it.
 *
 * Bound labels and arrows are the two things that must move and die with their
 * container: a model that edits the box alone would leave the words behind.
 */
function fixture(): SceneElement[] {
  return [
    element("box", { strokeColor: "#1e1e1e", backgroundColor: "transparent" }),
    element("label", {
      type: "text",
      containerId: "box",
      text: "Cart",
      originalText: "Cart",
      width: 180,
      height: 20,
      strokeColor: "#1e1e1e",
    }),
    element("pay", { x: 1600 }),
    element("arrow", {
      type: "arrow",
      x: 1200,
      width: 400,
      startBinding: { elementId: "box" },
      endBinding: { elementId: "pay" },
    }),
    element("gone", { isDeleted: true }),
  ];
}

function parsed(value: unknown): EditAction[] {
  const result = parseEdits(value);
  if (!result.ok) throw new Error(result.error);
  return result.edits;
}

function resolved(
  edits: unknown,
  options: Partial<Parameters<typeof resolveEdits>[1]> = {},
) {
  const elements = options.elements ?? fixture();
  const candidates = editCandidates(elements, options.candidates ? [] : []);
  return resolveEdits(parsed(edits), {
    candidates,
    elements,
    ...OPTIONS,
    viewport: VIEWPORT,
    ...options,
  });
}

function find(elements: readonly SceneElement[], id: string): SceneElement {
  const found = elements.find((entry) => entry.id === id);
  if (!found) throw new Error(`no element ${id}`);
  return found;
}

function centreOf(entry: SceneElement): { x: number; y: number } {
  return {
    x: Number(entry.x) + Number(entry.width) / 2,
    y: Number(entry.y) + Number(entry.height) / 2,
  };
}

describe("parseEdits", () => {
  test("accepts a move to an anchor", () => {
    const edits = parsed([{ op: "move", target: "e1", at: { anchor: "center" } }]);

    expect(edits).toEqual([
      { op: "move", target: "e1", at: { anchor: "center" } },
    ]);
  });

  test("accepts a nudge, which may be negative", () => {
    const edits = parsed([{ op: "move", target: "e1", by: { x: -0.2, y: 0.1 } }]);

    expect(edits[0]).toEqual({ op: "move", target: "e1", by: { x: -0.2, y: 0.1 } });
  });

  test("refuses a move with nowhere to go", () => {
    const result = parseEdits([{ op: "move", target: "e1" }]);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('"at" or "by"');
  });

  test("accepts a resize by scale, size or fractions", () => {
    expect(parsed([{ op: "resize", target: "e1", scale: 1.5 }])[0]).toMatchObject({
      scale: 1.5,
    });
    expect(parsed([{ op: "resize", target: "e1", size: "large" }])[0]).toMatchObject({
      size: "large",
    });
    expect(parsed([{ op: "resize", target: "e1", w: 0.5 }])[0]).toMatchObject({
      w: 0.5,
    });
  });

  test("refuses a resize with no amount", () => {
    const result = parseEdits([{ op: "resize", target: "e1" }]);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('"scale"');
  });

  test("accepts a style change and refuses an empty one", () => {
    expect(parsed([{ op: "style", target: "e1", style: { fill: "blue" } }])[0]).toEqual({
      op: "style",
      target: "e1",
      style: { fill: "blue" },
    });

    expect(parseEdits([{ op: "style", target: "e1", style: {} }]).ok).toBe(false);
  });

  test("accepts new words and delete", () => {
    expect(parsed([{ op: "text", target: "e1", text: "Store" }])[0]).toEqual({
      op: "text",
      target: "e1",
      text: "Store",
    });
    expect(parsed([{ op: "delete", target: "e1" }])[0]).toEqual({
      op: "delete",
      target: "e1",
    });
  });

  test("names the failing path when the target or op is missing", () => {
    const noTarget = parseEdits([{ op: "delete" }]);
    expect(noTarget.ok).toBe(false);
    if (!noTarget.ok) expect(noTarget.error).toContain("edits[0].target");

    const badOp = parseEdits([{ op: "rotate", target: "e1" }]);
    expect(badOp.ok).toBe(false);
    if (!badOp.ok) expect(badOp.error).toContain("edits[0].op");
  });

  test("refuses more edits than a person could have meant", () => {
    const many = Array.from({ length: MAX_EDITS + 1 }, () => ({
      op: "delete",
      target: "e1",
    }));

    expect(parseEdits(many).ok).toBe(false);
  });
});

describe("editCandidates", () => {
  test("numbers handles in board order, skipping tombstones and bound labels", () => {
    const candidates = editCandidates(fixture());

    expect(candidates.map((entry) => [entry.handle, entry.element.id])).toEqual([
      ["e1", "box"],
      ["e2", "pay"],
      ["e3", "arrow"],
    ]);
  });

  test("gives the box the words inside it, so the model can recognise it", () => {
    const [box] = editCandidates(fixture());

    expect(box!.label).toBe("Cart");
  });

  test("marks the asker's selection", () => {
    const candidates = editCandidates(fixture(), ["pay"]);

    expect(candidates.filter((entry) => entry.selected).map((entry) => entry.handle)).toEqual([
      "e2",
    ]);
  });
});

describe("inventoryText", () => {
  test("lists the selected element first, even when it is last on the board", () => {
    const text = inventoryText(editCandidates(fixture(), ["pay"]));

    expect(text.split("\n")[0]).toBe('e2  rectangle  [selected]');
    expect(text).toContain('e1  rectangle "Cart"');
  });

  test("says plainly when there is nothing to edit", () => {
    expect(inventoryText([])).toBe("(the board is empty)");
  });
});

describe("resolveEdits", () => {
  test("moves an element's centre to an anchor of the view", () => {
    const { stops } = resolved([
      { op: "move", target: "e1", at: { anchor: "center" } },
    ]);

    const box = find(stops[0]!.elements, "box");
    // Centre of the viewport, not of the scene: "centre" means what they can see.
    expect(centreOf(box)).toEqual({ x: 1450, y: 900 });
    expect(box.version).toBe(2);
  });

  test("nudges by a fraction of the view", () => {
    const { stops } = resolved([
      { op: "move", target: "e1", by: { x: -0.1, y: 0.05 } },
    ]);

    const box = find(stops[0]!.elements, "box");
    expect(centreOf(box)).toEqual({ x: 1100 - 90, y: 650 + 30 });
  });

  test("carries the bound label with the box, so the words do not lag", () => {
    const { stops } = resolved([
      { op: "move", target: "e1", at: { anchor: "center" } },
    ]);

    const label = find(stops[0]!.elements, "label");
    expect(stops[0]!.elements.map((entry) => entry.id)).toContain("label");
    expect(label.x).toBe(1000 + 350);
  });

  test("resizes around the centre, because growing from the corner looks like moving", () => {
    const { stops } = resolved([{ op: "resize", target: "e1", scale: 2 }]);

    const box = find(stops[0]!.elements, "box");
    expect(centreOf(box)).toEqual({ x: 1100, y: 650 });
    expect([box.width, box.height]).toEqual([400, 200]);
    expect(box.version).toBe(2);
  });

  test("resizes to a size named by the same words a sketch uses", () => {
    const { stops } = resolved([{ op: "resize", target: "e1", size: "large" }]);

    const box = find(stops[0]!.elements, "box");
    expect(box.width).toBeCloseTo(0.36 * VIEWPORT.width);
    expect(box.height).toBeCloseTo(0.36 * Math.min(VIEWPORT.width, VIEWPORT.height));
  });

  test("a circle stays a circle when resized by a size", () => {
    const elements = [element("dot", { type: "ellipse", width: 100, height: 100 })];
    const { stops } = resolved([{ op: "resize", target: "e1", size: "large" }], {
      elements,
    });

    const dot = find(stops[0]!.elements, "dot");
    expect(dot.width).toBe(dot.height);
  });

  test("fills a shape by colour name, never by hex", () => {
    const { stops } = resolved([
      { op: "style", target: "e1", style: { fill: "blue" } },
    ]);

    expect(find(stops[0]!.elements, "box").backgroundColor).toBe(fillColour("blue"));
  });

  test("a stroke change reaches the label, which would otherwise vanish into the fill", () => {
    const { stops } = resolved([
      { op: "style", target: "e1", style: { stroke: "blue" } },
    ]);

    const labelled = stops[0]!.elements.filter(
      (entry) => entry.strokeColor !== undefined,
    );
    // The edge of the box and the words inside it, and the words keep the colour
    // they already had apart from that one field.
    expect(find(stops[0]!.elements, "box").strokeColor).toBe(strokeColour("blue"));
    expect(find(stops[0]!.elements, "label").strokeColor).toBe(strokeColour("blue"));
    expect(labelled.length).toBeGreaterThanOrEqual(2);
  });

  test("rewrites the words inside a shape", () => {
    const { stops } = resolved([{ op: "text", target: "e1", text: "Store" }]);

    const label = find(stops[0]!.elements, "label");
    expect(label.text).toBe("Store");
    expect(label.originalText).toBe("Store");
  });

  test("rewrites a bare text element", () => {
    const elements = [element("words", { type: "text", text: "hello" })];
    const { stops } = resolved([{ op: "text", target: "e1", text: "goodbye" }], {
      elements,
    });

    expect(find(stops[0]!.elements, "words").text).toBe("goodbye");
  });

  test("refuses to rewrite text on something that has none", () => {
    const { stops, skipped } = resolved([{ op: "text", target: "e2", text: "x" }]);

    expect(stops).toHaveLength(0);
    expect(skipped[0]).toContain("no text");
  });

  test("deletes a shape, its label and the arrow that depended on it", () => {
    const { stops } = resolved([{ op: "delete", target: "e1" }]);

    const dead = stops[0]!.elements.map((entry) => entry.id).sort();
    expect(dead).toEqual(["arrow", "box", "label"]);
    expect(stops[0]!.elements.every((entry) => entry.isDeleted === true)).toBe(true);
  });

  test("skips a handle that is not on the board, and says so", () => {
    const { stops, skipped } = resolved([{ op: "delete", target: "e99" }]);

    expect(stops).toHaveLength(0);
    expect(skipped[0]).toContain("e99");
  });

  test("composes, so a later edit sees an earlier one's result", () => {
    const { stops } = resolved([
      { op: "move", target: "e1", at: { anchor: "center" } },
      { op: "style", target: "e1", style: { fill: "blue" } },
    ]);

    expect(stops).toHaveLength(2);
    const moved = centreOf(find(stops[0]!.elements, "box"));
    const styled = find(stops[1]!.elements, "box");
    expect(centreOf(styled)).toEqual(moved);
    expect(styled.backgroundColor).toBe(fillColour("blue"));
    expect(styled.version).toBe(3);
  });

  test("does not stamp provenance, so undoing a turn cannot bury the asker's own work", () => {
    const { stops } = resolved([
      { op: "move", target: "e1", by: { x: 0.1 } },
    ]);

    for (const entry of stops[0]!.elements) {
      expect(readAgentProvenance(entry)).toBeNull();
    }
  });
});

describe("an edit turn", () => {
  test("moves an existing element instead of drawing a second one", async () => {
    const elements = fixture();
    const batches: { from: string; elements: SceneElement[] }[] = [];
    const seats: { id: string; name: string | null }[] = [];

    const board: AgentBoard = {
      seat({ id, name }) {
        seats.push({ id, name });
      },
      move() {},
      unseat() {},
      add(batch, from) {
        batches.push({ from, elements: batch });
      },
      publish() {},
      elements: () => elements,
    };

    const result = await new LocalOrchestrator({
      timings: { staggerMs: 0, cursorStepMs: 0, cursorSpeed: 600, settleMs: 0, packWidth: 4_000 },
      now: () => OPTIONS.now,
      sleep: async () => {},
    }).run({
      board,
      planner: {
        partition: async () => ({
          mode: "edit",
          edits: [{ op: "move", target: "e1", at: { anchor: "center" } }],
        }),
      },
      prompt: "move the cart to the middle",
      by: OPTIONS.by,
      requestId: "req-1",
      viewport: VIEWPORT,
      selection: ["pay"],
    });

    expect(result.state).toBe("done");
    expect(result.regions).toBe(1);

    // One cursor, named for what it is doing, and no supervisor: an edit reserves
    // no space, so there is no frame for a lead to hold.
    expect(seats.map((seat) => seat.name)).toEqual(["editing"]);

    const added = batches.flatMap((batch) => batch.elements);
    expect(added.map((entry) => entry.id)).toEqual(["box", "label"]);
    expect(added.every((entry) => entry.type !== "frame")).toBe(true);

    const box = find(added, "box");
    expect(box.version).toBe(2);
    expect(centreOf(box)).toEqual({ x: 1450, y: 900 });
  });

  test("tells the planner what is on the board, with the selection marked", async () => {
    const elements = fixture();
    let sawInventory: string | undefined;

    const board: AgentBoard = {
      seat() {},
      move() {},
      unseat() {},
      add() {},
      publish() {},
      elements: () => elements,
    };

    await new LocalOrchestrator({
      timings: { staggerMs: 0, cursorStepMs: 0, cursorSpeed: 600, settleMs: 0, packWidth: 4_000 },
      now: () => OPTIONS.now,
      sleep: async () => {},
    }).run({
      board,
      planner: {
        partition: async ({ boardInventory }) => {
          sawInventory = boardInventory;
          return { mode: "edit", edits: [{ op: "move", target: "e2", by: { x: 0.1 } }] };
        },
      },
      prompt: "move it right",
      by: OPTIONS.by,
      requestId: "req-1",
      viewport: VIEWPORT,
      selection: ["pay"],
    });

    expect(sawInventory).toContain("[selected]");
    expect(sawInventory).toContain("e2  rectangle  [selected]");
  });

  test("fails with the handles it could not find when the board is empty", async () => {
    const board: AgentBoard = {
      seat() {},
      move() {},
      unseat() {},
      add() {},
      publish() {},
      elements: () => [],
    };

    const result = await new LocalOrchestrator({
      timings: { staggerMs: 0, cursorStepMs: 0, cursorSpeed: 600, settleMs: 0, packWidth: 4_000 },
      now: () => OPTIONS.now,
      sleep: async () => {},
    }).run({
      board,
      planner: {
        partition: async () => ({
          mode: "edit",
          edits: [{ op: "delete", target: "e1" }],
        }),
      },
      prompt: "delete it",
      by: OPTIONS.by,
      requestId: "req-1",
      viewport: VIEWPORT,
    });

    expect(result.state).toBe("failed");
    expect(result.reason).toContain("e1");
  });
});
