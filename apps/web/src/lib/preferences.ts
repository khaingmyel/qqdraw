"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * A boolean UI preference, remembered per browser.
 *
 * Deliberately not synced and not stored on the board: whether you like the
 * minimap open is a property of your screen, not of the drawing, and a board
 * should not look different to two people because of one person's layout.
 *
 * Read through `useSyncExternalStore` rather than an effect, for the same reason
 * the theme is: the server cannot know the value, so it renders the fallback and
 * React re-reads on the client after hydration, with no mismatch.
 */

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  // Keep tabs in sync: toggling the minimap in one tab updates the others.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && !event.key.startsWith("qqdraw-")) return;
    listener();
  };
  window.addEventListener("storage", onStorage);

  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function read(key: string, fallback: boolean): boolean {
  try {
    const stored = window.localStorage.getItem(key);
    return stored === null ? fallback : stored === "true";
  } catch {
    // Private mode / storage disabled: the default applies for this session.
    return fallback;
  }
}

export function useStoredFlag(
  key: string,
  fallback: boolean,
): [boolean, (value: boolean) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(key, fallback),
    () => fallback,
  );

  const update = useCallback(
    (next: boolean) => {
      try {
        window.localStorage.setItem(key, String(next));
      } catch {
        // Same as above: the session simply doesn't remember.
      }
      emit();
    },
    [key],
  );

  return [value, update];
}
