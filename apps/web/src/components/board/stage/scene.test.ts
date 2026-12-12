import { describe, expect, test } from "bun:test";
import { MAX_RECOGNITION_SOURCE_ELEMENTS, POINTER_TOOLS } from "@qqdraw/shared";
import {
  bump,
  isReadableSelection,
  pointerToolFor,
  removed,
  sameSelection,
} from "./scene";
import type { StageSelection } from "./types";

/** A minimal element the pure helpers accept; only the fields they read matter. */
function element(overrides: Record<string, unknown> = {}) {
  return {
    id: "e1",
    version: 3,
    versionNonce: 7,
    updated: 100,
    isDeleted: false,
    ...overrides,
  } as unknown as Parameters<typeof bump>[0];
}

function selection(overrides: Partial<StageSelection> = {}): StageSelection {
  return {
    elementIds: ["a", "b"],
    bounds: { x: 0, y: 0, width: 10, height: 10 },
    readable: true,
    ...overrides,
  };
}

describe("isReadableSelection", () => {
  test("an empty selection is not readable", () => {
    expect(isReadableSelection([])).toBe(false);
  });

  test("strokes are readable", () => {
    expect(isReadableSelection([{ type: "freedraw" }])).toBe(true);
    expect(isReadableSelection([{ type: "line" }, { type: "freedraw" }])).toBe(
      true,
    );
  });

  test("one non-stroke makes the whole selection unreadable", () => {
    expect(isReadableSelection([{ type: "freedraw" }, { type: "text" }])).toBe(
      false,
    );
    expect(isReadableSelection([{ type: "rectangle" }])).toBe(false);
  });

  test("a selection past the shared ceiling is not readable", () => {
    const strokes = Array.from(
      { length: MAX_RECOGNITION_SOURCE_ELEMENTS + 1 },
      () => ({ type: "line" }),
    );
    expect(isReadableSelection(strokes)).toBe(false);
  });
});

describe("sameSelection", () => {
  test("two nulls are the same", () => {
    expect(sameSelection(null, null)).toBe(true);
  });

  test("null and a value differ", () => {
    expect(sameSelection(null, selection())).toBe(false);
    expect(sameSelection(selection(), null)).toBe(false);
  });

  test("equal content is the same even across new objects", () => {
    expect(sameSelection(selection(), selection())).toBe(true);
  });

  test("a moved bound differs", () => {
    const moved = selection({ bounds: { x: 1, y: 0, width: 10, height: 10 } });
    expect(sameSelection(selection(), moved)).toBe(false);
  });

  test("a different readability differs", () => {
    expect(sameSelection(selection(), selection({ readable: false }))).toBe(
      false,
    );
  });

  test("a different id list differs, in order and in length", () => {
    expect(
      sameSelection(selection(), selection({ elementIds: ["b", "a"] })),
    ).toBe(false);
    expect(sameSelection(selection(), selection({ elementIds: ["a"] }))).toBe(
      false,
    );
  });
});

describe("bump", () => {
  test("advances the version by one and stamps the time", () => {
    const bumped = bump(element({ version: 5 }), 42);
    expect(bumped.version).toBe(6);
    expect(bumped.updated).toBe(42);
  });

  test("writes a fresh nonce a merge can use", () => {
    const bumped = bump(element(), 42);
    expect(Number.isInteger(bumped.versionNonce)).toBe(true);
    expect(bumped.versionNonce).toBeGreaterThanOrEqual(0);
    expect(bumped.versionNonce).toBeLessThan(2 ** 31);
  });

  test("carries the rest of the element over", () => {
    const bumped = bump(element({ id: "keep-me" }), 42);
    expect(bumped.id).toBe("keep-me");
  });
});

describe("removed", () => {
  test("tombstones the element with a bumped version", () => {
    const gone = removed(element({ version: 2 }), 9);
    expect(gone.isDeleted).toBe(true);
    expect(gone.version).toBe(3);
    expect(gone.updated).toBe(9);
  });
});

describe("pointerToolFor", () => {
  test("a known tool passes through", () => {
    expect(pointerToolFor("rectangle")).toBe("rectangle");
    expect(pointerToolFor(POINTER_TOOLS[0])).toBe(POINTER_TOOLS[0]);
  });

  test("an unknown tool degrades to plain pointing", () => {
    expect(pointerToolFor("laser-pointer")).toBe("selection");
  });
});
