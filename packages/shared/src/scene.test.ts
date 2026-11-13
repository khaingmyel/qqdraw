import { describe, expect, test } from "bun:test";
import {
  compareElementVersions,
  mergeElements,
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
