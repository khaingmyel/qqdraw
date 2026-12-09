import {
  isLinearElement,
  normaliseLinearPoints,
  readAgentProvenance,
  rebaseLinearPoints,
  type SceneElement,
} from "@qqdraw/shared";

/**
 * Repairs the element order of agent work drawn before indices were explicit.
 *
 * Those boards were stored with a valid-looking index sequence that puts a
 * label *before* the shape it labels. Excalidraw's bound-text invariant is that
 * a bound label sorts after its container, and in development it throws on a
 * scene that breaks it — so a rejoined board could come up empty.
 *
 * The repair reorders each worker's own elements so a label follows its
 * container, then hands out that worker's existing keys in the new order. That
 * is the safe move: the keys stay with their positions, so the scene's index
 * sequence across the whole array is untouched, and only the element-to-key
 * mapping inside one worker's batch changes. Nothing outside the batch moves,
 * which is why a repair cannot collide with a person's own elements.
 *
 * Pure and testable: it takes elements and returns elements. Writing them back
 * is the script's job.
 */

export type RepairResult = {
  elements: SceneElement[];
  /** How many elements had to be rewritten. Zero means the board was clean. */
  changed: number;
};

export type IndexAudit = {
  /** Bound labels whose key does not sort after their container's. */
  brokenBindings: number;
  /** Adjacent elements whose keys are not strictly ascending. */
  outOfOrder: number;
};

/**
 * What is wrong with a scene's linear elements.
 *
 * A line is stored as an absolute origin plus offsets from it, and the canvas's
 * linear editor asserts that the first offset is `[0, 0]`: anything else logs
 * "Linear element is not normalized" when it is selected and shifts the element
 * the first time somebody edits it. Connectors written before the builders
 * rebased on the first point were stored against their bounding box instead.
 */
export type LinearAudit = {
  /** Linear elements whose first point is not the element's origin. */
  displaced: number;
  /** Linear elements whose points cannot be read as pairs at all. */
  unreadable: number;
};

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}

function indexOf(element: SceneElement): string | null {
  return typeof element.index === "string" ? element.index : null;
}

/** The id of the element this one is a label for, if it is a label at all. */
function containerIdOf(element: SceneElement): string | null {
  const value = element.containerId;
  return typeof value === "string" ? value : null;
}

/**
 * Counts what is wrong, without changing anything.
 *
 * The dry run needs the same numbers the repair would report, and a test needs
 * to say "this board is broken" before asserting the repair fixed it.
 */
export function auditSceneIndices(
  elements: readonly SceneElement[],
): IndexAudit {
  const byId = new Map(elements.map((element) => [element.id, element]));
  let brokenBindings = 0;
  let outOfOrder = 0;

  for (const [position, element] of elements.entries()) {
    if (position > 0) {
      const previous = indexOf(elements[position - 1]!);
      const current = indexOf(element);
      if (previous === null || current === null || previous >= current) {
        outOfOrder++;
      }
    }

    const containerId = containerIdOf(element);
    if (!containerId) continue;

    const container = byId.get(containerId);
    const containerIndex = container ? indexOf(container) : null;
    const textIndex = indexOf(element);
    if (containerIndex === null || textIndex === null) continue;
    if (textIndex <= containerIndex) brokenBindings++;
  }

  return { brokenBindings, outOfOrder };
}

