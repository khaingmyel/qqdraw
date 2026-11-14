import { describe, expect, test } from "bun:test";
import { buildDiagram, type BuildOptions } from "./build";
import {
  MAX_STATE_NAME,
  MAX_STATE_NODES,
  MAX_STATE_TEXT,
  MAX_STATE_TRANSITIONS,
  compileState,
  looksLikeState,
} from "./state";
import { MARKER_SIZE, layoutPlan } from "./layout";
import { type DiagramPlan } from "./plan";

/** An order's life, which is the shape a model writes most often. */
const ORDER = `stateDiagram-v2
  [*] --> Cart
  Cart --> Paid: pays
  Paid --> Shipped: packed
  Shipped --> Delivered: arrives
  Cart --> Abandoned: gives up
  Abandoned --> [*]
  Delivered --> [*]`;

function compile(source: string, title = "An order, from cart to door"): DiagramPlan {
  const parsed = compileState(source, { title });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.plan;
}

function byId(plan: DiagramPlan) {
  return new Map(plan.nodes.map((node) => [node.id, node]));
}

const OPTIONS: BuildOptions = {
  requestId: "req-1",
  workerId: "lifecycle",
  by: "user-alice",
  originX: 100,
  originY: 50,
  now: 1_700_000_000_000,
};

const PREFIX = "req-1-lifecycle";

function build(source = ORDER) {
  return buildDiagram(layoutPlan(compile(source)), OPTIONS);
}

function find(
  elements: ReturnType<typeof build>,
  id: string,
): Record<string, unknown> {
  const found = elements.find((element) => element.id === id);
  if (!found) throw new Error(`no element ${id}`);
  return found as Record<string, unknown>;
}

describe("looksLikeState", () => {
  test("recognises the header, indented or not", () => {
    expect(looksLikeState("stateDiagram-v2\n  [*] --> Idle")).toBe(true);
    expect(looksLikeState("  stateDiagram\n  [*] --> Idle")).toBe(true);
  });

  test("recognises a header behind frontmatter", () => {
    expect(
      looksLikeState("---\ntitle: Order\n---\nstateDiagram-v2\n  [*] --> Idle"),
    ).toBe(true);
  });

  test("leaves a flowchart, a sequence and an ERD to their readers", () => {
    expect(looksLikeState("flowchart TD\n  a --> b")).toBe(false);
    expect(looksLikeState("sequenceDiagram\n  a->>b: hi")).toBe(false);
    expect(looksLikeState("erDiagram\n  A ||--o{ B : has")).toBe(false);
  });

  test("is not fooled by prose that mentions the words", () => {
    expect(looksLikeState("draw a state diagram of an order")).toBe(false);
  });
});

