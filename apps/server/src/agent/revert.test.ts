import { describe, expect, test } from "bun:test";
import { elementBelongsToTurn, type SceneElement } from "@qqdraw/shared";
import { revertTurn } from "./revert";

const NOW = 1_700_000_000_000;

function element(
  id: string,
  requestId: string,
  patch: Record<string, unknown> = {},
): SceneElement {
  return {
    id,
    type: "rectangle",
    version: 1,
    versionNonce: 1,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    isDeleted: false,
    customData: {
      qqdraw: { agent: { requestId, workerId: "w1", by: "user-alice" } },
    },
    ...patch,
  } as SceneElement;
}

describe("revertTurn", () => {
  test("tombstones every element of the named turn and nothing else", () => {
    const scene = [
      element("frame", "req-1"),
      element("node", "req-1"),
      element("label", "req-1", { type: "text", version: 2 }),
      element("someone-elses", "req-2"),
      // A person's own drawing carries no provenance at all.
      { id: "hand-drawn", type: "ellipse", version: 1, versionNonce: 1 },
    ] as SceneElement[];

    const tombstones = revertTurn(scene, "req-1", NOW);

    expect(tombstones.map((entry) => entry.id)).toEqual(["frame", "node", "label"]);
    for (const tombstone of tombstones) {
      expect(tombstone.isDeleted).toBe(true);
      expect(tombstone.version).toBe(
        (Number(scene.find((entry) => entry.id === tombstone.id)?.version) || 0) + 1,
      );
      expect(tombstone.updated).toBe(NOW);
    }
  });

  test("leaves a turn that is already gone alone", () => {
    const scene = [
      element("node", "req-1", { isDeleted: true, version: 2 }),
      element("other", "req-2"),
    ];

    // A second tab undoing the same turn sends nothing, rather than a second
    // tombstone the merge would have to arbitrate.
    expect(revertTurn(scene, "req-1", NOW)).toHaveLength(0);
  });

  test("is deterministic, so two tabs undoing together send one message", () => {
    const scene = [element("node", "req-1")];

    const first = revertTurn(scene, "req-1", NOW);
    const second = revertTurn(scene, "req-1", NOW);

    expect(first).toEqual(second);
    expect(first[0]!.versionNonce).toBe(second[0]!.versionNonce);
  });

  test("names nothing when the turn drew nothing", () => {
    expect(revertTurn([element("node", "req-9")], "req-1", NOW)).toHaveLength(0);
  });

  test("reports provenance as belonging to the turn it was given", () => {
    const [tombstone] = revertTurn([element("node", "req-1")], "req-1", NOW);

    // The tombstone keeps its provenance: undo is the turn being withdrawn, not
    // the element changing hands.
    expect(elementBelongsToTurn(tombstone, "req-1")).toBe(true);
    expect(elementBelongsToTurn(tombstone, "req-2")).toBe(false);
  });
});
