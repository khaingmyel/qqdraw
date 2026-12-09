import { describe, expect, test } from "bun:test";
import type { SceneElement } from "@qqdraw/shared";
import {
  auditLinearGeometry,
  auditSceneIndices,
  repairAgentIndices,
  repairLinearGeometry,
  type RepairResult,
} from "./repair";

const ALICE = { requestId: "req-1", workerId: "checkout", by: "user-alice" };

function element(
  id: string,
  index: string | null,
  extra: Record<string, unknown> = {},
): SceneElement {
  return {
    id,
    type: "rectangle",
    version: 3,
    versionNonce: 7,
    index,
    isDeleted: false,
    customData: { qqdraw: { agent: ALICE } },
    ...extra,
  };
}

function label(id: string, index: string | null, containerId: string): SceneElement {
  return element(id, index, { type: "text", containerId });
}

function human(id: string, index: string | null): SceneElement {
  return {
    id,
    type: "rectangle",
    version: 3,
    versionNonce: 7,
    index,
    isDeleted: false,
  };
}

/**
 * The shape the bug left behind: keys ascend, and every label sits before the
 * box it labels.
 */
function brokenBoard(): SceneElement[] {
  return [
    label("t-a", "a0", "n-a"),
    element("n-a", "a1"),
    label("t-b", "a2", "n-b"),
    element("n-b", "a3"),
  ];
}

function byId(result: RepairResult): Map<string, SceneElement> {
  return new Map(result.elements.map((entry) => [entry.id, entry]));
}

function indices(elements: readonly SceneElement[]): string[] {
  return elements.map((entry) => entry.index as string);
}

describe("auditSceneIndices", () => {
  test("counts a label that sorts before its container", () => {
    expect(auditSceneIndices(brokenBoard())).toEqual({
      brokenBindings: 2,
      outOfOrder: 0,
    });
  });

  test("passes a board whose labels follow their containers", () => {
    const clean = [
      element("n-a", "a0"),
      label("t-a", "a1", "n-a"),
    ];

    expect(auditSceneIndices(clean)).toEqual({
      brokenBindings: 0,
      outOfOrder: 0,
    });
  });

  test("counts elements that are not ascending", () => {
    const jumbled = [element("n-a", "a1"), element("n-b", "a0")];

    expect(auditSceneIndices(jumbled).outOfOrder).toBe(1);
  });
});

describe("repairAgentIndices", () => {
  test("puts every label after the box it labels", () => {
    const repaired = repairAgentIndices(brokenBoard(), 1_700_000_000_000);
    const elements = byId(repaired);
    const nA = elements.get("n-a")!;
    const nB = elements.get("n-b")!;

    expect(elements.get("t-a")!.index! > nA.index!).toBe(true);
    expect(elements.get("t-b")!.index! > nB.index!).toBe(true);
    expect(auditSceneIndices(repaired.elements).brokenBindings).toBe(0);
  });

  test("keeps the scene ascending, because it only reorders inside a batch", () => {
    const repaired = repairAgentIndices(brokenBoard(), 1_700_000_000_000);

    expect(indices(repaired.elements)).toEqual(["a0", "a1", "a2", "a3"]);
    expect(auditSceneIndices(repaired.elements).outOfOrder).toBe(0);
  });

  test("gives the batch back its own keys, not new ones", () => {
    const before = brokenBoard();
    const repaired = repairAgentIndices(before, 1_700_000_000_000);

    expect(indices(repaired.elements).slice().sort()).toEqual(
      indices(before).slice().sort(),
    );
  });

  test("leaves a clean board exactly as it was", () => {
    const clean = [
      element("n-a", "a0"),
      label("t-a", "a1", "n-a"),
      element("n-b", "a2"),
      label("t-b", "a3", "n-b"),
    ];

    const repaired = repairAgentIndices(clean, 1_700_000_000_000);

    expect(repaired.changed).toBe(0);
    expect(repaired.elements).toEqual(clean);
  });

  test("touches nothing a person drew", () => {
    const mixed = [human("mine", "a0"), ...brokenBoard()];
    const repaired = repairAgentIndices(mixed, 1_700_000_000_000);

    expect(repaired.elements[0]).toEqual(mixed[0]!);
  });

  test("does not move a label bound to another batch's element", () => {
    const other = {
      requestId: "req-1",
      workerId: "storefront",
      by: "user-alice",
    };
    const foreign = element("n-other", "a1", {
      customData: { qqdraw: { agent: other } },
    });
    const mine = [label("t-a", "a0", "n-other"), element("n-a", "a2")];

    const repaired = repairAgentIndices([...mine, foreign], 1_700_000_000_000);

    // The label belongs to `checkout`, its container to `storefront`: moving it
    // would be a guess, so the batch keeps the order it had.
    expect(repaired.elements.map((entry) => entry.id)).toEqual([
      "t-a",
      "n-a",
      "n-other",
    ]);
    expect(repaired.changed).toBe(0);
  });

  test("bumps the version only where it rewrote something, so clients accept it", () => {
    const before = brokenBoard();
    const repaired = repairAgentIndices(before, 1_700_000_000_000);
    const after = byId(repaired);

    for (const entry of before) {
      const next = after.get(entry.id)!;
      const moved = next.index !== entry.index;
      expect(next.version).toBe(moved ? entry.version + 1 : entry.version);
      if (moved) {
        expect(next.versionNonce).not.toBe(entry.versionNonce);
        expect(next.updated).toBe(1_700_000_000_000);
      }
    }
  });

  test("leaves a batch alone when its indices never settled", () => {
    const unsettled = [label("t-a", null, "n-a"), element("n-a", null)];
    const repaired = repairAgentIndices(unsettled, 1_700_000_000_000);

    expect(repaired.changed).toBe(0);
    expect(repaired.elements).toEqual(unsettled);
  });

  test("is idempotent, so a second run is a no-op", () => {
    const once = repairAgentIndices(brokenBoard(), 1_700_000_000_000);
    const twice = repairAgentIndices(once.elements, 1_700_000_001_000);

    expect(twice.changed).toBe(0);
    expect(twice.elements).toEqual(once.elements);
  });
});

