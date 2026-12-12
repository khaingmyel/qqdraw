import { afterEach, describe, expect, test } from "bun:test";
import type { LibraryItems } from "@excalidraw/excalidraw/types";
import { readStoredLibrary, writeStoredLibrary } from "./library-storage";

const KEY = "qqdraw-library-v1";

/**
 * Storage is user-writable, so a test seeds it directly with hand-built JSON
 * instead of round-tripping through the writer.
 */
type Store = Storage;

function memoryStore(initial: Record<string, string> = {}): Store {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key: string, value: string) => void map.set(key, String(value)),
    removeItem: (key: string) => void map.delete(key),
    clear: () => map.clear(),
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
    /** The raw stored string, for asserting what was written. */
    peek: (key: string) => map.get(key) ?? null,
  } as Store & { peek: (key: string) => string | null };
}

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

function installWindow(localStorage: Store): void {
  Object.defineProperty(globalThis, "window", {
    value: { localStorage },
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  if (originalWindow) {
    Object.defineProperty(globalThis, "window", originalWindow);
  } else {
    delete (globalThis as { window?: unknown }).window;
  }
});

/** A v2 library item, which is what the canvas writes today. */
const item = (...ids: string[]) => ({ elements: ids.map((id) => ({ id })) });

const asLibrary = (...items: unknown[]) => items as unknown as LibraryItems;

describe("readStoredLibrary", () => {
  test("nothing stored is an empty palette", () => {
    installWindow(memoryStore());
    expect(readStoredLibrary()).toEqual([]);
  });

  test("a stored palette is returned", () => {
    installWindow(
      memoryStore({
        [KEY]: JSON.stringify({ libraryItems: [item("a"), item("b")] }),
      }),
    );
    expect(readStoredLibrary()).toHaveLength(2);
  });

  test("duplicate stamps collapse to one on read", () => {
    installWindow(
      memoryStore({
        [KEY]: JSON.stringify({ libraryItems: [item("a"), item("a")] }),
      }),
    );
    expect(readStoredLibrary()).toHaveLength(1);
  });

  test("a legacy bare-element item and its v2 twin are the same stamp", () => {
    installWindow(
      memoryStore({
        [KEY]: JSON.stringify({
          libraryItems: [[{ id: "a" }], item("a")],
        }),
      }),
    );
    expect(readStoredLibrary()).toHaveLength(1);
  });

  test("an entry it does not recognise is kept for the canvas to migrate", () => {
    installWindow(
      memoryStore({ [KEY]: JSON.stringify({ libraryItems: [{}, item("a")] }) }),
    );
    expect(readStoredLibrary()).toHaveLength(2);
  });

  test("malformed or unexpected storage is an empty palette", () => {
    installWindow(memoryStore({ [KEY]: "{ not json" }));
    expect(readStoredLibrary()).toEqual([]);

    installWindow(memoryStore({ [KEY]: JSON.stringify({ libraryItems: 5 }) }));
    expect(readStoredLibrary()).toEqual([]);
  });

  test("a storage that throws does not break the palette", () => {
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Store;
    installWindow(throwing);
    expect(readStoredLibrary()).toEqual([]);
  });
});

describe("writeStoredLibrary", () => {
  test("a written palette reads back", () => {
    installWindow(memoryStore());
    writeStoredLibrary(asLibrary(item("a"), item("b")));
    expect(readStoredLibrary()).toHaveLength(2);
  });

  test("a write deduplicates before storing", () => {
    const store = memoryStore();
    installWindow(store);

    writeStoredLibrary(asLibrary(item("a"), item("a")));

    const raw = (store as unknown as { peek: (key: string) => string | null }).peek(KEY);
    const parsed = JSON.parse(raw as string) as { libraryItems: unknown[] };
    expect(parsed.libraryItems).toHaveLength(1);
  });

  test("a write that throws is swallowed", () => {
    const throwing = {
      setItem: () => {
        throw new Error("quota");
      },
    } as unknown as Store;
    installWindow(throwing);

    expect(() => writeStoredLibrary(asLibrary(item("a")))).not.toThrow();
  });
});
