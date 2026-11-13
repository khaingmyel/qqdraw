import { elementBelongsToTurn, type SceneElement } from "@qqdraw/shared";

/**
 * Taking back one agent turn.
 *
 * Every element an agent draws carries the request that produced it, so a turn
 * can be undone exactly: the supervisor's frame, the workers' nodes, the labels
 * bound into them, and nothing else. That is why this is a filter rather than a
 * heuristic — "everything near where the agent worked" would take a person's
 * work with it, and a table is drawn on top of whatever was already there.
 *
 * The result is tombstones, which travel as ordinary element updates. So a
 * revert needs no second write path, no lock, and reaches everyone the way any
 * other edit does. The elements were never the agent's to own: the *turn* was,
 * and it is the turn that is being withdrawn.
 */
export function revertTurn(
  elements: readonly SceneElement[],
  requestId: string,
  now: number = Date.now(),
): SceneElement[] {
  return elements
    .filter(
      (element) =>
        element.isDeleted !== true && elementBelongsToTurn(element, requestId),
    )
    .map((element) => {
      const version = (Number(element.version) || 0) + 1;

      return {
        ...element,
        isDeleted: true,
        version,
        // Deterministic, so two people undoing the same turn send the same
        // message rather than two tombstones the merge has to arbitrate.
        versionNonce: hash(`${element.id}:${version}:${requestId}`),
        updated: now,
      };
    });
}

/** FNV-1a, the same shape the rest of the agent code uses for nonces. */
function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}
