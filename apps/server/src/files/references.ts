import type { SceneElement } from "@qqdraw/shared";

/**
 * The file ids a scene still needs.
 *
 * A stored file is only useful while a live element points at its bytes, so
 * this set is what the reconcile pass keeps. A tombstone contributes nothing:
 * it is a deletion that has already won, and those bytes will never be drawn
 * again.
 */
export function referencedFileIds(
  elements: readonly SceneElement[],
): Set<string> {
  const ids = new Set<string>();

  for (const element of elements) {
    if (element.isDeleted === true) continue;

    // Only an image carries a file, and the field is untyped on SceneElement
    // because the server keeps just the fields reconciliation needs.
    const fileId = element.fileId;
    if (typeof fileId === "string" && fileId !== "") ids.add(fileId);
  }

  return ids;
}
