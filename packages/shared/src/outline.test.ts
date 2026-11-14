import { describe, expect, test } from "bun:test";
import { frameOutline } from "./outline";
import type { SceneElement } from "./scene";

/**
 * The outline is the board's own structure read back, so what is asserted here
 * is what a person would say looking at the same board: which sections exist,
 * what they are called, and the order they read in.
 */
function element(id: string, extra: Partial<SceneElement> = {}): SceneElement {
  return {
    id,
    type: "rectangle",
    version: 1,
    versionNonce: 1,
    index: "a0",
    isDeleted: false,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    ...extra,
  };
}

function frame(
  id: string,
  name: string,
  box: { x: number; y: number; width?: number; height?: number },
  extra: Partial<SceneElement> = {},
): SceneElement {
  return element(id, {
    type: "frame",
    name,
    x: box.x,
    y: box.y,
    width: box.width ?? 400,
    height: box.height ?? 300,
    ...extra,
  });
}

describe("frameOutline", () => {
  test("lists the frames and nothing else", () => {
    const outline = frameOutline([
      frame("f1", "Checkout", { x: 0, y: 0 }),
      element("e1", { x: 0, y: 0 }),
      element("e2", { x: 10, y: 10 }),
    ]);

    expect(outline.map((entry) => entry.name)).toEqual(["Checkout"]);
  });

  test("reads top to bottom, then left to right", () => {
    const outline = frameOutline([
      frame("bottom", "Later", { x: 0, y: 2000 }),
      frame("right", "Second", { x: 600, y: 0 }),
      frame("left", "First", { x: 0, y: 0 }),
    ]);

    expect(outline.map((entry) => entry.name)).toEqual(["First", "Second", "Later"]);
  });

  test("treats a row as a row, however much a hand nudged it", () => {
    // Frames dragged by hand are never pixel-aligned, and a staircase order for
    // one band of sections is a list that reads wrong for no visible reason.
    const outline = frameOutline([
      frame("right", "Second", { x: 600, y: 3 }),
      frame("left", "First", { x: 0, y: 0 }),
    ]);

    expect(outline.map((entry) => entry.name)).toEqual(["First", "Second"]);
  });

  test("skips a frame nobody named", () => {
    // An untitled frame is a rubber band over some elements, not a section.
    const outline = frameOutline([
      frame("named", "Named", { x: 0, y: 0 }),
      frame("blank", "   ", { x: 600, y: 0 }),
      frame("missing", "", { x: 1200, y: 0 }),
    ]);

    expect(outline.map((entry) => entry.id)).toEqual(["named"]);
  });

  test("skips a deleted frame", () => {
    const outline = frameOutline([
      frame("gone", "Gone", { x: 0, y: 0 }, { isDeleted: true }),
      frame("here", "Here", { x: 600, y: 0 }),
    ]);

    expect(outline.map((entry) => entry.id)).toEqual(["here"]);
  });

  test("skips a frame with no area, which cannot be looked at", () => {
    const outline = frameOutline([
      frame("flat", "Flat", { x: 0, y: 0, height: 0 }),
      frame("thin", "Thin", { x: 600, y: 0, width: 0 }),
      frame("real", "Real", { x: 1200, y: 0 }),
    ]);

    expect(outline.map((entry) => entry.id)).toEqual(["real"]);
  });

  test("counts what is inside each frame", () => {
    const outline = frameOutline([
      frame("f1", "One", { x: 0, y: 0 }),
      frame("f2", "Two", { x: 600, y: 0 }),
      element("a", { frameId: "f1" }),
      element("b", { frameId: "f1" }),
      element("c", { frameId: "f2" }),
      // A tombstone is not something to count, and a loose element belongs to
      // no section at all.
      element("d", { frameId: "f1", isDeleted: true }),
      element("e"),
    ]);

    expect(outline.map((entry) => entry.elementCount)).toEqual([2, 1]);
  });

  test("counts an empty frame as empty, which is a reserved region", () => {
    const outline = frameOutline([frame("f1", "Empty", { x: 0, y: 0 })]);
    expect(outline[0]!.elementCount).toBe(0);
  });

  test("reports the box a click should centre on", () => {
    const outline = frameOutline([frame("f1", "One", { x: 40, y: 80 })]);
    expect(outline[0]!.bounds).toEqual({ x: 40, y: 80, width: 400, height: 300 });
  });

  test("survives coordinates that are not numbers", () => {
    const outline = frameOutline([
      frame("bad", "Bad", { x: 0, y: 0 }, { x: "left" as unknown as number }),
      frame("good", "Good", { x: 0, y: 0 }),
    ]);

    expect(outline.map((entry) => entry.id)).toEqual(["good"]);
  });

  test("has nothing to say about an empty board", () => {
    expect(frameOutline([])).toEqual([]);
  });
});
