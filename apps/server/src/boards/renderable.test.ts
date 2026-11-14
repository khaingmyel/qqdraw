import { describe, expect, test } from "bun:test";
import type { SceneElement } from "@qqdraw/shared";
import { isRenderable, renderableElements } from "./renderable";

/**
 * The door every element goes through.
 *
 * One bad element does not cost its own frame — the canvas computes bounds for
 * the whole scene at once, so it costs the board. That is why this is a filter
 * with a repair in it rather than a type check.
 */
function element(id: string, type: string, extra: Partial<SceneElement> = {}): SceneElement {
  return { id, type, version: 1, versionNonce: 1, ...extra };
}

describe("isRenderable", () => {
  test("accepts the primitives the canvas draws", () => {
    for (const type of [
      "rectangle",
      "diamond",
      "ellipse",
      "line",
      "arrow",
      "freedraw",
      "text",
      "image",
      "frame",
    ]) {
      expect(isRenderable(element("e", type))).toBe(true);
    }
  });

  test("refuses a type that is an arrowhead or a guess", () => {
    for (const type of ["triangle", "hexagon", "cylinder", ""]) {
      expect(isRenderable(element("e", type))).toBe(false);
    }
  });
});

describe("renderableElements", () => {
  test("leaves a good linear element exactly as it was", () => {
    const line = element("line", "line", { points: [[0, 0], [10, 10]] });

    // Identity matters: the room compares elements when it merges, and a needless
    // copy would look like a new version to every peer.
    expect(renderableElements([line])[0]).toBe(line);
  });

  test("repairs a connector built with object points", () => {
    // The regression: a builder wrote `{x, y}` instead of `[x, y]`, which passes
    // every type check and then throws "object is not iterable" while the canvas
    // computes scene bounds — before a single frame is painted, for everyone.
    const broken = element("arrow", "arrow", {
      points: [
        { x: 0, y: 0 },
        { x: 40, y: 24 },
      ],
      lastCommittedPoint: { x: 40, y: 24 },
    });

    const [repaired] = renderableElements([broken]);

    expect(repaired!.points).toEqual([[0, 0], [40, 24]]);
    // A stored drag position is stale by definition; it only means something
    // while a stroke is being drawn.
    expect(repaired!.lastCommittedPoint).toBeNull();
    expect(repaired!.id).toBe("arrow");
  });

  test("outranks the broken copy it replaces", () => {
    // A tab that already holds the object-shaped element holds it at the same
    // version, and reconciliation keeps the local one when neither side is
    // strictly newer — so a repair that did not bump would lose, and the crash
    // would return on the next reconnect.
    const broken = element("arrow", "arrow", {
      points: [{ x: 0, y: 0 }, { x: 40, y: 24 }],
      version: 7,
    });

    const [repaired] = renderableElements([broken]);
    expect(repaired!.version).toBeGreaterThan(7);
  });

  test("stops bumping once the shape is right", () => {
    // Otherwise every load would look like an edit and rewrite the board forever.
    const good = element("arrow", "arrow", { points: [[0, 0], [1, 1]], version: 7 });
    const repaired = renderableElements([good])[0]!;

    expect(repaired!.version).toBe(7);
    expect(renderableElements([repaired])[0]).toBe(repaired);
  });

  test("drops a linear element whose points cannot be read", () => {
    for (const points of [null, undefined, "[]", [], [[0, 0]], [[0, 0], { x: 1 }]]) {
      const broken = element("line", "line", { points });
      expect(renderableElements([broken])).toHaveLength(0);
    }
  });

  test("does not look at points on a shape that has none", () => {
    const rectangle = element("box", "rectangle", { points: "not a point list" });
    expect(renderableElements([rectangle])).toHaveLength(1);
  });

  test("drops the unrenderable and keeps the rest", () => {
    const kept = renderableElements([
      element("a", "rectangle"),
      element("b", "triangle"),
      element("c", "line", { points: [[0, 0], [1, 1]] }),
    ]);

    expect(kept.map((entry) => entry.id)).toEqual(["a", "c"]);
  });

  test("drops a tombstoned line with unreadable points too", () => {
    // A tombstone is still read by the canvas, so it still has to be shaped
    // right — but an unreadable one has nothing left to protect.
    const deleted = element("gone", "line", { points: 7, isDeleted: true });
    expect(renderableElements([deleted])).toHaveLength(0);
  });
});
