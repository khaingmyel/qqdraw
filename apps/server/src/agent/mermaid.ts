import {
  plainText,
  skipSpace,
  splitStatements,
  stripFrontmatter,
} from "./mermaid-text.ts";
import {
  parsePlan,
  type PlanEdge,
  type PlanGroup,
  type PlanNode,
  type PlanNodeKind,
  type PlanParse,
} from "./plan.ts";

/**
 * Reads a Mermaid flowchart into the diagram IR.
 *
 * Why read it rather than render it: a model writes Mermaid far more reliably
 * than it writes our plan JSON — `-->|label|` is in its training data a million
 * times over — but Mermaid cannot draw anything here. `mermaid.parse` throws
 * under Bun (`DOMPurify.addHook is not a function`), and with a DOM shim
 * installed even the official converter gets no further than `getBBox is not a
 * function`, because Mermaid measures real SVG. Even if it ran, its geometry is
 * dagre's and its palette its own, and geometry that depends on the machine
 * doing the converting would drift between two people looking at one board.
 *
 * So this file is a reader, not a renderer. It turns the text into exactly the
 * `DiagramPlan` the JSON path produces, and `layout.ts` and `build.ts` — pure,
 * deterministic and shared by every turn — do the rest. One source of geometry
 * for the whole board, and a repair pass still gets an answer it can act on.
 *
 * A subset, deliberately. Anything that cannot be honoured is refused with a
 * line number instead of being silently dropped: a repair turn can only fix what
 * it is told about.
 *
 *   flowchart TD / graph LR      accepted, though the direction is not honoured
 *                                (the rank layout is top-down — see layout.ts)
 *   A --> B    A -->|label| B    A -- label --> B    A --- B    A -.-> B
 *   A ==> B    A === B           A <--> B            A --o B     A --x B
 *   A[box] A(rounded) A([stadium]) A((circle)) A{rhombus} A{{hexagon}}
 *   A[(cylinder)] A[[subroutine]] A[/parallelogram/] A>asymmetric]
 *   subgraph id[Label] … end   a labelled boundary, nesting to any depth
 *   %% comments, ; separators, and classDef/style/class/linkStyle/click lines
 *
 * A boundary is drawn around the boxes inside it, and edges may cross one, which
 * is what makes a network architecture drawable: a request leaves a subnet and
 * arrives at another. Mermaid's own reason for `subgraph` is grouping; ours is
 * containment — where something runs — so nested boundaries nest on the board.
 *
 * Refused by name: `&` (several nodes in one statement), an `end` that closes
 * nothing, a boundary left open, and any diagram type that is not a flowchart.
 */

export type MermaidOptions = {
  /** Wins over a title written in the text: the caller names the region. */
  title?: string;
};

/**
 * A flowchart is a short answer to a question about a system; this bounds what a
 * model can send before anything is parsed. Deliberately generous — forty nodes
 * of labelled edges and the boundaries around them is well under it — because the
 * limit is about refusing a flood, not about trimming a real diagram.
 */
export const MAX_MERMAID_LENGTH = 6_000;

/**
 * The vertex syntaxes understood, and the kind each draws as.
 *
 * Mermaid's shapes are about edges and variants of a box; our kinds are about
 * what the thing *is*. So the mapping is many-to-one and lossy on purpose — a
 * rounded box, a stadium and a parallelogram are all a `step` to a reader, and
 * the label is what they actually read. Only the distinctions the builder can
 * draw (rectangle, diamond, ellipse, dashed note) survive.
 */
type Vertex =
  | "rect"
  | "rounded"
  | "stadium"
  | "circle"
  | "rhombus"
  | "hexagon"
  | "cylinder"
  | "subroutine"
  | "parallelogram"
  | "asymmetric";

const KIND_BY_VERTEX: Record<Vertex, PlanNodeKind> = {
  rect: "service",
  subroutine: "service",
  rounded: "step",
  stadium: "step",
  parallelogram: "step",
  circle: "actor",
  rhombus: "decision",
  hexagon: "decision",
  cylinder: "store",
  asymmetric: "note",
};

/**
 * Opening and closing delimiters, longest opener first so `[[` is not read as
 * `[` with a stray bracket inside the label.
 */
