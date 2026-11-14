import { describe, expect, test } from "bun:test";
import {
  ARTIFACT_PADDING,
  FRAME_GAP,
  layoutPlan,
  measureNode,
  packArtifacts,
} from "./layout";
import type { DiagramPlan } from "./plan";

function plan(
  nodes: readonly {
    id: string;
    label: string;
    kind?: DiagramPlan["nodes"][number]["kind"];
  }[],
  edges: DiagramPlan["edges"] = [],
): DiagramPlan {
  // Most tests do not care about the shape, so a plain card is the default.
  return {
    title: "Board",
    nodes: nodes.map((node) => ({ kind: "service" as const, ...node })),
    edges,
  };
}

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

describe("measureNode", () => {
  test("grows with the label but stays within bounds", () => {
    expect(measureNode("A").width).toBe(140);
    expect(measureNode("x".repeat(400)).width).toBe(280);
  });

  test("gets taller when the label has to wrap", () => {
    const short = measureNode("Orders");
    const long = measureNode("Checkout, payments, refunds and settlement");

    expect(long.height).toBeGreaterThan(short.height);
  });
});

describe("layoutPlan", () => {
  const chain = plan(
    [
      { id: "a", label: "Storefront", kind: "service" },
      { id: "b", label: "Checkout", kind: "service" },
      { id: "c", label: "Orders", kind: "store" },
    ],
    [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ],
  );

  test("puts each dependency below the thing it depends on", () => {
    const byId = new Map(layoutPlan(chain).nodes.map((node) => [node.id, node]));

    expect(byId.get("a")!.y).toBeLessThan(byId.get("b")!.y);
    expect(byId.get("b")!.y).toBeLessThan(byId.get("c")!.y);
  });

  test("never overlaps two boxes", () => {
    const { nodes } = layoutPlan(
      plan(
        [
          { id: "a", label: "Web", kind: "service" },
          { id: "b", label: "Mobile", kind: "service" },
          { id: "c", label: "API", kind: "service" },
          { id: "d", label: "Queue", kind: "queue" },
        ],
        [
          { from: "a", to: "c" },
          { from: "b", to: "c" },
          { from: "c", to: "d" },
        ],
      ),
    );

    for (const [index, left] of nodes.entries()) {
      for (const right of nodes.slice(index + 1)) {
        expect(overlaps(left, right)).toBe(false);
      }
    }
  });

  test("is the same on every run", () => {
    expect(layoutPlan(chain)).toEqual(layoutPlan(chain));
  });

  test("contains every box inside the artifact it reports", () => {
    const result = layoutPlan(chain);

    for (const node of result.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(ARTIFACT_PADDING);
      expect(node.y).toBeGreaterThanOrEqual(ARTIFACT_PADDING);
      expect(node.x + node.width).toBeLessThanOrEqual(result.width);
      expect(node.y + node.height).toBeLessThanOrEqual(result.height);
    }
  });

  test("survives a cycle without dragging every node to the bottom", () => {
    // a → b → a. Breaking the back-edge keeps both on the first two ranks
    // instead of the loop inflating ranks on every pass.
    const result = layoutPlan(
      plan(
        [
          { id: "a", label: "A", kind: "service" },
          { id: "b", label: "B", kind: "service" },
          { id: "c", label: "C", kind: "service" },
        ],
        [
          { from: "a", to: "b" },
          { from: "b", to: "a" },
          { from: "b", to: "c" },
        ],
      ),
    );

    const byId = new Map(result.nodes.map((node) => [node.id, node]));
    expect(byId.get("a")!.y).toBeLessThan(byId.get("b")!.y);
    expect(byId.get("b")!.y).toBeLessThan(byId.get("c")!.y);
  });

  test("keeps an isolated node rather than losing it", () => {
    const result = layoutPlan(
      plan([
        { id: "a", label: "A", kind: "service" },
        { id: "lonely", label: "Lonely", kind: "note" },
      ]),
    );

    expect(result.nodes).toHaveLength(2);
  });
});

