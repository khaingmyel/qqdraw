import { MAX_AGENT_NODES, MAX_AGENT_ROLE_LENGTH } from "@qqdraw/shared";
import { parseEdits, type EditAction } from "./edit.ts";
import { compileEr, looksLikeEr } from "./er.ts";
import { parseMath, type MathPlan } from "./math.ts";
import { compileMermaid } from "./mermaid.ts";
import { parsePlan, type DiagramPlan } from "./plan.ts";
import { parseScaffold, type ScaffoldPlan } from "./scaffold.ts";
import {
  compileSequence,
  looksLikeSequence,
  type SequencePlan,
} from "./sequence.ts";
import { parseSketch, type Sketch } from "./sketch.ts";
import { compileState, looksLikeState } from "./state.ts";

/**
 * How a supervisor splits one request into regions it can hand to workers.
 *
 * A region is the unit of work and the unit of space: it becomes one frame on the
 * board, one cursor, and one revert. Splitting is what makes a large request
 * finish sooner than a single serial pass and lets several cursors work at once
 * without drawing over each other.
 *
 * Like a plan, this comes off the wire and is untrusted.
 *
 * A region is answered one of four ways (flowchart, sequence, ERD, state
 * machine) and comes back as one of two shapes. A model writes Mermaid, because
 * that is the diagram language it is fluent in; a script or a stored answer
 * carries the plan a flowchart compiles to. A graph — parts ranked by connection
 * — and a sequence — messages ordered by time — are not the same shape and
 * cannot share one IR, so a region says which kind it holds and the builder
 * dispatches on it. Every dialect is read by code rather than rendered by
 * Mermaid, so no answer has to reach a browser to be validated.
 */

type RegionRole = {
  /**
   * A short slug, shown on the cursor and used to name ids: "checkout".
   *
   * Normalised in code rather than demanded from the model: a model that answers
   * "Checkout API" is not wrong about the region, only about the spelling, and
   * refusing the whole partition for that would be needlessly brittle.
   */
  role: string;
};

export type RegionPlan = RegionRole &
  (
    | {
        /** A graph of nodes and edges, laid out by rank. */
        kind: "diagram";
        plan: DiagramPlan;
      }
    | {
        /** Messages between participants, laid out by time. */
        kind: "sequence";
        plan: SequencePlan;
      }
    | {
        /** A worked calculation, set as maths rather than drawn as shapes. */
        kind: "math";
        plan: MathPlan;
      }
  );

export type Partition = { regions: RegionPlan[] };

/**
 * What a planner may answer with.
 *
 * Four modes rather than one shape, because "the architecture of Shopify",
 * "a big circle in the centre" and "a place to run a retro" are different jobs.
 * A diagram is a graph code lays out; a sketch is primitives code places; a
 * scaffold is a set of boxes code arranges. Forcing any one through another is
 * what made every answer look like a wall of boxes.
 *
 * A missing `mode` reads as `diagram`, so the stub and older answers keep
 * working.
 */
export type AgentPlan =
  | { kind: "diagram"; regions: RegionPlan[] }
  | { kind: "sketch"; sketch: Sketch }
  | { kind: "scaffold"; scaffold: ScaffoldPlan }
  | { kind: "edit"; edits: EditAction[] };

export type AgentPlanParse =
  | { ok: true; plan: AgentPlan }
  | { ok: false; error: string };

/**
 * Parses either mode, from an untrusted model answer.
 *
 * `parsePartition` and `parseSketch` stay separate: each names its own failing
 * path, which is what makes a repair turn fixable.
 */