export function repairAgentIndices(
  elements: readonly SceneElement[],
  now: number = Date.now(),
): RepairResult {
  const batches = new Map<string, number[]>();
  for (const [position, element] of elements.entries()) {
    const provenance = readAgentProvenance(element);
    if (!provenance) continue;

    const key = `${provenance.requestId}|${provenance.workerId}`;
    const positions = batches.get(key) ?? [];
    positions.push(position);
    batches.set(key, positions);
  }

  const next = [...elements];
  let changed = 0;

  for (const positions of batches.values()) {
    // Snapshot before writing: the rewrite below permutes these very slots, and
    // reading a slot that has already been filled would move the wrong element.
    const group = positions.map((position) => next[position]!);

    // If any key is missing there is nothing safe to swap, so leave the batch
    // alone: the browser assigned those, and a null means the board never
    // settled.
    if (group.some((element) => indexOf(element) === null)) continue;

    // The keys this batch owns, ascending. They are handed back out in the new
    // order, so the sequence at these positions is unchanged.
    const keys = group
      .map((element) => element.index as string)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    const ids = new Set(group.map((element) => element.id));
    // Emit in the order the batch already had, deferring a label that appears
    // before its container and dropping it in right after. Only a violating
    // label moves; everything else keeps the order the builder chose.
    const order: number[] = [];
    const emitted = new Set<string>();
    const deferred = new Map<string, number[]>();

    for (const [offset, element] of group.entries()) {
      const containerId = containerIdOf(element);
      if (
        containerId !== null &&
        ids.has(containerId) &&
        !emitted.has(containerId)
      ) {
        const waiting = deferred.get(containerId) ?? [];
        waiting.push(offset);
        deferred.set(containerId, waiting);
        continue;
      }

      order.push(offset);
      emitted.add(element.id);

      // A container is never itself a label, so this flush is one level deep.
      const waiting = deferred.get(element.id);
      if (waiting) {
        order.push(...waiting);
        for (const index of waiting) emitted.add(group[index]!.id);
        deferred.delete(element.id);
      }
    }

    // Defensive: `order` has to cover every position, or the rewrite below would
    // skip one. A container always appears in its own batch, so this is empty.
    for (const waiting of deferred.values()) order.push(...waiting);

    for (const [offset, position] of positions.entries()) {
      const element = group[order[offset]!]!;
      const index = keys[offset]!;
      const current = next[position]!;
      if (current.id === element.id && indexOf(current) === index) continue;

      next[position] = {
        ...element,
        index,
        version: (typeof element.version === "number" ? element.version : 0) + 1,
        // A fresh nonce, so the client accepts the rewrite rather than treating
        // it as a stale echo of the version it already has.
        versionNonce: hash(`${element.id}:${index}:${now}`),
        updated: now,
      };
      changed++;
    }
  }

  return { elements: next, changed };
}

/** Whether every stored point is already an `[x, y]` pair. */
function isPairShape(points: unknown): boolean {
  return Array.isArray(points) && points.every((entry) => Array.isArray(entry));
}

/**
 * Counts linear elements the canvas would refuse to edit, without changing
 * anything. The dry run prints these numbers and a test asserts them.
 */
export function auditLinearGeometry(
  elements: readonly SceneElement[],
): LinearAudit {
  let displaced = 0;
  let unreadable = 0;

  for (const element of elements) {
    // Tombstones are never drawn or selected, and rewriting them would move
    // versions for no visible reason.
    if (element.isDeleted === true) continue;
    if (!isLinearElement(element)) continue;

    const points = normaliseLinearPoints(element.points);
    if (points === null) {
      unreadable++;
      continue;
    }

    const [firstX, firstY] = points[0]!;
    if (firstX !== 0 || firstY !== 0) displaced++;
  }

  return { displaced, unreadable };
}

/**
 * Rewrites stored linear elements so the first point is the origin.
 *
 * The absolute geometry is preserved — the origin moves and every offset moves
 * with it — so this is the same line drawn in the same place; only the numbers
 * the editor insists on are different. An element that is already right is
 * returned untouched, which is what makes a second run a no-op.
 */
export function repairLinearGeometry(
  elements: readonly SceneElement[],
  now: number = Date.now(),
): RepairResult {
  const next: SceneElement[] = [];
  let changed = 0;

  for (const element of elements) {
    if (element.isDeleted === true || !isLinearElement(element)) {
      next.push(element);
      continue;
    }

    const points = normaliseLinearPoints(element.points);
    const x = Number(element.x);
    const y = Number(element.y);
    // Nothing safe to rewrite: a one-point line is not a line, and an element
    // without a finite origin cannot be moved to a new one.
    if (points === null || !Number.isFinite(x) || !Number.isFinite(y)) {
      next.push(element);
      continue;
    }

    const rebased = rebaseLinearPoints(x, y, points);
    // Pair shape is part of the repair: `{x, y}` points throw "object is not
    // iterable" in the renderer even when their numbers are already relative.
    if (rebased.x === x && rebased.y === y && isPairShape(element.points)) {
      next.push(element);
      continue;
    }

    next.push({
      ...element,
      x: rebased.x,
      y: rebased.y,
      points: rebased.points,
      version: (typeof element.version === "number" ? element.version : 0) + 1,
      // A fresh nonce, or a client treats the rewrite as a stale echo of the
      // version it already holds and keeps its own copy.
      versionNonce: hash(`${element.id}:linear:${now}`),
      updated: now,
    });
    changed++;
  }

  return { elements: next, changed };
}