describe("packArtifacts", () => {
  const one = layoutPlan(plan([{ id: "a", label: "A", kind: "service" }]));
  const two = layoutPlan(plan([{ id: "b", label: "B", kind: "service" }]));

  function overlaps(
    a: { x: number; y: number; layout: { width: number; height: number } },
    b: { x: number; y: number; layout: { width: number; height: number } },
  ): boolean {
    return (
      a.x < b.x + b.layout.width &&
      b.x < a.x + a.layout.width &&
      a.y < b.y + b.layout.height &&
      b.y < a.y + a.layout.height
    );
  }

  test("lays the first artifact at the origin of the packed area", () => {
    const packed = packArtifacts([one]);

    expect(packed.artifacts[0]!.x).toBe(0);
    expect(packed.artifacts[0]!.y).toBe(0);
    expect(packed.width).toBe(one.width);
    expect(packed.height).toBe(one.height);
  });

  test("puts artifacts side by side, a gap apart", () => {
    const packed = packArtifacts([one, two]);

    expect(packed.artifacts[1]!.x).toBe(one.width + FRAME_GAP);
    expect(packed.artifacts[1]!.y).toBe(0);
    expect(packed.width).toBe(one.width + FRAME_GAP + two.width);
  });

  test("wraps to a new shelf when the row is full", () => {
    const packed = packArtifacts([one, two], { maxWidth: one.width * 2 });

    expect(packed.artifacts[1]!.x).toBe(0);
    expect(packed.artifacts[1]!.y).toBe(one.height + FRAME_GAP);
    expect(packed.height).toBe(one.height * 2 + FRAME_GAP);
  });

  test("never overlaps two regions", () => {
    const packed = packArtifacts([one, two, one, two], { maxWidth: one.width * 2 });

    for (const [index, left] of packed.artifacts.entries()) {
      for (const right of packed.artifacts.slice(index + 1)) {
        expect(overlaps(left, right)).toBe(false);
      }
    }
  });

  test("is the same on every run", () => {
    expect(packArtifacts([one, two])).toEqual(packArtifacts([one, two]));
  });
});