export function parseAgentPlan(value: unknown): AgentPlanParse {
  if (!isRecord(value)) {
    return { ok: false, error: "the answer must be an object" };
  }

  // The answer is read here for the repair loop and again by the orchestrator,
  // which validates whatever a planner hands it. That is why a planner returns
  // the answer as it arrived rather than the plan it compiled to: a compiled
  // plan re-read as wire JSON would lose an entity's attribute lines and refuse
  // a state diagram's empty start mark.
  if (value.kind === "edit" || value.mode === "edit") {
    const parsed = parseEdits(value.edits);
    return parsed.ok
      ? { ok: true, plan: { kind: "edit", edits: parsed.edits } }
      : { ok: false, error: `edits: ${parsed.error}` };
  }

  if (value.kind === "sketch" || value.mode === "sketch") {
    const parsed = parseSketch(value.sketch);
    return parsed.ok
      ? { ok: true, plan: { kind: "sketch", sketch: parsed.sketch } }
      : { ok: false, error: `sketch: ${parsed.error}` };
  }

  if (value.kind === "scaffold" || value.mode === "scaffold") {
    const parsed = parseScaffold(value.scaffold);
    return parsed.ok
      ? { ok: true, plan: { kind: "scaffold", scaffold: parsed.scaffold } }
      : { ok: false, error: `scaffold: ${parsed.error}` };
  }

  const parsed = parsePartition(
    value.kind === "diagram" ? { regions: value.regions } : value,
  );
  return parsed.ok
    ? {
        ok: true,
        plan: { kind: "diagram", regions: parsed.partition.regions },
      }
    : { ok: false, error: parsed.error };
}

/**
 * The supervisor is itself a node, so workers get one fewer slot.
 */
export const MAX_PARTITION_REGIONS = MAX_AGENT_NODES - 1;

export type PartitionParse =
  | { ok: true; partition: Partition }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Turns a role into something safe to put in an element id and on a cursor.
 *
 * Deliberately lossy: the cursor has room for a word, not a sentence, and an
 * id-safe slug is what lets a region's elements be found again by prefix.
 */
export function slugRole(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_AGENT_ROLE_LENGTH)
    .replace(/-+$/g, "");
}

export function parsePartition(value: unknown): PartitionParse {
  if (!isRecord(value)) return { ok: false, error: "partition must be an object" };

  if (!Array.isArray(value.regions) || value.regions.length === 0) {
    return { ok: false, error: "regions must be a non-empty array" };
  }
  if (value.regions.length > MAX_PARTITION_REGIONS) {
    return {
      ok: false,
      error: `too many regions: ${value.regions.length} > ${MAX_PARTITION_REGIONS}`,
    };
  }

  const regions: RegionPlan[] = [];
  const seen = new Set<string>();

  for (const [index, raw] of value.regions.entries()) {
    if (!isRecord(raw)) {
      return { ok: false, error: `regions[${index}] must be an object` };
    }

    const role =
      typeof raw.role === "string" ? slugRole(raw.role) : "";
    if (role.length === 0) {
      return {
        ok: false,
        error: `regions[${index}].role must contain at least one letter or digit`,
      };
    }
    // Two regions with one slug would share ids, a frame and a cursor.
    if (seen.has(role)) {
      return {
        ok: false,
        error: `regions[${index}].role is a duplicate: ${role}`,
      };
    }
    seen.add(role);

    const compiled = readRegion(raw, index);
    if (!compiled.ok) return compiled;

    regions.push(
      compiled.kind === "sequence"
        ? { role, kind: "sequence", plan: compiled.plan }
        : compiled.kind === "math"
          ? { role, kind: "math", plan: compiled.plan }
          : { role, kind: "diagram", plan: compiled.plan },
    );
  }

  return { ok: true, partition: { regions } };
}

/**
 * Reads whatever a region was answered with.
 *
 * Mermaid wins when both are present. The prompt asks for Mermaid, so an answer
 * carrying a plan as well is a model hedging rather than a contradiction, and
 * refusing it would cost a repair turn for an answer that is already right. A
 * calculation is read the same way and in the same order: it is the odd one out
 * in every sense, so a region that offers one alongside a diagram has answered
 * the diagram's question.
 *
 * Which reader to use is decided by the text's first statement, not by a field:
 * `sequenceDiagram`, `erDiagram` and `stateDiagram-v2` are unambiguous, and
 * anything else is handed to the flowchart reader, which names its own
 * expectations when it refuses.
 */
type RegionRead =
  | { ok: true; kind: "diagram"; plan: DiagramPlan }
  | { ok: true; kind: "sequence"; plan: SequencePlan }
  | { ok: true; kind: "math"; plan: MathPlan }
  | { ok: false; error: string };

