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

  test("reads boundaries and the boxes inside them", () => {
    const result = parsePlan(
      plan({
        nodes: [
          { id: "api", label: "Orders API", group: "subnet" },
          { id: "user", label: "Customer" },
        ],
        edges: [{ from: "user", to: "api" }],
        groups: [
          { id: "vpc", label: "VPC" },
          { id: "subnet", label: "Private subnet", parent: "vpc" },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plan.groups).toEqual([
      { id: "vpc", label: "VPC", parent: null },
      { id: "subnet", label: "Private subnet", parent: "vpc" },
    ]);
    expect(result.plan.nodes.map((node) => [node.id, node.group])).toEqual([
      ["api", "subnet"],
      ["user", undefined],
    ]);
  });

  test("leaves the groups key off a plan that has none", () => {
    // The key is absent rather than empty so a diagram that is not about where
    // things run is byte-for-byte the plan it was before boundaries existed.
    const result = parsePlan(plan());

    expect(result.ok).toBe(true);
    if (result.ok) expect("groups" in result.plan).toBe(false);
  });

  test("accepts a group written before the one it sits in", () => {
    const result = parsePlan(
      plan({
        nodes: [{ id: "api", label: "API", group: "subnet" }],
        edges: [],
        groups: [
          { id: "subnet", label: "Subnet", parent: "vpc" },
          { id: "vpc", label: "VPC" },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.plan.groups?.[0]!.parent).toBe("vpc");
  });

  test("refuses a boundary around nothing, or around itself", () => {
    const unknown = parsePlan(
      plan({ groups: [{ id: "vpc", label: "VPC", parent: "nowhere" }] }),
    );
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error).toContain("unknown group");

    const loop = parsePlan(
      plan({
        nodes: [{ id: "a", label: "A", group: "one" }],
        edges: [],
        groups: [
          { id: "one", label: "One", parent: "two" },
          { id: "two", label: "Two", parent: "one" },
        ],
      }),
    );
    expect(loop.ok).toBe(false);
    if (!loop.ok) expect(loop.error).toContain("inside itself");
  });

  test("refuses a node in a boundary nobody declared", () => {
    const result = parsePlan(
      plan({ nodes: [{ id: "a", label: "A", group: "vpc" }], edges: [] }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("nodes[0].group");
  });

  test("refuses a boundary nested deeper than a diagram can read", () => {
    const result = parsePlan(
      plan({
        nodes: [{ id: "a", label: "A", group: "four" }],
        edges: [],
        groups: [
          { id: "one", label: "One" },
          { id: "two", label: "Two", parent: "one" },
          { id: "three", label: "Three", parent: "two" },
          { id: "four", label: "Four", parent: "three" },
          { id: "five", label: "Five", parent: "four" },
        ],
      }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("nests deeper");
  });
});
