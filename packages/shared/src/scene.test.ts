import { describe, expect, test } from "bun:test";
import {
  compareElementVersions,
  isLinearElement,
  mergeElements,
  normaliseLinearPoints,
  readPoint,
  rebaseLinearPoints,
  sortByFractionalIndex,
  type SceneElement,
} from "./scene";

function element(
  id: string,
  version: number,
  versionNonce: number,
  extra: Partial<SceneElement> = {},
): SceneElement {
  return {
    id,
    type: "rectangle",
    version,
    versionNonce,
    index: "a0",
    isDeleted: false,
    ...extra,
  };
}

describe("compareElementVersions", () => {
  test("higher version wins", () => {
    expect(compareElementVersions(element("a", 2, 999), element("a", 1, 1))).toBeGreaterThan(0);
    expect(compareElementVersions(element("a", 1, 1), element("a", 2, 999))).toBeLessThan(0);
  });

  test("equal versions are broken by the lowest nonce", () => {
    expect(compareElementVersions(element("a", 3, 10), element("a", 3, 20))).toBeGreaterThan(0);
    expect(compareElementVersions(element("a", 3, 20), element("a", 3, 10))).toBeLessThan(0);
  });

  test("identical signatures compare equal", () => {
    expect(compareElementVersions(element("a", 3, 10), element("a", 3, 10))).toBe(0);
  });
});

describe("mergeElements", () => {
  test("accepts elements the server has never seen", () => {
    const state = new Map<string, SceneElement>();
    const { accepted, rejected } = mergeElements(state, [element("a", 1, 1)]);

    expect(accepted).toHaveLength(1);
    expect(rejected).toHaveLength(0);
    expect(state.get("a")?.version).toBe(1);
  });

  test("accepts a newer patch and replaces the stored element", () => {
    const state = new Map<string, SceneElement>([["a", element("a", 1, 1)]]);
    const { accepted } = mergeElements(state, [element("a", 2, 5, { x: 40 })]);

    expect(accepted).toHaveLength(1);
    expect(state.get("a")?.x).toBe(40);
  });

  test("rejects a stale patch and returns the authoritative element", () => {
    const state = new Map<string, SceneElement>([["a", element("a", 2, 5)]]);
    const { accepted, rejected } = mergeElements(state, [
      element("a", 1, 1, { x: 999 }),
    ]);

    expect(accepted).toHaveLength(0);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.version).toBe(2);
    expect(state.get("a")?.x).toBeUndefined();
  });

  test("an identical echo is neither accepted nor rejected", () => {
    const state = new Map<string, SceneElement>([["a", element("a", 2, 5)]]);
    const { accepted, rejected } = mergeElements(state, [element("a", 2, 5)]);

    expect(accepted).toHaveLength(0);
    expect(rejected).toHaveLength(0);
  });

  test("tombstones travel as normal element updates", () => {
    const state = new Map<string, SceneElement>([["a", element("a", 1, 1)]]);
    const { accepted } = mergeElements(state, [
      element("a", 2, 2, { isDeleted: true }),
    ]);

    expect(accepted[0]?.isDeleted).toBe(true);
    expect(state.get("a")?.isDeleted).toBe(true);
  });
});

describe("sortByFractionalIndex", () => {
  test("orders lexicographically by fractional index", () => {
    const sorted = sortByFractionalIndex([
      element("c", 1, 1, { index: "a2" }),
      element("a", 1, 1, { index: "a0" }),
      element("b", 1, 1, { index: "a1" }),
    ]);

    expect(sorted.map((entry) => entry.id)).toEqual(["a", "b", "c"]);
  });

  test("elements without an index sink to the end", () => {
    const sorted = sortByFractionalIndex([
      element("missing", 1, 1, { index: null }),
      element("first", 1, 1, { index: "a0" }),
    ]);

    expect(sorted.map((entry) => entry.id)).toEqual(["first", "missing"]);
  });
});

/**
 * A linear element's points are read positionally by the canvas. These are the
 * readers that let a board with the wrong shape in it be repaired instead of
 * dying on load.
 */
describe("readPoint", () => {
  test("reads a stored pair", () => {
    expect(readPoint([3, 4])).toEqual([3, 4]);
  });

  test("reads the object form a builder may have written", () => {
    // `{x, y}` is not what the canvas stores, but it is unambiguous, and reading
    // it is what makes an existing board repairable.
    expect(readPoint({ x: 3, y: 4 })).toEqual([3, 4]);
  });

  test("refuses anything that is not a finite point", () => {
    for (const value of [
      null,
      undefined,
      "3,4",
      [],
      [1],
      [Number.NaN, 2],
      [1, "two"],
      {},
      { x: 1 },
      { x: "a", y: 2 },
    ]) {
      expect(readPoint(value)).toBeNull();
    }
  });
});

describe("normaliseLinearPoints", () => {
  test("keeps a run of good pairs as it is", () => {
    expect(normaliseLinearPoints([[0, 0], [10, 5]])).toEqual([[0, 0], [10, 5]]);
  });

  test("converts a run of objects into pairs", () => {
    expect(
      normaliseLinearPoints([{ x: 0, y: 0 }, { x: 10, y: 5 }]),
    ).toEqual([[0, 0], [10, 5]]);
  });

  test("refuses a run it cannot read in full", () => {
    // Partly readable is not readable: a line missing a point is a different
    // line, and drawing the remainder would be a lie about the request.
    for (const value of [
      null,
      "[]",
      {},
      [],
      [[0, 0]],
      [[0, 0], { y: 1 }],
      [[0, 0], null],
    ]) {
      expect(normaliseLinearPoints(value)).toBeNull();
    }
  });
});

describe("isLinearElement", () => {
  test("knows which types carry points", () => {
    for (const type of ["line", "arrow", "freedraw"]) {
      expect(isLinearElement({ type })).toBe(true);
    }
  });

  test("knows which types do not", () => {
    for (const type of ["rectangle", "text", "frame", "image", "triangle"]) {
      expect(isLinearElement({ type })).toBe(false);
    }
  });
});

describe("rebaseLinearPoints", () => {
  test("takes the first point as the origin", () => {
    expect(rebaseLinearPoints(100, 50, [[10, 20], [30, 40]])).toEqual({
      x: 110,
      y: 70,
      points: [[0, 0], [20, 20]],
    });
  });

  test("does not move a stroke that runs up and to the left", () => {
    // The canvas asserts the first offset is [0, 0]; the absolute geometry is
    // what must survive the rebase.
    const drawn: [number, number][] = [[10, 10], [0, 0], [-5, 8]];
    const rebased = rebaseLinearPoints(0, 0, drawn);

    expect(rebased.points[0]).toEqual([0, 0]);
    expect(
      rebased.points.map(([x, y]) => [rebased.x + x, rebased.y + y]),
    ).toEqual(drawn);
  });

  test("leaves the origin alone when there is nothing to record", () => {
    expect(rebaseLinearPoints(4, 5, [])).toEqual({ x: 4, y: 5, points: [] });
  });
});
