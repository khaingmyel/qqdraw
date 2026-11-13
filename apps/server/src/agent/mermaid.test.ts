import { describe, expect, test } from "bun:test";
import { compileMermaid } from "./mermaid";

function compile(text: string, title = "Checkout") {
  return compileMermaid(text, { title });
}

/** Compiles or fails the test with the compiler's own message. */
function planOf(text: string, title = "Checkout") {
  const result = compile(text, title);
  if (!result.ok) throw new Error(`expected a plan, got: ${result.error}`);
  return result.plan;
}

describe("compileMermaid", () => {
  test("reads nodes, labels and edges in the order they are written", () => {
    const plan = planOf(`flowchart TD
  web[Storefront] --> api[Checkout API]
  api -->|writes| db[(Orders)]`);

    expect(plan.nodes).toEqual([
      { id: "web", label: "Storefront", kind: "service" },
      { id: "api", label: "Checkout API", kind: "service" },
      { id: "db", label: "Orders", kind: "store" },
    ]);
    expect(plan.edges).toEqual([
      { from: "web", to: "api" },
      { from: "api", to: "db", label: "writes" },
    ]);
  });

  test("maps every vertex shape to the kind that draws it", () => {
    const plan = planOf(`flowchart TD
  a[box] --> b(rounded)
  b --> c([stadium])
  c --> d((circle))
  d --> e{rhombus}
  e --> f{{hexagon}}
  f --> g[(cylinder)]
  g --> h[[subroutine]]
  h --> i[/parallelogram/]
  i --> j>asymmetric]`);

    expect(plan.nodes.map((node) => node.kind)).toEqual([
      "service",
      "step",
      "step",
      "actor",
      "decision",
      "decision",
      "store",
      "service",
      "step",
      "note",
    ]);
    expect(plan.nodes.map((node) => node.label)).toEqual([
      "box",
      "rounded",
      "stadium",
      "circle",
      "rhombus",
      "hexagon",
      "cylinder",
      "subroutine",
      "parallelogram",
      "asymmetric",
    ]);
  });

  test("reads both label forms, and drops an empty one", () => {
    const plan = planOf(`flowchart TD
  a -->|carries| b
  b -- retries --> c
  c -->| | d`);

    expect(plan.edges).toEqual([
      { from: "a", to: "b", label: "carries" },
      { from: "b", to: "c", label: "retries" },
      { from: "c", to: "d" },
    ]);
  });

  test("follows a chain in one statement", () => {
    const plan = planOf("flowchart TD\n  a --> b --> c --> d");

    expect(plan.edges).toEqual([
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "c", to: "d" },
    ]);
  });

  test("accepts the link forms a model actually writes", () => {
    const plan = planOf(`flowchart TD
  a --> b
  b --- c
  c -.-> d
  d ==> e
  e === f
  f <--> g
  g --o h
  h --x i`);

    expect(plan.edges.filter((edge) => edge.label !== undefined)).toEqual([]);
    expect(plan.edges.map((edge) => `${edge.from}${edge.to}`)).toEqual([
      "ab",
      "bc",
      "cd",
      "de",
      "ef",
      "fg",
      "gh",
      "hi",
    ]);
  });

  test("labels a node that is written bare with its own id", () => {
    const plan = planOf("flowchart TD\n  a --> b");

    expect(plan.nodes).toEqual([
      { id: "a", label: "a", kind: "service" },
      { id: "b", label: "b", kind: "service" },
    ]);
  });

  test("a bare mention does not rename a box that was spelled out", () => {
    const plan = planOf(`flowchart TD
  a[Start] --> b
  a --> c`);

    expect(plan.nodes.map((node) => [node.id, node.label])).toEqual([
      ["a", "Start"],
      ["b", "b"],
      ["c", "c"],
    ]);
  });

  test("spelling a node out twice updates it, in its first position", () => {
    const plan = planOf(`flowchart TD
  a[Start] --> b
  b --> a[Finish]`);

    expect(plan.nodes).toEqual([
      { id: "a", label: "Finish", kind: "service" },
      { id: "b", label: "b", kind: "service" },
    ]);
  });

  test("flattens the markup mermaid would have laid out", () => {
    const plan = planOf(`flowchart TD
  a[Retry<br/>with **backoff**]
  b["Quoted (label)"]`);

    expect(plan.nodes.map((node) => node.label)).toEqual([
      "Retry with backoff",
      "Quoted (label)",
    ]);
  });

  test("ignores comments, styling and directives", () => {
    const plan = planOf(`flowchart TD
%% the happy path
  a[Start] --> b[Done]
  classDef hot fill:#f00
  class a hot
  style b fill:#0f0
  click a "https://example.com"
  linkStyle 0 stroke:#f00
  direction LR`);

    expect(plan.nodes).toHaveLength(2);
    expect(plan.edges).toHaveLength(1);
    expect(plan.title).toBe("Checkout");
  });

  test("takes several statements from one line", () => {
    const plan = planOf("flowchart TD; a-->b; b-->c");

    expect(plan.edges).toHaveLength(2);
  });

  test("accepts graph LR, since the direction does not change the reading", () => {
    const plan = planOf("graph LR\n  a --> b");
    expect(plan.edges).toEqual([{ from: "a", to: "b" }]);
  });

  test("takes the title from the answer, the text, or accTitle", () => {
    const named = `---
title: Ignored
---
flowchart TD
  a --> b`;

    expect(planOf(named, "Named by the caller").title).toBe("Named by the caller");

    const fromFrontmatter = compileMermaid(`---
title: Refunds, end to end
---
flowchart TD
  a --> b`);
    expect(fromFrontmatter.ok && fromFrontmatter.plan.title).toBe(
      "Refunds, end to end",
    );

    const fromAccTitle = compileMermaid(`flowchart TD
  accTitle: Refunds, end to end
  a --> b`);
    expect(fromAccTitle.ok && fromAccTitle.plan.title).toBe(
      "Refunds, end to end",
    );
  });

  test("refuses a diagram with no title anywhere", () => {
    const result = compileMermaid("flowchart TD\n a --> b");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("title");
  });

  test("refuses what is not a flowchart, naming the first line", () => {
    for (const source of ["sequenceDiagram\n  A->>B: hi", "classDiagram\n  A <|-- B"]) {
      const result = compile(source);

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain("line 1");
        expect(result.error).toContain("flowchart TD");
      }
    }
  });

  test("refuses an empty answer, and a header with nothing under it", () => {
    expect(compile("").ok).toBe(false);

    const result = compile("flowchart TD");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("no nodes");
  });

  test("refuses subgraph and says what to draw instead", () => {
    const result = compile(`flowchart TD
  subgraph Checkout
    a --> b
  end`);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("line 2");
      expect(result.error).toContain("subgraph");
      expect(result.error).toContain("region");
    }
  });

  test("refuses & rather than guessing which arrows were meant", () => {
    const result = compile("flowchart TD\n  a & b --> c");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("&");
  });

  test("refuses an arrow that points at nothing", () => {
    const result = compile("flowchart TD\n  a -->");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('the arrow after "a"');
  });

  test("refuses words it cannot read, rather than dropping them", () => {
    const result = compile("flowchart TD\n  a --> b xyz");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('"xyz"');
  });

  test("refuses a shape that is never closed", () => {
    const result = compile("flowchart TD\n  a[Start --> b");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("never closed");
  });

  test("counts lines from the top of the answer, past the frontmatter", () => {
    const result = compile(`---
title: Checkout
---
flowchart TD
a & b --> c`);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("line 5");
  });

  test("leaves the plan's limits to parsePlan, so both paths agree", () => {
    const lines = Array.from({ length: 45 }, (_, index) => `  n${index} --> n${index + 1}`);
    const result = compile(`flowchart TD\n${lines.join("\n")}`);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("too many nodes");
  });

  test("is deterministic: the same text draws the same diagram", () => {
    const source = `flowchart TD
  a[Start] -->|go| b{OK?}
  b -- yes --> c[Done]
  b -- no --> a`;

    expect(compile(source)).toEqual(compile(source));
  });
});