const VERTICES: ReadonlyArray<readonly [string, string, Vertex]> = [
  ["[[", "]]", "subroutine"],
  ["[(", ")]", "cylinder"],
  ["([", "])", "stadium"],
  ["((", "))", "circle"],
  ["{{", "}}", "hexagon"],
  ["[/", "/]", "parallelogram"],
  ["[", "]", "rect"],
  ["(", ")", "rounded"],
  ["{", "}", "rhombus"],
  [">", "]", "asymmetric"],
];

/**
 * Link forms, most specific first.
 *
 * Order is load-bearing: `-->|carries|` must be tried before `-->`, and
 * `-- carries -->` before `---`, or the label is left on the floor to be read as
 * a node. `--o` and `--x` (an arrow ending in a circle or a cross) sit before the
 * plain line for the same reason: a bare `--` would otherwise match first and
 * turn the `o` into a node of its own.
 */
const LINKS: ReadonlyArray<{ pattern: RegExp; capturesLabel?: boolean }> = [
  { pattern: /^<-->/ }, // both heads; drawn as from → to
  { pattern: /^-{2,}>\|([^|]*)\|/, capturesLabel: true },
  { pattern: /^-{2,}>/ },
  { pattern: /^-{2,}[ox]/ },
  // A dotted arrow may carry words too, and `-.->|events|` is how a cloud answer
  // says "asynchronously, carrying this" — the labelled form a boundary diagram
  // leans on hardest, so it is read before the bare `-.->` swallows the label.
  { pattern: /^-\.->\|([^|]*)\|/, capturesLabel: true },
  { pattern: /^-\.\s*(.+?)\s*\.->/, capturesLabel: true },
  { pattern: /^-\.->/ },
  { pattern: /^={2,}>\|([^|]*)\|/, capturesLabel: true },
  { pattern: /^={2,}>/ },
  { pattern: /^-{2,}\s+([^|]+?)\s+-{2,}>/, capturesLabel: true },
  { pattern: /^-{2,}\s+([^|]+?)\s+-{2,}(?!>)/, capturesLabel: true },
  { pattern: /^={2,}\s+([^|]+?)\s+={2,}>/, capturesLabel: true },
  { pattern: /^={2,}\s+([^|]+?)\s+={2,}/, capturesLabel: true },
  { pattern: /^-{2,}(?!>)/ },
  { pattern: /^={2,}/ },
];

const HEADER = /^(?:flowchart|graph)(?:\s+(?:TD|TB|BT|RL|LR))?$/i;

/** Styling and metadata: real Mermaid, nothing to draw differently. */
const IGNORED = /^(?:classDef|class|style|linkStyle|click|direction)\b/;
const ACCESSIBLE_TITLE = /^accTitle\s*:\s*(.+)$/i;

/**
 * Node ids are words. A hyphen is allowed inside one (`my-node`), but a run of
 * them at the end belongs to the arrow that follows — `a-->b` must read as node
 * `a`, not as a node called `a--`. Mermaid's lexer resolves the same clash the
 * same way, by preferring the longer arrow token.
 */
const ID = /[\p{L}\p{N}_\-.]+/uy;

/**
 * Untrusted text is untrusted: mermaid is written by a model, so a syntax
 * problem is a line to report, not a reason to crash a turn.
 */
class FlowchartError extends Error {
  constructor(
    readonly line: number,
    message: string,
  ) {
    super(message);
  }
}

type ReadNode = {
  id: string;
  label: string;
  kind: PlanNodeKind;
  /** Whether the text spelled a shape out, or merely mentioned the id. */
  explicit: boolean;
  at: number;
};

type Link = { label?: string; at: number };

type Builder = {
  nodes: PlanNode[];
  /** id → position, so a repeated definition updates in place. */
  index: Map<string, number>;
  edges: PlanEdge[];
};

/** A boundary the reader is currently inside. */
type OpenGroup = {
  id: string;
  label: string;
  line: number;
};

