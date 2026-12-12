import { describe, expect, test } from "bun:test";
import type { BoardBox } from "./board-overview";
import {
  fitBox,
  padBox,
  toMapBox,
  toScenePoint,
  unionBox,
} from "./board-overview";

/** A box helper, so the arithmetic in a test reads as the shape it names. */
function box(x: number, y: number, width: number, height: number): BoardBox {
  return { x, y, width, height };
}

describe("unionBox", () => {
  test("covers both boxes from their smallest corner", () => {
    expect(unionBox(box(0, 0, 10, 10), box(20, 5, 10, 10))).toEqual(
      box(0, 0, 30, 15),
    );
  });

  test("a box inside another does not grow the union", () => {
    const outer = box(-5, -5, 100, 100);
    expect(unionBox(outer, box(10, 10, 5, 5))).toEqual(outer);
  });

  test("is symmetric", () => {
    const a = box(-10, 4, 6, 20);
    const b = box(8, -12, 3, 3);
    expect(unionBox(a, b)).toEqual(unionBox(b, a));
  });
});

describe("padBox", () => {
  test("pads by a fraction of the larger side, so short axes get the same margin", () => {
    // Larger side is 100, so a tenth is 10 on every edge — not 4 vertically.
    expect(padBox(box(0, 0, 100, 40), 0.1)).toEqual(box(-10, -10, 120, 60));
  });

  test("a zero fraction leaves the box alone", () => {
    expect(padBox(box(3, 4, 5, 6), 0)).toEqual(box(3, 4, 5, 6));
  });
});

describe("fitBox", () => {
  test("a wide world scales to the map's width and is centred vertically", () => {
    // 200 wide into 200 → scale 1; 100 tall into 200 leaves 50 above and below.
    const transform = fitBox(box(0, 0, 200, 100), 200, 200);
    expect(transform).toEqual({ scale: 1, offsetX: 0, offsetY: 50 });
  });

  test("a tall world scales to the map's height and is centred horizontally", () => {
    const transform = fitBox(box(0, 0, 50, 100), 200, 200);
    expect(transform).toEqual({ scale: 2, offsetX: 50, offsetY: 0 });
  });

  test("an empty board is treated as 1×1, not as a division by zero", () => {
    const transform = fitBox(box(0, 0, 0, 0), 100, 100);
    expect(transform.scale).toBe(100);
    expect(transform.offsetX).toBe(50);
    expect(transform.offsetY).toBe(50);
  });
});

describe("toMapBox / toScenePoint", () => {
  const world = box(100, 50, 200, 100);
  const transform = fitBox(world, 100, 100);

  test("the world's origin lands at the transform's offset", () => {
    // world origin (100,50) is the top-left of the fitted box.
    expect(toMapBox(box(100, 50, 20, 10), world, transform)).toEqual(
      box(0, 25, 10, 5),
    );
  });

  test("a map point maps back to the scene point under it", () => {
    const scene = toScenePoint(0, 25, world, transform);
    expect(scene).toEqual({ x: 100, y: 50 });
  });

  test("mapping a box and then its corner round-trips through the transforms", () => {
    const source = box(150, 75, 40, 20);
    const mapped = toMapBox(source, world, transform);
    const back = toScenePoint(mapped.x, mapped.y, world, transform);
    expect(back.x).toBeCloseTo(source.x, 6);
    expect(back.y).toBeCloseTo(source.y, 6);
  });
});
