import { describe, expect, test } from "bun:test";
import { buildDiagram, type BuildOptions } from "./build";
import {
  MAX_ER_ATTRIBUTES,
  MAX_ER_ENTITIES,
  MAX_ER_TEXT,
  compileEr,
  looksLikeEr,
} from "./er";
import { layoutPlan } from "./layout";
import { type DiagramPlan } from "./plan";

/** The shop schema, which is the shape a model writes most often. */
const SHOP = `erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ LINE-ITEM : contains
  CUSTOMER {
    string id PK
    string email
  }
  ORDER {
    string id PK
    date placed
  }`;

function compile(source: string, title = "Shop, in tables"): DiagramPlan {
  const parsed = compileEr(source, { title });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.plan;
}

function byId(plan: DiagramPlan) {
  return new Map(plan.nodes.map((node) => [node.id, node]));
}

const OPTIONS: BuildOptions = {
  requestId: "req-1",
  workerId: "schema",
  by: "user-alice",
  originX: 100,
  originY: 50,
  now: 1_700_000_000_000,
};

const PREFIX = "req-1-schema";

function build(source = SHOP) {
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

describe("looksLikeEr", () => {
  test("recognises the header, indented or not", () => {
    expect(looksLikeEr("erDiagram\n  A ||--o{ B : has")).toBe(true);
    expect(looksLikeEr("  erDiagram\n  A ||--o{ B : has")).toBe(true);
  });

  test("recognises a header behind frontmatter", () => {
    expect(
      looksLikeEr("---\ntitle: Shop\n---\nerDiagram\n  A ||--o{ B : has"),
    ).toBe(true);
  });

  test("leaves a flowchart and a sequence to their readers", () => {
    expect(looksLikeEr("flowchart TD\n  a --> b")).toBe(false);
    expect(looksLikeEr("sequenceDiagram\n  a->>b: hi")).toBe(false);
  });
});

describe("compileEr", () => {
  test("reads the shop schema as written", () => {
    const plan = compile(SHOP);
    const nodes = byId(plan);

    expect(plan.title).toBe("Shop, in tables");
    expect([...nodes.keys()]).toEqual(["CUSTOMER", "ORDER", "LINE-ITEM"]);
    expect(plan.nodes.every((node) => node.kind === "entity")).toBe(true);
  });

  test("puts an entity's name above its attributes", () => {
    const customer = byId(compile(SHOP)).get("CUSTOMER")!;
    // The blank line stands in for the rule Mermaid draws.
    expect(customer.label).toBe("CUSTOMER\n\nstring id PK\nstring email");
  });

  test("creates an entity named only by a relationship", () => {
    const lineItem = byId(compile(SHOP)).get("LINE-ITEM")!;
    expect(lineItem.label).toBe("LINE-ITEM");
  });

  test("keeps the relationship's words and both cardinalities", () => {
    expect(compile(SHOP).edges).toEqual([
      {
        from: "CUSTOMER",
        to: "ORDER",
        label: "places",
        fromCardinality: "1",
        toCardinality: "0..*",
      },
      {
        from: "ORDER",
        to: "LINE-ITEM",
        label: "contains",
        fromCardinality: "1",
        toCardinality: "1..*",
      },
    ]);
  });

  test("reads all four cardinalities, mirrored as Mermaid mirrors them", () => {
    const plan = compile(
      [
        "erDiagram",
        "  A ||--o{ B : one-to-many",
        "  B }o..|| C : many-to-one",
        "  C }|..o| D : many-to-optional",
        "  D |o--|{ E : optional-to-many",
      ].join("\n"),
    );

    expect(
      plan.edges.map((edge) => [edge.fromCardinality, edge.toCardinality]),
    ).toEqual([
      ["1", "0..*"],
      ["0..*", "1"],
      ["1..*", "0..1"],
      ["0..1", "1..*"],
    ]);
  });

  test("draws a non-identifying relationship dashed, and an identifying one solid", () => {
    const plan = compile(
      "erDiagram\n  A ||--o{ B : owns\n  B }o..o{ C : may join",
    );

    expect(plan.edges[0]!.dashed).toBeUndefined();
    expect(plan.edges[1]!.dashed).toBe(true);
  });

  test("keeps a quoted name, which is how a name with spaces is written", () => {
    const plan = compile(
      'erDiagram\n  "ORDER ITEM" ||--o{ LINE : holds',
    );

    expect(plan.nodes.map((node) => node.id)).toEqual([
      "ORDER ITEM",
      "LINE",
    ]);
  });

  test("gives an entity readable words through an alias", () => {
    const plan = compile("erDiagram\n  p[Person] ||--o{ ORDER : places");
    expect(byId(plan).get("p")!.label).toBe("Person");
  });

  test("upgrades a bare id when a later line writes an alias", () => {
    const plan = compile(
      "erDiagram\n  p ||--o{ ORDER : places\n  p[Person] {\n    string name\n  }",
    );

    expect(byId(plan).get("p")!.label).toBe("Person\n\nstring name");
  });

  test("keeps the keys a reader scans for and drops a quoted comment", () => {
    const plan = compile(
      'erDiagram\n  CUSTOMER {\n    string id PK, FK\n    string email "the one they read"\n  }\n  CUSTOMER ||--o{ ORDER : places',
    );

    expect(byId(plan).get("CUSTOMER")!.label).toBe(
      "CUSTOMER\n\nstring id PK FK\nstring email",
    );
  });

  test("takes a title from accTitle when no option is given", () => {
    const parsed = compileEr("erDiagram\n  accTitle: Refunds\n  A ||--o{ B : has");
    expect(parsed.ok && parsed.plan.title).toBe("Refunds");
  });

  test("takes a title from frontmatter", () => {
    const parsed = compileEr(
      "---\ntitle: Shop\n---\nerDiagram\n  A ||--o{ B : has",
    );
    expect(parsed.ok && parsed.plan.title).toBe("Shop");
  });

  test("lets the answer's own title win over the one in the text", () => {
    const plan = compile(
      "erDiagram\n  accTitle: Refunds\n  A ||--o{ B : has",
      "From the answer",
    );
    expect(plan.title).toBe("From the answer");
  });

  test("refuses a diagram with no title rather than inventing one", () => {
    const parsed = compileEr("erDiagram\n  A ||--o{ B : has");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("needs a title");
  });

  test("refuses a diagram with nothing in it", () => {
    const parsed = compileEr("erDiagram", { title: "T" });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("no entities");
  });

  test("refuses text that is too long before reading it", () => {
    const parsed = compileEr("x".repeat(MAX_ER_TEXT + 1));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("too long");
  });

  test("refuses an attribute block left open, naming the line that opened it", () => {
    const parsed = compileEr(
      "erDiagram\n  CUSTOMER {\n    string id",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("line 2");
      expect(parsed.error).toContain("never closed");
    }
  });

  test("refuses a brace that closes nothing", () => {
    const parsed = compileEr("erDiagram\n  A ||--o{ B : has\n  }", {
      title: "T",
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("line 3");
  });

  test("refuses a block written on one line rather than guessing at it", () => {
    const parsed = compileEr("erDiagram\n  CUSTOMER { string id }", {
      title: "T",
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("own line");
  });

  test("refuses a relationship with no words after the colon", () => {
    const parsed = compileEr("erDiagram\n  A ||--o{ B", { title: "T" });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("line 2");
      expect(parsed.error).toContain("as a relationship");
    }
  });

  test("refuses an attribute that is not a type and a name", () => {
    const parsed = compileEr("erDiagram\n  A {\n    name\n  }", { title: "T" });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain('write "type name"');
  });

  test("refuses a name that is two words", () => {
    const parsed = compileEr("erDiagram\n  ORDER ITEM ||--o{ LINE : has", {
      title: "T",
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("quote a name with spaces");
  });

  test("refuses more attributes than a box should carry", () => {
    const attributes = Array.from(
      { length: MAX_ER_ATTRIBUTES + 1 },
      (_, index) => `    string a${index}`,
    ).join("\n");
    const parsed = compileEr(
      `erDiagram\n  CUSTOMER {\n${attributes}\n  }`,
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("more than");
  });

  test("refuses more entities than a region can hold", () => {
    const entities = Array.from(
      { length: MAX_ER_ENTITIES + 1 },
      (_, index) => `  E${index}`,
    ).join("\n");
    const parsed = compileEr(`erDiagram\n${entities}`, { title: "T" });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("too many entities");
  });
});

describe("layout and draw", () => {
  test("sizes an entity by its longest line, not its character count", () => {
    const plain = layoutPlan(compile("erDiagram\n  A ||--o{ B : has"));
    const detailed = layoutPlan(
      compile("erDiagram\n  A ||--o{ B : has\n  A {\n    string id\n    string email\n  }"),
    );

    const a = (plan: typeof plain) => plan.nodes.find((node) => node.id === "A")!;

    // The attribute list makes the box taller, and no wider than its longest line.
    expect(a(detailed).height).toBeGreaterThan(a(plain).height);
    expect(a(detailed).width).toBeGreaterThanOrEqual(a(plain).width);
  });

  test("lays the entities out and keeps them inside the artifact", () => {
    const layout = layoutPlan(compile(SHOP));

    expect(layout.nodes).toHaveLength(3);
    for (const node of layout.nodes) {
      expect(node.x + node.width).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height).toBeLessThanOrEqual(layout.height);
    }
  });

  test("carries cardinality through layout, where it is not geometry", () => {
    const layout = layoutPlan(compile(SHOP));

    expect(layout.edges[0]).toMatchObject({
      fromCardinality: "1",
      toCardinality: "0..*",
    });
  });

  test("draws an entity as a rectangle with its fields left-aligned", () => {
    const elements = build();
    const shape = find(elements, `${PREFIX}-n-CUSTOMER`);
    const label = find(elements, `${PREFIX}-t-CUSTOMER`);

    expect(shape.type).toBe("rectangle");
    expect(label.textAlign).toBe("left");
    expect(String(label.text)).toContain("string id PK");
    expect(label.containerId).toBe(`${PREFIX}-n-CUSTOMER`);
  });

  test("draws a relationship's cardinality at each end", () => {
    const elements = build();
    const arrow = find(elements, `${PREFIX}-e-CUSTOMER-ORDER`);

    expect(String(find(elements, `${PREFIX}-e-CUSTOMER-ORDER-from`).text)).toBe("1");
    expect(String(find(elements, `${PREFIX}-e-CUSTOMER-ORDER-to`).text)).toBe("0..*");
    expect(find(elements, `${PREFIX}-e-CUSTOMER-ORDER-from`).containerId).toBeNull();
    expect(arrow.endArrowhead).toBe("arrow");
  });

  test("draws a solid relationship solid and a dashed one dashed", () => {
    const elements = build(
      "erDiagram\n  A ||--o{ B : owns\n  B }o..o{ C : may join",
    );

    expect(find(elements, `${PREFIX}-e-A-B`).strokeStyle).toBe("solid");
    expect(find(elements, `${PREFIX}-e-B-C`).strokeStyle).toBe("dashed");
  });

  test("keeps the relationship's words on the arrow", () => {
    const elements = build();
    const label = find(elements, `${PREFIX}-e-CUSTOMER-ORDER-label`);

    expect(String(label.text)).toBe("places");
    expect(label.containerId).toBe(`${PREFIX}-e-CUSTOMER-ORDER`);
  });

  test("is the same on every run, so a turn can be replayed", () => {
    expect(build()).toEqual(build());
  });
});