export function compileMermaid(
  source: string,
  options: MermaidOptions = {},
): PlanParse {
  if (source.length > MAX_MERMAID_LENGTH) {
    return {
      ok: false,
      error: `the flowchart is too long: ${source.length} > ${MAX_MERMAID_LENGTH} characters`,
    };
  }

  const front = stripFrontmatter(source);
  if (!front.ok) return front;

  const statements = splitStatements(front.body, front.lineOffset);
  if (statements.length === 0) {
    return { ok: false, error: "the diagram is empty" };
  }

  const header = statements[0]!;
  if (!HEADER.test(header.text.trim())) {
    return {
      ok: false,
      error: `line ${header.line}: a flowchart starts with "flowchart TD" or "graph LR"`,
    };
  }

  const builder: Builder = { nodes: [], index: new Map(), edges: [] };
  const groups: PlanGroup[] = [];
  const groupIds = new Set<string>();
  const open: OpenGroup[] = [];
  let accTitle: string | undefined;

  try {
    for (const statement of statements.slice(1)) {
      const text = statement.text.trim();

      if (text.startsWith("subgraph")) {
        const named = readSubgraphName(text.slice("subgraph".length));
        const id = uniqueId(named.id, groupIds);

        groups.push({ id, label: named.label, parent: open.at(-1)?.id ?? null });
        open.push({ id, label: named.label, line: statement.line });
        continue;
      }

      if (text === "end") {
        if (open.length === 0) {
          throw new FlowchartError(
            statement.line,
            '"end" closes a subgraph, and none is open',
          );
        }
        open.pop();
        continue;
      }

      const title = ACCESSIBLE_TITLE.exec(text);
      if (title) {
        accTitle = plainText(title[1]!);
        continue;
      }
      if (IGNORED.test(text)) continue;

      readStatement(text, statement.line, builder, open.at(-1)?.id);
    }

    const unclosed = open.at(-1);
    if (unclosed) {
      throw new FlowchartError(
        unclosed.line,
        `the subgraph "${unclosed.label}" is never closed`,
      );
    }
  } catch (error) {
    if (error instanceof FlowchartError) {
      return { ok: false, error: `line ${error.line}: ${error.message}` };
    }
    throw error;
  }

  const title = options.title ?? front.title ?? accTitle;
  if (!title) {
    return { ok: false, error: "the diagram needs a title" };
  }
  if (builder.nodes.length === 0) {
    return { ok: false, error: "the diagram has no nodes" };
  }

  // The last word on shape and limits stays `parsePlan`'s: same rules as the
  // JSON path, so a Mermaid answer cannot slip past a check the other one has to
  // pass. Its messages name a path (`nodes[3].label`) rather than a line, which
  // is the one thing this reader cannot improve on.
  return parsePlan({ title, nodes: builder.nodes, edges: builder.edges, groups });
}

/**
 * The id and label of a `subgraph` line.
 *
 * Mermaid accepts a bare title, an id with a bracketed label, and a quoted
 * label; all three mean the same thing to a reader, so all three are read. The
 * id is slugged because it becomes part of an element id, and the label keeps the
 * words as written, because that is what a person reads in the boundary.
 */
function readSubgraphName(rest: string): { id: string; label: string } {
  const trimmed = rest.trim();

  const quoted = /^"([^"]*)"$/.exec(trimmed);
  if (quoted) {
    const label = plainText(quoted[1]!);
    return { id: slug(label), label };
  }

  const bracketed = /^([\p{L}\p{N}_\-.]+)\s*\[(.*)\]$/u.exec(trimmed);
  if (bracketed) {
    const label = labelOf(bracketed[2]!);
    return {
      id: bracketed[1]!,
      label: label.length > 0 ? label : bracketed[1]!,
    };
  }

  const label = plainText(trimmed);
  return { id: slug(label), label };
}

/** A stable id from a title, because a boundary's id reaches an element id. */
function slug(value: string): string {
  const out = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
  return out.length > 0 ? out : "group";
}

/** Two boundaries named the same thing are two boundaries, not one. */
function uniqueId(id: string, taken: Set<string>): string {
  let candidate = id;
  let suffix = 2;
  while (taken.has(candidate)) {
    candidate = `${id}-${suffix}`;
    suffix++;
  }
  taken.add(candidate);
  return candidate;
}

/**
 * Splits one statement (`A --> B --> C`) into nodes and edges.
 */
function readStatement(
  source: string,
  line: number,
  builder: Builder,
  group: string | undefined,
): void {
  const first = readNode(source, skipSpace(source, 0), line);
  defineNode(builder, first, group);
  let current = first;

  for (;;) {
    const at = skipSpace(source, current.at);
    if (at >= source.length) return;

    if (source[at] === "&") {
      throw new FlowchartError(
        line,
        `"&" is not supported; write one arrow per line`,
      );
    }

    const link = readLink(source, at, line);
    const target = skipSpace(source, link.at);
    if (target >= source.length) {
      throw new FlowchartError(
        line,
        `the arrow after "${current.label}" points at nothing`,
      );
    }

    const next = readNode(source, target, line);
    defineNode(builder, next, group);

    builder.edges.push(
      link.label
        ? { from: current.id, to: next.id, label: link.label }
        : { from: current.id, to: next.id },
    );

    current = next;
  }
}

