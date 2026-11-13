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