describe("compileState", () => {
  test("reads the order's life as written", () => {
    const plan = compile(ORDER);
    const nodes = byId(plan);

    expect(plan.title).toBe("An order, from cart to door");
    expect([...nodes.keys()]).toEqual([
      "start-1",
      "Cart",
      "Paid",
      "Shipped",
      "Delivered",
      "Abandoned",
      "end-1",
      "end-2",
    ]);
    expect(plan.nodes.every((node) => node.kind !== "entity")).toBe(true);
  });

  test("draws a start mark as its own dot", () => {
    const nodes = byId(compile(ORDER));

    expect(nodes.get("start-1")!.kind).toBe("start");
    expect(nodes.get("start-1")!.label).toBe("");
  });

  test("gives each [*] its own dot, so three endings stay three", () => {
    const plan = compile(ORDER);
    const ends = plan.nodes.filter((node) => node.kind === "end");

    expect(ends.map((node) => node.id)).toEqual(["end-1", "end-2"]);
    // And each is the head of exactly its own transition.
    expect(plan.edges.filter((edge) => edge.to.startsWith("end-"))).toHaveLength(2);
  });

  test("keeps the event on the transition", () => {
    const plan = compile(ORDER);

    expect(plan.edges).toEqual([
      { from: "start-1", to: "Cart" },
      { from: "Cart", to: "Paid", label: "pays" },
      { from: "Paid", to: "Shipped", label: "packed" },
      { from: "Shipped", to: "Delivered", label: "arrives" },
      { from: "Cart", to: "Abandoned", label: "gives up" },
      { from: "Abandoned", to: "end-1" },
      { from: "Delivered", to: "end-2" },
    ]);
  });

  test("takes a readable name from an alias", () => {
    const plan = compile(
      'stateDiagram-v2\n  [*] --> Waiting\n  state "Waiting for payment" as Waiting\n  Waiting --> Done: clears\n  Done --> [*]',
    );

    expect(byId(plan).get("Waiting")!.label).toBe("Waiting for payment");
  });

  test("puts a description under the state's name", () => {
    const plan = compile(
      'stateDiagram-v2\n  [*] --> Waiting\n  state "Waiting for payment" as Waiting\n  Waiting : until the card clears\n  Waiting --> Done: clears\n  Done --> [*]',
    );

    expect(byId(plan).get("Waiting")!.label).toBe(
      "Waiting for payment\nuntil the card clears",
    );
  });

  test("draws <<choice>> as a diamond", () => {
    const plan = compile(
      "stateDiagram-v2\n  [*] --> Check\n  state Check <<choice>>\n  Check --> Yes: in stock\n  Check --> No: sold out\n  Yes --> [*]\n  No --> [*]",
    );

    expect(byId(plan).get("Check")!.kind).toBe("decision");
  });

  test("keeps two events on one transition as one arrow", () => {
    // Duplicate pairs would collide on the arrow id, and "either of these moves
    // you" is what the text actually says.
    const plan = compile(
      "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running: press\n  Idle --> Running: hold\n  Running --> [*]",
    );

    const forward = plan.edges.filter(
      (edge) => edge.from === "Idle" && edge.to === "Running",
    );
    expect(forward).toHaveLength(1);
    expect(forward[0]!.label).toBe("press / hold");
  });

  test("ignores direction and classDef, which do not change the drawing", () => {
    const plan = compile(
      "stateDiagram-v2\n  direction LR\n  classDef loud fill:#f00\n  [*] --> Idle\n  Idle --> [*]",
    );

    expect(plan.nodes.map((node) => node.id)).toEqual(["start-1", "Idle", "end-1"]);
  });

  test("ignores a comment", () => {
    const plan = compile(
      "stateDiagram-v2\n  %% one order's life\n  [*] --> Idle\n  Idle --> [*]",
    );

    expect(plan.nodes).toHaveLength(3);
  });

  test("takes a title from accTitle when no option is given", () => {
    const parsed = compileState(
      "stateDiagram-v2\n  accTitle: Order states\n  [*] --> Idle\n  Idle --> [*]",
    );
    expect(parsed.ok && parsed.plan.title).toBe("Order states");
  });

  test("takes a title from frontmatter", () => {
    const parsed = compileState(
      "---\ntitle: Order states\n---\nstateDiagram-v2\n  [*] --> Idle\n  Idle --> [*]",
    );
    expect(parsed.ok && parsed.plan.title).toBe("Order states");
  });

  test("lets the answer's own title win over the one in the text", () => {
    const plan = compile(
      "stateDiagram-v2\n  accTitle: Order states\n  [*] --> Idle\n  Idle --> [*]",
      "From the answer",
    );
    expect(plan.title).toBe("From the answer");
  });

  test("refuses a diagram with no title rather than inventing one", () => {
    const parsed = compileState("stateDiagram-v2\n  [*] --> Idle\n  Idle --> [*]");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("needs a title");
  });

  test("refuses a diagram with no transitions", () => {
    const parsed = compileState(
      "stateDiagram-v2\n  state Idle\n  state Running",
      { title: "T" },
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("no transitions");
  });

  test("refuses text that is too long before reading it", () => {
    const parsed = compileState("x".repeat(MAX_STATE_TEXT + 1));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("too long");
  });

  test("refuses a [*] that stands on its own", () => {
    const parsed = compileState(
      "stateDiagram-v2\n  [*] --> Idle\n  state [*]",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("line 3");
      expect(parsed.error).toContain("belongs to a transition");
    }
  });

  test("refuses a nested state, naming the line that opened it", () => {
    const parsed = compileState(
      "stateDiagram-v2\n  state Moving {\n    [*] --> Idle\n  }",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("line 2");
      expect(parsed.error).toContain("nested state");
    }
  });

  test("refuses a note rather than drawing it elsewhere", () => {
    const parsed = compileState(
      "stateDiagram-v2\n  [*] --> Idle\n  note right of Idle: waiting",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("line 3");
      expect(parsed.error).toContain("notes are not supported");
    }
  });

  test("refuses a fork, which is a bar rather than a state", () => {
    const parsed = compileState(
      "stateDiagram-v2\n  [*] --> Idle\n  state Fork <<fork>>",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('"<<fork>>" is not supported');
  });

  test("refuses a line it cannot read, quoting it and its number", () => {
    const parsed = compileState(
      "stateDiagram-v2\n  [*] --> Idle\n  what happens now",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("line 3");
      expect(parsed.error).toContain("could not read");
    }
  });

  test("refuses a state name longer than a box should carry", () => {
    const parsed = compileState(
      `stateDiagram-v2\n  [*] --> ${"a".repeat(MAX_STATE_NAME + 1)}`,
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain(`longer than ${MAX_STATE_NAME}`);
  });

  test("refuses more states than a region can hold", () => {
    const states = Array.from(
      { length: MAX_STATE_NODES + 1 },
      (_, index) => `  state S${index}`,
    ).join("\n");
    const parsed = compileState(`stateDiagram-v2\n${states}`, { title: "T" });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("too many states");
  });

  test("refuses more transitions than a region can hold", () => {
    const edges: string[] = [];
    for (let from = 0; from < 10; from++) {
      for (let to = 0; to < 10; to++) edges.push(`  A${from} --> A${to}`);
    }
    const parsed = compileState(
      `stateDiagram-v2\n${edges.join("\n")}`,
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain(
        `more than ${MAX_STATE_TRANSITIONS}`,
      );
    }
  });
});

describe("layout and draw", () => {
  test("sizes a mark as a square, not as a box around words", () => {
    const layout = layoutPlan(compile(ORDER));

    for (const id of ["start-1", "end-1", "end-2"]) {
      const mark = layout.nodes.find((node) => node.id === id)!;
      expect(mark.width).toBe(MARKER_SIZE);
      expect(mark.height).toBe(MARKER_SIZE);
    }
  });

  test("lays a cycle out without losing either end of it", () => {
    const layout = layoutPlan(
      compile(
        "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running: start\n  Running --> Idle: pause",
      ),
    );

    expect(layout.nodes.map((node) => node.id)).toContain("Idle");
    expect(layout.nodes.map((node) => node.id)).toContain("Running");
    for (const node of layout.nodes) {
      expect(node.x + node.width).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height).toBeLessThanOrEqual(layout.height);
    }
  });

  test("carries the event through layout, where it is not geometry", () => {
    const layout = layoutPlan(compile(ORDER));
    const event = layout.edges.find(
      (edge) => edge.from === "Cart" && edge.to === "Paid",
    );

    expect(event).toMatchObject({ label: "pays" });
  });

  test("draws a start as a filled dot with no words", () => {
    const elements = build();
    const dot = find(elements, `${PREFIX}-n-start-1`);

    expect(dot.type).toBe("ellipse");
    expect(dot.backgroundColor).toBe("#1e1e1e");
    expect(elements.some((element) => element.id === `${PREFIX}-t-start-1`)).toBe(
      false,
    );
  });

  test("draws an end as a ring with no words", () => {
    const elements = build();
    const ring = find(elements, `${PREFIX}-n-end-1`);

    expect(ring.type).toBe("ellipse");
    expect(ring.backgroundColor).toBe("transparent");
    expect(ring.strokeWidth).toBe(4);
    // An empty text element is not drawable, so the builder never makes one.
    expect(elements.some((element) => element.id === `${PREFIX}-t-end-1`)).toBe(
      false,
    );
  });

  test("draws a state as a rounded card carrying its name", () => {
    const elements = build();
    const shape = find(elements, `${PREFIX}-n-Cart`);
    const label = find(elements, `${PREFIX}-t-Cart`);

    expect(shape.type).toBe("rectangle");
    expect(shape.roundness).not.toBeNull();
    expect(String(label.text)).toBe("Cart");
    expect(label.containerId).toBe(`${PREFIX}-n-Cart`);
  });

  test("keeps the event on the arrow", () => {
    const elements = build();
    const label = find(elements, `${PREFIX}-e-Cart-Paid-label`);

    expect(String(label.text)).toBe("pays");
    expect(label.containerId).toBe(`${PREFIX}-e-Cart-Paid`);
  });

  test("draws each ending as its own mark, not one shared dot", () => {
    const elements = build();

    expect(elements.some((element) => element.id === `${PREFIX}-n-end-1`)).toBe(
      true,
    );
    expect(elements.some((element) => element.id === `${PREFIX}-n-end-2`)).toBe(
      true,
    );
  });

  test("is the same on every run, so a turn can be replayed", () => {
    expect(build()).toEqual(build());
  });
});
