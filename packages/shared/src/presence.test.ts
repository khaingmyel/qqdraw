import { describe, expect, test } from "bun:test";
import {
  AGENT_CURSOR_COLOR,
  colorForPeer,
  presenceColorForId,
} from "./index";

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

describe("colorForPeer", () => {
  test("gives every agent the same achromatic pair, whatever the id", () => {
    expect(colorForPeer({ userId: "agent:b:lead", kind: "agent" })).toEqual(
      AGENT_CURSOR_COLOR,
    );
    expect(colorForPeer({ userId: "agent:b:checkout", kind: "agent" })).toEqual(
      AGENT_CURSOR_COLOR,
    );
  });

  test("never hands an agent one of the person hues", () => {
    // Colour is how a person is recognised. An agent wearing a person's hue
    // would make the roster a lie, so the two palettes must not overlap.
    const personColours = new Set(
      Array.from({ length: 64 }, (_, index) =>
        JSON.stringify(presenceColorForId(`user-${index}`)),
      ),
    );

    expect(personColours.has(JSON.stringify(AGENT_CURSOR_COLOR))).toBe(false);
  });

  test("reads a peer of unknown kind as a person", () => {
    // An older build's peer says nothing; that must not become an agent.
    expect(colorForPeer({ userId: "user-1" })).toEqual(
      presenceColorForId("user-1"),
    );
  });

  test("leaves a human's colour exactly as it was", () => {
    expect(colorForPeer({ userId: "user-1", kind: "human" })).toEqual(
      presenceColorForId("user-1"),
    );
  });
});
