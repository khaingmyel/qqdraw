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

export function readStoredLibrary(): LibraryItems {
  try {
    const raw = window.localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw) as Partial<PersistedLibrary> | null;
    // Storage is user-writable; anything unexpected just means "empty palette".
    if (!parsed || !Array.isArray(parsed.libraryItems)) return [];

    return parsed.libraryItems;
  } catch {
    // Private mode, storage disabled, or a hand-edited value: start empty.
    return [];
  }
}

export function writeStoredLibrary(libraryItems: LibraryItems): void {
  try {
    window.localStorage.setItem(
      LIBRARY_STORAGE_KEY,
      JSON.stringify({ libraryItems } satisfies PersistedLibrary),
    );
  } catch {
    // Same as above: the palette simply doesn't survive the session.
  }
}
