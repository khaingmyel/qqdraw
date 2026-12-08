import { describe, expect, test } from "bun:test";
import {
  isAxisAlignedQuad,
  outwardNormal,
  polygonAngles,
  toScenePoints,
  type Point,
} from "./geometry";

/**
 * Geometry read the way a person would check it against the page: a square has
 * right angles, an equilateral triangle has sixty-degree ones, and the direction
 * a corner points in is the one away from the middle.
 */

const SQUARE: Point[] = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
];

const EQUILATERAL: Point[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 0.5, y: Math.sqrt(3) / 2 },
];

describe("polygonAngles", () => {
  test("gives a square four right angles", () => {
    for (const angle of polygonAngles(SQUARE)) {
      expect(angle).toBeCloseTo(90, 6);
    }
  });

  test("gives an equilateral triangle sixty degrees", () => {
    for (const angle of polygonAngles(EQUILATERAL)) {
      expect(angle).toBeCloseTo(60, 6);
    }
  });

  test("does not care which way the points wind", () => {
    const there = polygonAngles(SQUARE);
    const back = polygonAngles([...SQUARE].reverse());

    // Same set of corners, so the same angles, just listed the other way round.
    expect([...back].sort((a, b) => a - b)).toEqual(
      [...there].sort((a, b) => a - b),
    );
  });

  test("reports zero for a corner on a zero-length edge", () => {
    // A doubled point has no edge to measure from, so it cannot have an angle.
    const degenerate: Point[] = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 1, y: 0 },
    ];
    expect(polygonAngles(degenerate)[0]).toBe(0);
  });

  test("has nothing to measure below three points", () => {
    expect(polygonAngles([])).toEqual([]);
    expect(polygonAngles([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toEqual([0, 0]);
  });
});

describe("isAxisAlignedQuad", () => {
  test("accepts a square", () => {
    expect(isAxisAlignedQuad(SQUARE)).toBe(true);
  });

  test("accepts a rectangle with a hand-drawn wobble", () => {
    // A real hand-drawn box is never pixel-perfect; a small lean is still a box.
    const wobbly: Point[] = [
      { x: 0, y: 0 },
      { x: 200, y: 1 },
      { x: 199, y: 100 },
      { x: 1, y: 99 },
    ];
    expect(isAxisAlignedQuad(wobbly)).toBe(true);
  });

  test("rejects a rotated diamond", () => {
    const diamond: Point[] = [
      { x: 5, y: 0 },
      { x: 10, y: 5 },
      { x: 5, y: 10 },
      { x: 0, y: 5 },
    ];
    expect(isAxisAlignedQuad(diamond)).toBe(false);
  });

  test("rejects anything that is not four points", () => {
    expect(isAxisAlignedQuad([])).toBe(false);
    expect(isAxisAlignedQuad(EQUILATERAL)).toBe(false);
  });

  test("rejects a quad with a collapsed edge", () => {
    const collapsed: Point[] = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    expect(isAxisAlignedQuad(collapsed)).toBe(false);
  });
});

describe("outwardNormal", () => {
  test("points away from the centre, as a unit vector", () => {
    // The right-hand-top corner of the square, from its centre, is up and right.
    const normal = outwardNormal(SQUARE, 2);
    const length = Math.hypot(normal.x, normal.y);

    expect(length).toBeCloseTo(1, 6);
    expect(normal.x).toBeGreaterThan(0);
    expect(normal.y).toBeGreaterThan(0);
  });

  test("has no direction to give from the centre", () => {
    expect(outwardNormal([{ x: 2, y: 2 }], 0)).toEqual({ x: 0, y: 0 });
  });
});

describe("toScenePoints", () => {
  test("maps normalised vertices into the selection box", () => {
    const points = toScenePoints(
      [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      { x: 100, y: 50, width: 200, height: 100 },
    );

    expect(points).toEqual([
      { x: 100, y: 50 },
      { x: 300, y: 150 },
    ]);
  });
});
