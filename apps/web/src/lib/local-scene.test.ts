import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { SceneElement } from "@qqdraw/shared";
import {
  claimLocalBoard,
  clearLocalBoard,
  readLocalElements,
  readLocalFiles,
  saveLocalElements,
  saveLocalFiles,
  takeClaim,
} from "./local-scene";

const ELEMENTS_KEY = "qqdraw.local.elements.v1";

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

// Every test starts with no `window`: Bun has none, and IndexedDB has no
// stand-in here, so the IndexedDB paths resolve to their "unavailable" answer.
beforeEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

afterEach(() => {
  if (originalWindow) {
    Object.defineProperty(globalThis, "window", originalWindow);
  } else {
    delete (globalThis as { window?: unknown }).window;
  }
});

const element = (id: string, isDeleted = false) =>
  ({ id, isDeleted } as unknown as SceneElement);

describe("readLocalElements", () => {
  test("no browser storage is an empty board", () => {
    expect(readLocalElements()).toEqual([]);
  });

  test("nothing stored is an empty board", () => {
    installWindow(memoryStore());
    expect(readLocalElements()).toEqual([]);
  });

  test("a stored scene is returned", () => {
    installWindow(
      memoryStore({ [ELEMENTS_KEY]: JSON.stringify([element("a")]) }),
    );
    expect(readLocalElements()).toEqual([element("a")]);
  });

  test("JSON that is not an array is an empty board", () => {
    installWindow(memoryStore({ [ELEMENTS_KEY]: "{}" }));
    expect(readLocalElements()).toEqual([]);
  });

  test("a half-written value starts the board empty rather than throwing", () => {
    installWindow(memoryStore({ [ELEMENTS_KEY]: "[{" }));
    expect(readLocalElements()).toEqual([]);
  });
});

describe("saveLocalElements", () => {
  test("tombstones are dropped: nothing here needs to broadcast a deletion", () => {
    installWindow(memoryStore());

    saveLocalElements([element("a"), element("b", true)]);

    expect(readLocalElements()).toEqual([element("a")]);
  });

  test("a quota error is swallowed rather than thrown from a pointer event", () => {
    const throwing = {
      setItem: () => {
        throw new Error("quota");
      },
    } as unknown as Store;
    installWindow(throwing);

    expect(() => saveLocalElements([element("a")])).not.toThrow();
  });

  test("with no storage the call is a no-op", () => {
    expect(() => saveLocalElements([element("a")])).not.toThrow();
  });
});

describe("claimLocalBoard / takeClaim", () => {
  test("a claim is taken exactly once", () => {
    installWindow(memoryStore());

    claimLocalBoard("board-1");

    expect(takeClaim("board-1")).toBe(true);
    expect(takeClaim("board-1")).toBe(false);
  });

  test("a claim for another board is not taken", () => {
    installWindow(memoryStore());
    claimLocalBoard("board-1");
    expect(takeClaim("board-2")).toBe(false);
  });

  test("without storage there is no claim", () => {
    expect(() => claimLocalBoard("board-1")).not.toThrow();
    expect(takeClaim("board-1")).toBe(false);
  });
});

describe("IndexedDB paths degrade when it is absent", () => {
  test("reading files returns none", async () => {
    expect(await readLocalFiles()).toEqual([]);
  });

  test("saving files resolves without writing", async () => {
    await expect(saveLocalFiles([])).resolves.toBeUndefined();
    await expect(
      saveLocalFiles([{ id: "f", mimeType: "image/png", dataURL: "data:," } as never]),
    ).resolves.toBeUndefined();
  });

  test("clearing removes the stored elements", async () => {
    installWindow(memoryStore());
    saveLocalElements([element("a")]);

    await clearLocalBoard();

    expect(readLocalElements()).toEqual([]);
  });
});