const NOW = 1_700_000_000_000;

/** A line stored the way the old builders wrote one: against its box. */
function boxedLine(
  id: string,
  origin: { x: number; y: number },
  points: unknown,
  extra: Record<string, unknown> = {},
): SceneElement {
  return {
    id,
    type: "line",
    x: origin.x,
    y: origin.y,
    width: 360,
    height: 60,
    version: 3,
    versionNonce: 7,
    isDeleted: false,
    points,
    ...extra,
  };
}

/** Each point in scene coordinates, which no repair may change. */
function absolute(element: SceneElement): number[][] {
  return (element.points as number[][]).map(([x, y]) => [
    Number(element.x) + x,
    Number(element.y) + y,
  ]);
}

describe("linear geometry", () => {
  // A V whose first point is the bottom-left corner of its own box: the shape a
  // line takes when it is stored against the bounding box instead of the origin.
  const boxed = boxedLine("l-boxed", { x: 100, y: 100 }, [
    [0, 60],
    [180, 0],
    [360, 60],
  ]);

  test("audit counts the lines the canvas would refuse to edit", () => {
    expect(auditLinearGeometry([boxed])).toEqual({
      displaced: 1,
      unreadable: 0,
    });

    const normalised = boxedLine("l-ok", { x: 100, y: 160 }, [
      [0, 0],
      [180, -60],
      [360, 0],
    ]);
    expect(auditLinearGeometry([normalised])).toEqual({
      displaced: 0,
      unreadable: 0,
    });
  });

  test("repair moves the origin without moving the stroke", () => {
    const repaired = repairLinearGeometry([boxed], NOW);
    const line = repaired.elements[0]!;

    expect(repaired.changed).toBe(1);
    expect(line.x).toBe(100);
    expect(line.y).toBe(160);
    expect(line.points).toEqual([[0, 0], [180, -60], [360, 0]]);
    expect(absolute(line)).toEqual(absolute(boxed));
    expect(line.version).toBe(4);
    expect(line.versionNonce).not.toBe(boxed.versionNonce);
  });

  test("rewrites points stored as objects, which the renderer cannot read", () => {
    const objects = boxedLine("l-objects", { x: 10, y: 10 }, [
      { x: 0, y: 0 },
      { x: 2, y: 3 },
    ]);

    // The numbers are already relative, so only the shape is wrong.
    expect(auditLinearGeometry([objects])).toEqual({
      displaced: 0,
      unreadable: 0,
    });

    const repaired = repairLinearGeometry([objects], NOW);
    expect(repaired.changed).toBe(1);
    expect(repaired.elements[0]!.points).toEqual([[0, 0], [2, 3]]);
  });

  test("leaves tombstones, boxes and unreadable points alone", () => {
    const tombstone = boxedLine("l-deleted", { x: 0, y: 0 }, [[0, 5]], {
      isDeleted: true,
    });
    const rectangle = element("r-a", "a1");
    const single = boxedLine("l-single", { x: 0, y: 0 }, [[0, 0]]);

    expect(auditLinearGeometry([single]).unreadable).toBe(1);
    expect(repairLinearGeometry([tombstone, rectangle, single], NOW).changed).toBe(
      0,
    );
  });

  test("is idempotent, so a second run is a no-op", () => {
    const once = repairLinearGeometry([boxed], NOW);
    const twice = repairLinearGeometry(once.elements, NOW + 1_000);

    expect(twice.changed).toBe(0);
    expect(twice.elements).toEqual(once.elements);
  });
});