function readRegion(
  raw: Record<string, unknown>,
  index: number,
): RegionRead {
  if (raw.mermaid !== undefined) {
    if (typeof raw.mermaid !== "string") {
      return { ok: false, error: `regions[${index}].mermaid must be a string` };
    }
    if (raw.title !== undefined && typeof raw.title !== "string") {
      return { ok: false, error: `regions[${index}].title must be a string` };
    }

    // The region's title is only a preference: a diagram that names itself
    // (`accTitle`, or a `title:` header) means the answer does not have to say
    // it twice, and one that does neither is refused rather than heading a frame
    // with the role's slug.
    const options =
      typeof raw.title === "string" && raw.title.trim().length > 0
        ? { title: raw.title }
        : {};

    if (looksLikeSequence(raw.mermaid)) {
      const compiled = compileSequence(raw.mermaid, options);
      return compiled.ok
        ? { ok: true, kind: "sequence", plan: compiled.plan }
        : { ok: false, error: `regions[${index}].mermaid: ${compiled.error}` };
    }

    // An ERD is a graph, so it comes back as the same kind of plan a flowchart
    // does: a third reader upstream of one layout.
    if (looksLikeEr(raw.mermaid)) {
      const compiled = compileEr(raw.mermaid, options);
      return compiled.ok
        ? { ok: true, kind: "diagram", plan: compiled.plan }
        : { ok: false, error: `regions[${index}].mermaid: ${compiled.error}` };
    }

    // A state machine is a graph too — conditions and the events between them —
    // so it needs only a reader, and its `[*]` marks become nodes of their own.
    if (looksLikeState(raw.mermaid)) {
      const compiled = compileState(raw.mermaid, options);
      return compiled.ok
        ? { ok: true, kind: "diagram", plan: compiled.plan }
        : { ok: false, error: `regions[${index}].mermaid: ${compiled.error}` };
    }

    const compiled = compileMermaid(raw.mermaid, options);
    return compiled.ok
      ? { ok: true, kind: "diagram", plan: compiled.plan }
      : { ok: false, error: `regions[${index}].mermaid: ${compiled.error}` };
  }

  if (raw.math !== undefined) {
    // A calculation is not a diagram and not Mermaid: the model writes the
    // lines it would work out on a board, and the server sets them. The title
    // it would otherwise carry in the diagram text comes from the region.
    const parsed = parseMath(raw.math, {
      title: typeof raw.title === "string" ? raw.title : undefined,
    });
    return parsed.ok
      ? { ok: true, kind: "math", plan: parsed.plan }
      : { ok: false, error: `regions[${index}].math: ${parsed.error}` };
  }

  if (raw.plan === undefined) {
    return {
      ok: false,
      error: `regions[${index}] needs a Mermaid diagram, a calculation or a plan`,
    };
  }

  const plan = parsePlan(raw.plan);
  return plan.ok
    ? { ok: true, kind: "diagram", plan: plan.plan }
    : { ok: false, error: `regions[${index}].plan: ${plan.error}` };
}

/**
 * A fixed three-region partition, so the wave can be watched before an LLM is
 * involved at all.
 *
 * It ignores what was asked on purpose: a stub that guessed would make a broken
 * planner look like a working one.
 */
export function stubPartition(prompt: string): Partition {
  const asked = prompt.replace(/\s+/g, " ").trim();
  const headline = (asked.length > 0 ? asked : "A diagram").slice(0, 56);

  return {
    regions: [
      {
        role: "frontend",
        kind: "diagram",
        plan: {
          title: `${headline} — frontend`,
          nodes: [
            { id: "visitor", label: "Visitor", kind: "actor" },
            { id: "web", label: "Storefront", kind: "service" },
            { id: "cache", label: "Page cache", kind: "store" },
          ],
          edges: [
            { from: "visitor", to: "web" },
            { from: "web", to: "cache", label: "reads" },
          ],
        },
      },
      {
        role: "checkout",
        kind: "diagram",
        plan: {
          title: `${headline} — checkout`,
          nodes: [
            { id: "cart", label: "Cart", kind: "service" },
            { id: "payments", label: "Payments", kind: "service" },
            { id: "provider", label: "Provider", kind: "actor" },
          ],
          edges: [
            { from: "cart", to: "payments" },
            { from: "payments", to: "provider", label: "authorises" },
          ],
        },
      },
      {
        role: "data",
        kind: "diagram",
        plan: {
          title: `${headline} — data`,
          nodes: [
            { id: "orders", label: "Orders", kind: "store" },
            { id: "events", label: "Events", kind: "queue" },
            { id: "warehouse", label: "Warehouse", kind: "service" },
          ],
          edges: [
            { from: "orders", to: "events", label: "publishes" },
            { from: "events", to: "warehouse" },
          ],
        },
      },
    ],
  };
}
