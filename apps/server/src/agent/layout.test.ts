import { describe, expect, test } from "bun:test";
import {
  ARTIFACT_PADDING,
  FRAME_GAP,
  layoutPlan,
  measureNode,
  packArtifacts,
} from "./layout";
import type { DiagramPlan } from "./plan";

function plan(nodes: DiagramPlan["nodes"], edges: DiagramPlan["edges"] = []): DiagramPlan {
  return { title: "Board", nodes, edges };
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
