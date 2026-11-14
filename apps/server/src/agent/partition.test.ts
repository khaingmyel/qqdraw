import { describe, expect, test } from "bun:test";
import {
  MAX_PARTITION_REGIONS,
  parseAgentPlan,
  parsePartition,
  slugRole,
  stubPartition,
} from "./partition";

function region(role: string, id = "a") {
  return {
    role,
    plan: {
      title: "Part",
      nodes: [{ id, label: id }],
      edges: [],
    },
  };
}

describe("parseAgentPlan with a scaffold", () => {
  test("reads a scaffold as its own kind", () => {
    const parsed = parseAgentPlan({
      mode: "scaffold",
      scaffold: { template: "retro", title: "Sprint 12" },
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.plan.kind).toBe("scaffold");
    if (parsed.plan.kind !== "scaffold") return;
    expect(parsed.plan.scaffold.template).toBe("retro");
    expect(parsed.plan.scaffold.title).toBe("Sprint 12");
  });

  test("accepts a scaffold with no content, which is the blank contract", () => {
    const parsed = parseAgentPlan({
      mode: "scaffold",
      scaffold: { template: "kanban" },
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.plan.kind).toBe("scaffold");
  });

  test("names the scaffold path when it cannot be read", () => {
    const parsed = parseAgentPlan({
      mode: "scaffold",
      scaffold: { template: "gantt" },
    });

    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    // The prefix is what tells a repair turn which part of the answer to fix.
    expect(parsed.error.startsWith("scaffold: ")).toBe(true);
  });

  test("does not fall through to another mode", () => {
    // `kind` is read as well as `mode`, and a scaffold must not be taken for the
    // diagram whose parser happens to accept anything.
    const parsed = parseAgentPlan({
      kind: "scaffold",
      scaffold: { template: "mindmap" },
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.plan.kind).toBe("scaffold");
  });
});

describe("slugRole", () => {
  test("turns a phrase into something an id can carry", () => {
    expect(slugRole("Checkout API")).toBe("checkout-api");
    expect(slugRole("  data / storage  ")).toBe("data-storage");
  });

  test("keeps a role short enough for a cursor label", () => {
    expect(slugRole("a".repeat(200)).length).toBeLessThanOrEqual(32);
  });

  test("does not leave a trailing dash after truncating", () => {
    const slug = slugRole(`${"a".repeat(31)} rest`);
    expect(slug.endsWith("-")).toBe(false);
  });

  test("gives nothing back for something with no letters or digits", () => {
    expect(slugRole("—")).toBe("");
  });
});

describe("parsePartition", () => {
  test("accepts a well-formed partition", () => {
    const result = parsePartition({
      regions: [region("frontend"), region("checkout", "b")],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.partition.regions.map((entry) => entry.role)).toEqual([
      "frontend",
      "checkout",
    ]);

    const second = result.partition.regions[1]!;
    expect(second.kind).toBe("diagram");
    if (second.kind === "diagram") {
      expect(second.plan.nodes[0]!.label).toBe("b");
    }
  });

  test("normalises a role rather than refusing the region", () => {
    const result = parsePartition({ regions: [region("Checkout API")] });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.partition.regions[0]!.role).toBe("checkout-api");
  });

  test("refuses two regions that slug to the same id", () => {
    const result = parsePartition({
      regions: [region("Checkout API", "a"), region("checkout-api", "b")],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("duplicate");
  });

  test("names the offending region when its plan is bad", () => {
    const result = parsePartition({
      regions: [
        region("frontend"),
        { role: "bad", plan: { title: "X", nodes: [], edges: [] } },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("regions[1].plan");
  });

  test("compiles a region answered as a Mermaid flowchart", () => {
    const result = parsePartition({
      regions: [
        {
          role: "checkout",
          title: "Checkout, end to end",
          mermaid:
            "flowchart TD\n  web[Storefront] --> api[Checkout API]\n  api -->|writes| db[(Orders)]",
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const region = result.partition.regions[0]!;
    expect(region.kind).toBe("diagram");
    if (region.kind !== "diagram") return;

    const plan = region.plan;
    expect(plan.title).toBe("Checkout, end to end");
    expect(plan.nodes.map((node) => node.label)).toEqual([
      "Storefront",
      "Checkout API",
      "Orders",
    ]);
    expect(plan.edges).toEqual([
      { from: "web", to: "api" },
      { from: "api", to: "db", label: "writes" },
    ]);
  });

  test("compiles a region answered as a Mermaid sequence diagram", () => {
    const result = parsePartition({
      regions: [
        {
          role: "handshake",
          title: "Login handshake",
          mermaid:
            "sequenceDiagram\n  autonumber\n  actor User\n  participant API\n  User->>+API: POST /login\n  API-->>-User: 200 OK",
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const region = result.partition.regions[0]!;
    expect(region.kind).toBe("sequence");
    if (region.kind !== "sequence") return;

    expect(region.plan.title).toBe("Login handshake");
    expect(region.plan.participants.map((entry) => entry.label)).toEqual([
      "User",
      "API",
    ]);
    expect(region.plan.items).toHaveLength(2);
  });

  test("accepts a flowchart and a sequence in one partition", () => {
    const result = parsePartition({
      regions: [
        { role: "flow", title: "Checkout", mermaid: "flowchart TD\n  a --> b" },
        {
          role: "handshake",
          title: "Login",
          mermaid: "sequenceDiagram\n  a->>b: hi",
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.partition.regions.map((entry) => entry.kind)).toEqual([
      "diagram",
      "sequence",
    ]);
  });

  test("names the region and the line when a sequence will not read", () => {
    const result = parsePartition({
      regions: [
        {
          role: "handshake",
          title: "Login",
          mermaid: "sequenceDiagram\n  alt Maybe\n    a->>b: hi",
        },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("regions[0].mermaid");
      expect(result.error).toContain("line 2");
    }
  });

  test("compiles a region answered as a Mermaid entity-relationship diagram", () => {
    const result = parsePartition({
      regions: [
        {
          role: "schema",
          title: "Shop, in tables",
          mermaid:
            "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  CUSTOMER {\n    string id PK\n  }",
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const region = result.partition.regions[0]!;
    // An ERD is a graph, so it arrives as a diagram and needs no builder of its own.
    expect(region.kind).toBe("diagram");
    if (region.kind !== "diagram") return;

    expect(region.plan.nodes.map((node) => node.kind)).toEqual([
      "entity",
      "entity",
    ]);
    expect(region.plan.edges[0]).toMatchObject({
      label: "places",
      toCardinality: "0..*",
    });
  });

  test("names the region and the line when an ER diagram will not read", () => {
    const result = parsePartition({
      regions: [
        { role: "schema", title: "Shop", mermaid: "erDiagram\n  CUSTOMER {" },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("regions[0].mermaid");
      expect(result.error).toContain("line 2");
    }
  });

  test("compiles a region answered as a Mermaid state diagram", () => {
    const result = parsePartition({
      regions: [
        {
          role: "lifecycle",
          title: "An order, from cart to door",
          mermaid:
            "stateDiagram-v2\n  [*] --> Cart\n  Cart --> Paid: pays\n  Paid --> [*]",
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const region = result.partition.regions[0]!;
    // A state machine is a graph, so it arrives as a diagram.
    expect(region.kind).toBe("diagram");
    if (region.kind !== "diagram") return;

    expect(region.plan.nodes.map((node) => node.kind)).toEqual([
      "start",
      "state",
      "state",
      "end",
    ]);
    expect(region.plan.edges[0]).toEqual({ from: "start-1", to: "Cart" });
    expect(region.plan.edges[1]).toEqual({
      from: "Cart",
      to: "Paid",
      label: "pays",
    });
  });

  test("names the region and the line when a state diagram will not read", () => {
    const result = parsePartition({
      regions: [
        {
          role: "lifecycle",
          title: "Order",
          mermaid: "stateDiagram-v2\n  state Moving {",
        },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("regions[0].mermaid");
      expect(result.error).toContain("line 2");
    }
  });

  test("accepts both answers in one partition", () => {
    const result = parsePartition({
      regions: [
        region("frontend"),
        {
          role: "checkout",
          title: "Checkout",
          mermaid: "flowchart TD\n  a --> b",
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.partition.regions.map((entry) => entry.role)).toEqual([
        "frontend",
        "checkout",
      ]);
    }
  });

  test("takes a region's title from the flowchart when the answer omits one", () => {
    const result = parsePartition({
      regions: [
        { role: "checkout", mermaid: "flowchart TD\n  accTitle: Refunds\n  a --> b" },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.partition.regions[0]!.plan.title).toBe("Refunds");
    }
  });

  test("names the region and the line when a flowchart will not read", () => {
    const result = parsePartition({
      regions: [
        region("frontend"),
        { role: "checkout", title: "Checkout", mermaid: "flowchart TD\n  a -->" },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("regions[1].mermaid");
      expect(result.error).toContain("line 2");
    }
  });

  test("refuses a region with neither a flowchart nor a plan", () => {
    const result = parsePartition({ regions: [{ role: "checkout" }] });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("regions[0]");
  });

  test("refuses a flowchart that is not a string", () => {
    const result = parsePartition({
      regions: [{ role: "checkout", mermaid: 7 }],
    });

    expect(result.ok).toBe(false);
  });

  test("refuses an empty partition", () => {
    expect(parsePartition({ regions: [] }).ok).toBe(false);
  });

  test("refuses more regions than there are agent slots", () => {
    const regions = Array.from({ length: MAX_PARTITION_REGIONS + 1 }, (_, index) =>
      region(`r${index}`, `n${index}`),
    );

    const result = parsePartition({ regions });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("too many regions");
  });

  test("refuses a role that leaves nothing to name the region with", () => {
    expect(parsePartition({ regions: [region("—")] }).ok).toBe(false);
  });
});

describe("parsePartition with a calculation", () => {
  test("accepts a region answered as a worked calculation", () => {
    const result = parsePartition({
      regions: [
        {
          role: "solution",
          title: "Solving 2x + 3 = 11",
          math: {
            steps: [
              { tex: "2x = 8", note: "subtract 3 from both sides" },
              { tex: "x = 4", note: "divide both sides by 2" },
            ],
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const region = result.partition.regions[0]!;
    expect(region.kind).toBe("math");
    if (region.kind !== "math") return;

    expect(region.plan.title).toBe("Solving 2x + 3 = 11");
    expect(region.plan.steps).toHaveLength(2);
    expect(region.plan.steps[1]!.tex).toBe("x = 4");
  });

  test("takes the title from the region when the calculation has none", () => {
    const result = parsePartition({
      regions: [
        { role: "solution", title: "Solving", math: { steps: [{ tex: "x = 4" }] } },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const region = result.partition.regions[0]!;
    if (region.kind !== "math") throw new Error("expected a calculation");
    expect(region.plan.title).toBe("Solving");
  });

  /**
   * An answer carrying both is malformed rather than ambiguous, and the choice
   * has to be deterministic. Diagrams win because that is what a region was
   * asked for; a calculation is the fallback for a request that has no picture.
   */
  test("prefers the diagram when a region carries both", () => {
    const result = parsePartition({
      regions: [
        {
          role: "both",
          title: "Both",
          mermaid: "flowchart TD\n  a[One] --> b[Two]",
          math: { steps: [{ tex: "x = 4" }] },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.partition.regions[0]!.kind).toBe("diagram");
  });

  test("names the region and the line when a calculation will not set", () => {
    const result = parsePartition({
      regions: [
        {
          role: "solution",
          title: "Solving",
          math: { steps: [{ tex: "x = 4" }, { tex: "\\left( x" }] },
        },
      ],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.error).toContain("regions[0].math");
    expect(result.error).toContain("steps[1].tex");
  });

  test("refuses a region that is neither a diagram, a calculation nor a plan", () => {
    const result = parsePartition({ regions: [{ role: "empty", title: "Empty" }] });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("calculation");
  });
});

describe("stubPartition", () => {
  test("produces a partition the parser accepts", () => {
    expect(parsePartition(stubPartition("the architecture of Shopify")).ok).toBe(
      true,
    );
  });

  test("names its frames after what was asked", () => {
    const partition = stubPartition("Shopify");
    expect(partition.regions[0]!.plan.title).toContain("Shopify");
  });

  test("is the same on every run", () => {
    expect(stubPartition("Shopify")).toEqual(stubPartition("Shopify"));
  });
});