describe("edge routing", () => {
  type Point = { x: number; y: number };

  function segments(points: readonly Point[]): { from: Point; to: Point }[] {
    return points.slice(1).map((to, index) => ({ from: points[index]!, to }));
  }

  /** Whether a segment passes through a box's interior, borders excluded. */
  function crosses(
    route: readonly Point[],
    node: { x: number; y: number; width: number; height: number },
  ): boolean {
    const inner = {
      left: node.x + 0.5,
      right: node.x + node.width - 0.5,
      top: node.y + 0.5,
      bottom: node.y + node.height - 0.5,
    };

    return segments(route).some(({ from, to }) => {
      if (from.y === to.y) {
        return (
          from.y > inner.top &&
          from.y < inner.bottom &&
          Math.max(from.x, to.x) > inner.left &&
          Math.min(from.x, to.x) < inner.right
        );
      }
      return (
        from.x > inner.left &&
        from.x < inner.right &&
        Math.max(from.y, to.y) > inner.top &&
        Math.min(from.y, to.y) < inner.bottom
      );
    });
  }

  function edgeOf(layout: ReturnType<typeof layoutPlan>, from: string, to: string) {
    const edge = layout.edges.find(
      (entry) => entry.from === from && entry.to === to,
    );
    if (!edge) throw new Error(`no edge ${from} -> ${to}`);
    return edge;
  }

  function byId(layout: ReturnType<typeof layoutPlan>) {
    return new Map(layout.nodes.map((node) => [node.id, node]));
  }

  test("makes every segment horizontal or vertical", () => {
    const layout = layoutPlan(
      plan(
        [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
          { id: "c", label: "C" },
          { id: "d", label: "D" },
        ],
        [
          { from: "a", to: "b" },
          { from: "a", to: "c" },
          { from: "b", to: "d" },
          { from: "c", to: "d" },
          { from: "d", to: "a" },
        ],
      ),
    );

    for (const edge of layout.edges) {
      for (const { from, to } of segments(edge.points)) {
        expect(from.x === to.x || from.y === to.y).toBe(true);
      }
    }
  });

  test("drops straight when the target sits directly below", () => {
    const layout = layoutPlan(
      plan(
        [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
        ],
        [{ from: "a", to: "b" }],
      ),
    );

    const route = edgeOf(layout, "a", "b").points;
    expect(route).toHaveLength(2);
    expect(route[0]!.x).toBe(route[1]!.x);
  });

  test("elbows through the gap when the target is beside, not under", () => {
    const layout = layoutPlan(
      plan(
        [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
          { id: "c", label: "C" },
        ],
        [
          { from: "a", to: "b" },
          { from: "a", to: "c" },
        ],
      ),
    );

    const nodes = byId(layout);
    const route = edgeOf(layout, "a", "b").points;

    expect(route).toHaveLength(4);
    // One turn, in the empty band between the two ranks.
    expect(route[1]!.y).toBe(route[2]!.y);
    expect(route[0]!.x).toBe(route[1]!.x);
    expect(route[2]!.x).toBe(route[3]!.x);
    expect(route[1]!.y).toBeGreaterThan(
      nodes.get("a")!.y + nodes.get("a")!.height,
    );
    expect(route[1]!.y).toBeLessThan(nodes.get("b")!.y);
  });

  test("takes a back-edge around the boxes, not through them", () => {
    const layout = layoutPlan(
      plan(
        [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
        ],
        [
          { from: "a", to: "b" },
          { from: "b", to: "a" },
        ],
      ),
    );

    const nodes = byId(layout);
    const route = edgeOf(layout, "b", "a").points;
    const right = Math.max(
      nodes.get("a")!.x + nodes.get("a")!.width,
      nodes.get("b")!.x + nodes.get("b")!.width,
    );

    expect(route.length).toBeGreaterThan(2);
    for (const node of layout.nodes) expect(crosses(route, node)).toBe(false);
    // It leaves to the right of both boxes and comes back.
    expect(Math.max(...route.map((point) => point.x))).toBeGreaterThan(right);
  });

  test("routes a rank-skipping edge around the rank in between", () => {
    const layout = layoutPlan(
      plan(
        [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
          { id: "c", label: "C" },
        ],
        [
          { from: "a", to: "b" },
          { from: "b", to: "c" },
          { from: "a", to: "c" },
        ],
      ),
    );

    const route = edgeOf(layout, "a", "c").points;

    expect(route.length).toBeGreaterThan(4);
    for (const node of layout.nodes) {
      if (node.id === "a" || node.id === "c") continue;
      expect(crosses(route, node)).toBe(false);
    }
  });

  test("loops a self transition out of its box and back", () => {
    const layout = layoutPlan(
      plan([{ id: "s", label: "Idle", kind: "state" }], [
        { from: "s", to: "s", label: "retry" },
      ]),
    );

    const node = byId(layout).get("s")!;
    const route = edgeOf(layout, "s", "s").points;

    expect(route).toHaveLength(4);
    expect(route[0]!.x).toBe(node.x + node.width);
    expect(route[route.length - 1]!.x).toBe(node.x + node.width);
    expect(route[0]!.y).not.toBe(route[route.length - 1]!.y);
    expect(Math.max(...route.map((point) => point.x))).toBeGreaterThan(
      node.x + node.width,
    );
  });

  test("keeps every arrow inside the artifact, channel and all", () => {
    const layout = layoutPlan(
      plan(
        [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
          { id: "c", label: "C" },
          { id: "d", label: "D" },
        ],
        [
          { from: "a", to: "b" },
          { from: "a", to: "c" },
          { from: "c", to: "d" },
          { from: "d", to: "a" },
          { from: "a", to: "d" },
        ],
      ),
    );

    for (const edge of layout.edges) {
      for (const point of edge.points) {
        expect(point.x).toBeGreaterThanOrEqual(0);
        expect(point.y).toBeGreaterThanOrEqual(0);
        expect(point.x).toBeLessThanOrEqual(layout.width);
        expect(point.y).toBeLessThanOrEqual(layout.height);
      }
    }
  });
});
