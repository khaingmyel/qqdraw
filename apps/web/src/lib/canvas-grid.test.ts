import { afterEach, describe, expect, test } from "bun:test";
import { readStoredCanvasGrid, writeStoredCanvasGrid } from "./canvas-grid";

/**
 * `window.localStorage` is a host global. These tests install an in-memory
 * stand-in and put the real one (undefined under Bun) back afterwards.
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
  } as Store;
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

const KEY = "qqdraw-canvas-grid-v1";

describe("readStoredCanvasGrid", () => {
  test("with nothing stored the canvas is plain", () => {
    installWindow(memoryStore());
    expect(readStoredCanvasGrid()).toEqual({ enabled: false, style: "lines" });
  });

  test("a stored choice is returned", () => {
    installWindow(
      memoryStore({ [KEY]: JSON.stringify({ enabled: true, style: "dots" }) }),
    );
    expect(readStoredCanvasGrid()).toEqual({ enabled: true, style: "dots" });
  });

  test("an unknown style falls back to lines but keeps the setting", () => {
    installWindow(
      memoryStore({ [KEY]: JSON.stringify({ enabled: true, style: "grid" }) }),
    );
    expect(readStoredCanvasGrid()).toEqual({ enabled: true, style: "lines" });
  });

  test("a value without a boolean `enabled` is ignored outright", () => {
    installWindow(memoryStore({ [KEY]: JSON.stringify({ style: "dots" }) }));
    expect(readStoredCanvasGrid()).toEqual({ enabled: false, style: "lines" });
  });

  test("hand-edited or malformed storage means a plain canvas", () => {
    installWindow(memoryStore({ [KEY]: "{ not json" }));
    expect(readStoredCanvasGrid()).toEqual({ enabled: false, style: "lines" });
  });

  test("a storage that throws does not take the canvas down", () => {
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
    } as unknown as Store;
    installWindow(throwing);
    expect(readStoredCanvasGrid()).toEqual({ enabled: false, style: "lines" });
  });
});

describe("writeStoredCanvasGrid", () => {
  test("a written value reads back", () => {
    const store = memoryStore();
    installWindow(store);

    writeStoredCanvasGrid({ enabled: true, style: "dots" });

    expect(readStoredCanvasGrid()).toEqual({ enabled: true, style: "dots" });
  });

  test("a write that throws is swallowed", () => {
    const throwing = {
      setItem: () => {
        throw new Error("quota");
      },
    } as unknown as Store;
    installWindow(throwing);

    expect(() =>
      writeStoredCanvasGrid({ enabled: true, style: "dots" }),
    ).not.toThrow();
  });
});
