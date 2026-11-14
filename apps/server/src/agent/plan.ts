/**
 * The plan a model may produce, and the only shape code accepts from one.
 *
 * Deliberately small and positional-free: a model is good at deciding *what*
 * belongs in a diagram and their relationships, and bad at coordinates, sizes
 * and z-order. So the plan carries meaning only — layout and geometry are
 * computed afterwards, in code, where they are testable.
 *
 * Everything here comes off the wire and is untrusted. Errors name the offending
 * path (`nodes[3].label`) so a repair pass can be told exactly what to fix.
 */

/**
 * How a node renders, and the only thing `kind` is allowed to decide.
 *
 * The list is deliberately plain rather than technical: a diagram may be a
 * software architecture, a study plan, an essay outline or a recipe, and a
 * student should not have to call a revision step a "service" to get a box.
 * Several kinds share a shape, which is fine — `kind` is a hint, and the label is
 * what a reader actually reads.
 */
export const PLAN_NODE_KINDS = [
  "service",
  "step",
  "store",
  "queue",
  "decision",
  "actor",
  "note",
  "entity",
  "state",
  "start",
  "end",
] as const;

export type PlanNodeKind = (typeof PLAN_NODE_KINDS)[number];

/**
 * Kinds drawn as a mark rather than as a labelled box.
 *
 * A start or an end is a dot: it carries no words, and sizing it like a box
 * would leave two empty cards floating in the diagram. Naming the kinds here
 * keeps that fact in one place — the layout sizes them, the builder skips their
 * label, and neither has to ask what a marker is.
 */
export const PLAN_MARKER_KINDS = ["start", "end"] as const;

export type PlanMarkerKind = (typeof PLAN_MARKER_KINDS)[number];

export function isMarkerKind(kind: PlanNodeKind): kind is PlanMarkerKind {
  return (PLAN_MARKER_KINDS as readonly string[]).includes(kind);
}

export type PlanNode = {
  /** Local to this plan; used to resolve edges, never shown. */
  id: string;
  /**
   * What a reader sees. Empty for a marker, which is a dot rather than a box.
   *
   * May contain newlines: an entity lists its attributes, one per line, and the
   * box is measured by its longest line and its line count rather than by its
   * character count.
   */
  label: string;
  kind: PlanNodeKind;
};

export type PlanEdge = {
  from: string;
  to: string;
  label?: string;
  /** A dotted relationship (`-.->`, or an ER `..`), drawn dashed rather than solid. */
  dashed?: boolean;
  /**
   * How many of each end a relationship carries, as a short phrase: "1", "0..*".
   *
   * Cardinality is meaning, not geometry — what a reader needs is "one order has
   * many lines", not where the asterisk sits — so it travels with the edge and
   * the builder decides where to put it.
   */
  fromCardinality?: string;
  toCardinality?: string;
};

export type DiagramPlan = {
  title: string;
  nodes: PlanNode[];
  edges: PlanEdge[];
};

export const MAX_PLAN_TITLE_LENGTH = 80;
export const MAX_PLAN_LABEL_LENGTH = 64;
export const MAX_PLAN_NODES = 40;
export const MAX_PLAN_EDGES = 80;

export type PlanParse =
  | { ok: true; plan: DiagramPlan }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed.length === 0 || trimmed.length > max) return null;
  return trimmed;
}

function kindOf(value: unknown): PlanNodeKind {
  // An unknown kind is a rendering hint we cannot honour, not a reason to throw
  // away a node: fall back to the plainest shape there is.
  return typeof value === "string" &&
    (PLAN_NODE_KINDS as readonly string[]).includes(value)
    ? (value as PlanNodeKind)
    : "service";
}

/**
 * Validates a plan, dropping only what cannot be drawn (a self-edge, a repeated
 * edge) and refusing anything whose meaning is unclear.
 */
export function parsePlan(value: unknown): PlanParse {
  if (!isRecord(value)) return { ok: false, error: "plan must be an object" };

  const title = text(value.title, MAX_PLAN_TITLE_LENGTH);
  if (!title) {
    return {
      ok: false,
      error: `title must be a non-empty string up to ${MAX_PLAN_TITLE_LENGTH} characters`,
    };
  }

  if (!Array.isArray(value.nodes) || value.nodes.length === 0) {
    return { ok: false, error: "nodes must be a non-empty array" };
  }
  if (value.nodes.length > MAX_PLAN_NODES) {
    return {
      ok: false,
      error: `too many nodes: ${value.nodes.length} > ${MAX_PLAN_NODES}`,
    };
  }

  const nodes: PlanNode[] = [];
  const byId = new Set<string>();

  for (const [index, raw] of value.nodes.entries()) {
    if (!isRecord(raw)) return { ok: false, error: `nodes[${index}] must be an object` };

    const id = text(raw.id, MAX_PLAN_LABEL_LENGTH);
    if (!id) return { ok: false, error: `nodes[${index}].id must be a short non-empty string` };
    if (byId.has(id)) return { ok: false, error: `nodes[${index}].id is a duplicate: ${id}` };
    byId.add(id);

    const label = text(raw.label, MAX_PLAN_LABEL_LENGTH);
    if (!label) {
      return {
        ok: false,
        error: `nodes[${index}].label must be a non-empty string up to ${MAX_PLAN_LABEL_LENGTH} characters`,
      };
    }

    nodes.push({ id, label, kind: kindOf(raw.kind) });
  }

  const edges: PlanEdge[] = [];
  const seen = new Set<string>();

  if (value.edges !== undefined && !Array.isArray(value.edges)) {
    return { ok: false, error: "edges must be an array" };
  }
  const rawEdges = (value.edges ?? []) as unknown[];
  if (rawEdges.length > MAX_PLAN_EDGES) {
    return { ok: false, error: `too many edges: ${rawEdges.length} > ${MAX_PLAN_EDGES}` };
  }

  for (const [index, raw] of rawEdges.entries()) {
    if (!isRecord(raw)) return { ok: false, error: `edges[${index}] must be an object` };

    const from = text(raw.from, MAX_PLAN_LABEL_LENGTH);
    const to = text(raw.to, MAX_PLAN_LABEL_LENGTH);
    if (!from || !to) {
      return { ok: false, error: `edges[${index}] needs from and to` };
    }
    if (!byId.has(from)) {
      return { ok: false, error: `edges[${index}].from names an unknown node: ${from}` };
    }
    if (!byId.has(to)) {
      return { ok: false, error: `edges[${index}].to names an unknown node: ${to}` };
    }

    // A loop and a repeated pair both draw as noise; neither carries meaning a
    // reader could act on, so they are dropped rather than refused.
    if (from === to) continue;
    const key = `${from}>${to}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const label = raw.label === undefined ? undefined : text(raw.label, MAX_PLAN_LABEL_LENGTH);
    if (raw.label !== undefined && !label) {
      return {
        ok: false,
        error: `edges[${index}].label must be a non-empty string up to ${MAX_PLAN_LABEL_LENGTH} characters`,
      };
    }

    edges.push(label ? { from, to, label } : { from, to });
  }

  return { ok: true, plan: { title, nodes, edges } };
}
