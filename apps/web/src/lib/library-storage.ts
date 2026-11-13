"use client";

import type { LibraryItems } from "@excalidraw/excalidraw/types";

/**
 * The library palette, remembered per browser.
 *
 * Deliberately local, not synced and not stored on the board. A library is a
 * personal set of stamps: importing a `.excalidrawlib` fills *your* palette,
 * and nobody else's board changes. Anything you take out of it is inserted as
 * ordinary scene elements, so the people you are drawing with see the result
 * without ever having the library.
 *
 * Upstream leaves persistence to the host app (`useHandleLibrary` in
 * `data/library.ts`), which is why an import in qqdraw used to live only until
 * the next reload: the canvas mounts, is handed these items, and hands back
 * every change.
 *
 * The key keeps the `qqdraw-` prefix that `preferences.ts` uses so one storage
 * listener covers every local preference.
 */

const LIBRARY_STORAGE_KEY = "qqdraw-library-v1";

type PersistedLibrary = { libraryItems: LibraryItems };

/** A stored entry: either a v2 item or the legacy shape (a bare element list),
 * which the canvas migrates on load. */
type StoredItem = LibraryItems[number] | LibraryItems[number]["elements"];

const itemElements = (item: StoredItem): readonly { id: string }[] | null => {
  const elements = Array.isArray(item)
    ? item
    : (item as LibraryItems[number])?.elements;
  return Array.isArray(elements) && elements.length ? elements : null;
};

/**
 * Two items are the same stamp when they hold the same elements in the same
 * order. Element ids survive restore; `versionNonce` does not (it is rewritten
 * for library files that predate fractional indices), which is why identity here
 * cannot include it either — the canvas dedupes imports the same way.
 */
const itemKey = (item: StoredItem): string | null => {
  const elements = itemElements(item);
  return elements ? elements.map((element) => element.id).join("\u0000") : null;
};

/**
 * Collapses a palette that already accumulated duplicates. Palettes saved before
 * imports became idempotent can hold several copies of the same stamp, and they
 * would keep showing up however many times they were imported. Entries we do not
 * recognise are left alone, in order, for the canvas to migrate.
 */
const dedupeLibraryItems = (libraryItems: LibraryItems): LibraryItems => {
  const seen = new Set<string>();
  return libraryItems.filter((item) => {
    const key = itemKey(item as StoredItem);
    if (key === null) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export function readStoredLibrary(): LibraryItems {
  try {
    const raw = window.localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw) as Partial<PersistedLibrary> | null;
    // Storage is user-writable; anything unexpected just means "empty palette".
    if (!parsed || !Array.isArray(parsed.libraryItems)) return [];

    return dedupeLibraryItems(parsed.libraryItems);
  } catch {
    // Private mode, storage disabled, or a hand-edited value: start empty.
    return [];
  }
}

export function writeStoredLibrary(libraryItems: LibraryItems): void {
  try {
    window.localStorage.setItem(
      LIBRARY_STORAGE_KEY,
      JSON.stringify({
        libraryItems: dedupeLibraryItems(libraryItems),
      } satisfies PersistedLibrary),
    );
  } catch {
    // Same as above: the palette simply doesn't survive the session.
  }
}
