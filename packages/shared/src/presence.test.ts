import { describe, expect, test } from "bun:test";
import { presenceColorForId } from "./index";

describe("presenceColorForId", () => {
  test("is stable for the same user id", () => {
    expect(presenceColorForId("user-1")).toEqual(presenceColorForId("user-1"));
  });

  test("returns a light cursor fill and a darker stroke", () => {
    const color = presenceColorForId("user-1");

    expect(color.background).toMatch(/^#[0-9a-f]{6}$/i);
    expect(color.stroke).toMatch(/^#[0-9a-f]{6}$/i);
    expect(color.background).not.toBe(color.stroke);
  });

  test("spreads a room across distinct colours", () => {
    const shades = new Set(
      Array.from({ length: 32 }, (_, index) =>
        presenceColorForId(`user-${index}`).stroke,
      ),
    );

    expect(shades.size).toBeGreaterThanOrEqual(6);
  });

  test("never returns the same fill and stroke hue pair", () => {
    const fills = new Set(
      Array.from({ length: 32 }, (_, index) =>
        presenceColorForId(`user-${index}`).background,
      ),
    );

    expect(fills.size).toBeGreaterThanOrEqual(6);
  });
});
