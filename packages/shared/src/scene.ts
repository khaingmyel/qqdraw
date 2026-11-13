/**
 * Structural element type. The server never needs the full Excalidraw element
 * type — only the fields that drive last-write-wins reconciliation.
 */
export type SceneElement = {
  id: string;
  type: string;
  version: number;
  versionNonce: number;
  index?: string | null;
  isDeleted?: boolean;
} & Record<string, unknown>;

export type SceneFile = {
  id: string;
  mimeType: string;
  dataURL: string;
  created: number;
  version?: number;
};

export type ElementSignature = `${number}:${number}`;

export function elementSignature(element: {
  version: number;
  versionNonce: number;
}): ElementSignature {
  return `${element.version}:${element.versionNonce}`;
}

/**
 * Mirrors Excalidraw's own `reconcileElements` rule: highest `version` wins,
 * ties are broken by the *lowest* `versionNonce`. Returns a positive number
 * when `a` is newer than `b`.
 */
export function compareElementVersions(
  a: Pick<SceneElement, "version" | "versionNonce">,
  b: Pick<SceneElement, "version" | "versionNonce">,
): number {
  if (a.version !== b.version) return a.version - b.version;
  return b.versionNonce - a.versionNonce;
}

/**
 * Applies a patch to an authoritative element map and reports both outcomes:
 * the elements that won (to broadcast to everyone else) and the authoritative
 * versions that beat an incoming element (to send back to the author, so their
 * optimistic local edit converges instead of silently diverging).
 */
export type MergeResult = {
  accepted: SceneElement[];
  rejected: SceneElement[];
};

export function mergeElements(
  state: Map<string, SceneElement>,
  incoming: readonly SceneElement[],
): MergeResult {
  const accepted: SceneElement[] = [];
  const rejected: SceneElement[] = [];

  for (const element of incoming) {
    const existing = state.get(element.id);

    if (!existing || compareElementVersions(element, existing) > 0) {
      state.set(element.id, element);
      accepted.push(element);
      continue;
    }

    if (elementSignature(existing) !== elementSignature(element)) {
      rejected.push(existing);
    }
  }

  return { accepted, rejected };
}

/**
 * Fractional indices are lexicographically sortable by design, which is what
 * Excalidraw uses to order elements (and z-order) in a scene.
 */
export function sortByFractionalIndex(
  elements: readonly SceneElement[],
): SceneElement[] {
  return elements.slice().sort((a, b) => {
    const aIndex = a.index;
    const bIndex = b.index;
    if (aIndex === bIndex) return 0;
    if (aIndex == null) return 1;
    if (bIndex == null) return -1;
    return aIndex < bIndex ? -1 : 1;
  });
}