function readNode(source: string, at: number, line: number): ReadNode {
  ID.lastIndex = at;
  const match = ID.exec(source);
  const id = match?.[0].replace(/-+$/, "") ?? "";
  if (id.length === 0) {
    const rest = source.slice(at).trim();
    throw new FlowchartError(
      line,
      rest.length > 0
        ? `could not read "${rest}" as a node`
        : "a statement needs a node",
    );
  }

  const vertex = readVertex(source, at + id.length, line);
  const label = vertex.label ?? id;

  return {
    id,
    label,
    kind: KIND_BY_VERTEX[vertex.vertex ?? "rect"],
    explicit: vertex.vertex !== undefined,
    at: skipClass(source, vertex.at),
  };
}

/**
 * Reads the shape a node is written in, if any. A bare id — `A --> B` — has
 * none, and draws as a plain box labelled with the id, exactly as Mermaid does.
 */
function readVertex(
  source: string,
  at: number,
  line: number,
): { vertex?: Vertex; label?: string; at: number } {
  for (const [open, close, vertex] of VERTICES) {
    if (!source.startsWith(open, at)) continue;

    const from = at + open.length;
    const end = findClose(source, from, close);
    if (end < 0) {
      throw new FlowchartError(
        line,
        `the "${open}" opened in "${source.trim()}" is never closed`,
      );
    }

    return {
      vertex,
      label: labelOf(source.slice(from, end)),
      at: end + close.length,
    };
  }

  return { at };
}

/**
 * Finds the closing delimiter, ignoring one that sits inside a quoted label —
 * `A["Retry (later)"]` is a box, not a box holding `"Retry`.
 */
function findClose(source: string, from: number, close: string): number {
  let quoted = false;
  for (let i = from; i < source.length; i++) {
    const char = source[i]!;
    if (char === '"') quoted = !quoted;
    else if (!quoted && source.startsWith(close, i)) return i;
  }
  return -1;
}

/** `A[label]:::hot` — the class is a styling hint we do not draw. */
function skipClass(source: string, at: number): number {
  const classed = /^:::\s*[\p{L}\p{N}_\-,]+/u.exec(source.slice(at));
  return classed ? at + classed[0].length : at;
}

function readLink(source: string, at: number, line: number): Link {
  const rest = source.slice(at);
  for (const { pattern, capturesLabel } of LINKS) {
    const match = pattern.exec(rest);
    if (!match) continue;

    const label = capturesLabel ? plainText(match[1] ?? "") : "";
    return {
      label: label.length > 0 ? label : undefined,
      at: at + match[0].length,
    };
  }

  throw new FlowchartError(
    line,
    `could not read "${rest.trim()}" as an arrow`,
  );
}

/**
 * Records a node, keeping the first position and letting an explicit definition
 * replace an earlier one.
 *
 * Three rules, all Mermaid's own, and all invisible to a reader who never wrote
 * it twice: mentioning an id again (`A[Start] --> B`, then `A --> C`) must not
 * rename the box back to "A", spelling it out again (`A[Start]` then
 * `A[Finish]`) does update it, and a box mentioned inside two boundaries stays in
 * the first, because a thing cannot sit in two places at once. Position stays
 * with the first mention, so the draw order still follows the text.
 */
function defineNode(
  builder: Builder,
  node: ReadNode,
  group: string | undefined,
): void {
  const existing = builder.index.get(node.id);

  if (existing === undefined) {
    builder.index.set(node.id, builder.nodes.length);
    builder.nodes.push(
      group === undefined
        ? { id: node.id, label: node.label, kind: node.kind }
        : { id: node.id, label: node.label, kind: node.kind, group },
    );
    return;
  }

  if (!node.explicit) return;
  const placed = builder.nodes[existing]!;
  builder.nodes[existing] = {
    id: node.id,
    label: node.label,
    kind: node.kind,
    ...(placed.group === undefined ? {} : { group: placed.group }),
  };
}

function labelOf(raw: string): string {
  const text = raw.trim();
  const unquoted =
    text.length >= 2 && text.startsWith('"') && text.endsWith('"')
      ? text.slice(1, -1)
      : text;
  return plainText(unquoted);
}
