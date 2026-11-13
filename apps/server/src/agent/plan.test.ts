import { describe, expect, test } from "bun:test";
import { MAX_PLAN_NODES, parsePlan } from "./plan";

function plan(overrides: Record<string, unknown> = {}) {
  return {
    title: "Checkout, end to end",
    nodes: [
      { id: "web", label: "Storefront" },
      { id: "api", label: "Checkout API" },
      { id: "db", label: "Orders", kind: "store" },
    ],
    edges: [
      { from: "web", to: "api" },
      { from: "api", to: "db", label: "writes" },
    ],
    ...overrides,
  };
}

describe("parsePlan", () => {
  test("accepts a well-formed plan", () => {
    const result = parsePlan(plan());

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plan.title).toBe("Checkout, end to end");
    expect(result.plan.nodes.map((node) => node.id)).toEqual(["web", "api", "db"]);
    expect(result.plan.edges).toEqual([
      { from: "web", to: "api" },
      { from: "api", to: "db", label: "writes" },
    ]);
  });

  test("defaults an unknown kind instead of dropping the node", () => {
    const result = parsePlan(plan({ nodes: [{ id: "a", label: "A", kind: "spaceship" }], edges: [] }));

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.plan.nodes[0]!.kind).toBe("service");
  });

  test("collapses whitespace in labels, because they are drawn in a box", () => {
    const result = parsePlan(plan({ nodes: [{ id: "a", label: "  Checkout   API " }], edges: [] }));

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.plan.nodes[0]!.label).toBe("Checkout API");
  });

  test("accepts the plain kinds a non-technical request needs", () => {
    const result = parsePlan(
      plan({
        nodes: [
          { id: "a", label: "Draft the outline", kind: "step" },
          { id: "b", label: "Enough sources?", kind: "decision" },
          { id: "c", label: "Hand in", kind: "step" },
        ],
        edges: [
          { from: "a", to: "b" },
          { from: "b", to: "c" },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.plan.nodes.map((node) => node.kind)).toEqual([
        "step",
        "decision",
        "step",
      ]);
    }
  });

  test("names the offending path, so a repair pass can be told what to fix", () => {
    const result = parsePlan(plan({ nodes: [{ id: "a", label: "A" }, { id: "b" }], edges: [] }));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("nodes[1].label");
  });

  test("refuses a missing or blank title", () => {
    for (const title of ["", "   ", undefined, 7]) {
      expect(parsePlan(plan({ title })).ok).toBe(false);
    }
  });

  test("refuses an empty scene", () => {
    expect(parsePlan(plan({ nodes: [] })).ok).toBe(false);
  });

  test("refuses duplicate node ids", () => {
    const result = parsePlan(
      plan({
        nodes: [
          { id: "a", label: "A" },
          { id: "a", label: "B" },
        ],
        edges: [],
      }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("duplicate");
  });

  test("refuses an edge that names a node it does not have", () => {
    const result = parsePlan(plan({ edges: [{ from: "web", to: "nowhere" }] }));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("unknown node");
  });

  test("drops a self-edge and a repeated edge, which draw as noise", () => {
    const result = parsePlan(
      plan({
        edges: [
          { from: "web", to: "web" },
          { from: "web", to: "api" },
          { from: "web", to: "api" },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.plan.edges).toEqual([{ from: "web", to: "api" }]);
  });

  test("refuses more nodes than a diagram is allowed to have", () => {
    const nodes = Array.from({ length: MAX_PLAN_NODES + 1 }, (_, index) => ({
      id: `n${index}`,
      label: `Node ${index}`,
    }));

    const result = parsePlan(plan({ nodes, edges: [] }));
    expect(result.ok).toBe(false);
  });

  test("accepts a plan with no edges at all", () => {
    const result = parsePlan(plan({ edges: undefined, nodes: [{ id: "a", label: "A" }] }));

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.plan.edges).toEqual([]);
  });
});
