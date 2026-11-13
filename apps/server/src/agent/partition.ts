import { MAX_AGENT_NODES, MAX_AGENT_ROLE_LENGTH } from "@qqdraw/shared";
import { parseEdits, type EditAction } from "./edit.ts";
import { parsePlan, type DiagramPlan } from "./plan.ts";
import { parseSketch, type Sketch } from "./sketch.ts";

/**
 * How a supervisor splits one request into regions it can hand to workers.
 *
 * A region is the unit of work and the unit of space: it becomes one frame on the
 * board, one cursor, and one revert. Splitting is what makes a large request
 * finish sooner than a single serial pass and lets several cursors work at once
 * without drawing over each other.
 *
 * Like a plan, this comes off the wire and is untrusted.
 */

export type RegionPlan = {
  /**
   * A short slug, shown on the cursor and used to name ids: "checkout".
   *
   * Normalised in code rather than demanded from the model: a model that answers
   * "Checkout API" is not wrong about the region, only about the spelling, and
   * refusing the whole partition for that would be needlessly brittle.
   */
  role: string;
  plan: DiagramPlan;
};

export type Partition = { regions: RegionPlan[] };

/**
 * What a planner may answer with.
 *
 * Two modes rather than one shape, because "the architecture of Shopify" and
 * "a big circle in the centre" are different jobs. A diagram is a graph code
 * lays out; a sketch is primitives code places. Forcing the second through the
 * first is what made every answer look like a wall of boxes.
 *
 * A missing `mode` reads as `diagram`, so the stub and older answers keep
 * working.
 */
export type AgentPlan =
  | { kind: "diagram"; regions: RegionPlan[] }
  | { kind: "sketch"; sketch: Sketch }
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

  // Already-validated plans are re-validated rather than trusted: the model path
  // parses once and returns the plan, and the orchestrator parses what it is
  // handed. Accepting either shape is what keeps one parse from rejecting the
  // other's work.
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

    const plan = parsePlan(raw.plan);
    if (!plan.ok) {
      return { ok: false, error: `regions[${index}].plan: ${plan.error}` };
    }

    regions.push({ role, plan: plan.plan });
  }

  return { ok: true, partition: { regions } };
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
