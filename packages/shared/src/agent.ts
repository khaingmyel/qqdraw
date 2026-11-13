/**
 * What an agent turn leaves behind on the elements it created.
 *
 * Provenance is what makes an agent's work reversible: revert tombstones
 * exactly the elements carrying one request, and touches nothing else. It sits
 * under `qqdraw.agent` so the same element can also carry a `label` a person
 * wrote, and neither key disturbs the other.
 */
export type AgentProvenance = {
  requestId: string;
  /** Which worker of that turn drew it, so one region can be redone alone. */
  workerId: string;
  /** The person who asked, so a shared board can attribute what appeared. */
  by: string;
};

export type QqdrawAgentData = { agent?: AgentProvenance };

function customDataOf(value: unknown): unknown {
  if (!value || typeof value !== "object") return null;
  return (value as { customData?: unknown }).customData;
}

/**
 * Takes `unknown` rather than a scene shape because this reads elements off the
 * wire, where nothing is guaranteed yet.
 */
export function readAgentProvenance(value: unknown): AgentProvenance | null {
  const custom = customDataOf(value);
  if (!custom || typeof custom !== "object") return null;

  const qqdraw = (custom as { qqdraw?: unknown }).qqdraw;
  if (!qqdraw || typeof qqdraw !== "object") return null;

  const agent = (qqdraw as QqdrawAgentData).agent;
  if (!agent || typeof agent !== "object") return null;

  const { requestId, workerId, by } = agent;
  if (
    typeof requestId !== "string" ||
    typeof workerId !== "string" ||
    typeof by !== "string"
  ) {
    return null;
  }

  return { requestId, workerId, by };
}

/**
 * Whether an element belongs to a turn, optionally narrowed to one worker, so
 * reverting a single region does not clear the rest of the run.
 */
export function elementBelongsToTurn(
  element: unknown,
  requestId: string,
  workerId?: string,
): boolean {
  const provenance = readAgentProvenance(element);
  if (!provenance || provenance.requestId !== requestId) return false;
  return workerId === undefined || provenance.workerId === workerId;
}

/**
 * How long an agent's batch takes to finish appearing, in ms.
 *
 * Shared because two sides have to agree on it, and they did not. The browser
 * hands a batch to the canvas a few elements at a time, while the orchestrator
 * rests at a stop before moving its cursor on. Those were two independent
 * numbers: the drawing took 540 ms to appear, the cursor rested 100 ms and left,
 * so you could watch the cursor finish a row that was still painting.
 *
 * One window, honoured by both, is what keeps a cursor with its own work.
 */
export const AGENT_REVEAL_MS = 200;

/** How often the browser's reveal hands over the next slice. Roughly 1.5 frames. */
export const AGENT_REVEAL_STEP_MS = 45;

/**
 * How many elements to hand the canvas per tick, so a batch lands in the window.
 *
 * Spread over the window rather than fixed per tick, because batch size is not
 * the point: a single diagram node should still appear in order, while a table
 * row of eighteen cells must not take four times as long as the cursor waits.
 */
export function revealChunk(
  backlog: number,
  stepMs: number = AGENT_REVEAL_STEP_MS,
): number {
  const ticks = Math.max(1, Math.round(AGENT_REVEAL_MS / Math.max(1, stepMs)));
  return Math.max(1, Math.ceil(backlog / ticks));
}

/** How long a batch of `count` elements will take to appear, in ms. */
export function revealDurationMs(
  count: number,
  stepMs: number = AGENT_REVEAL_STEP_MS,
): number {
  if (count <= 0) return 0;
  return Math.ceil(count / revealChunk(count, stepMs)) * stepMs;
}
