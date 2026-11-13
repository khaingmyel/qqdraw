import { describe, expect, test } from "bun:test";
import {
  STICKY_FILL,
  STICKY_HEIGHT,
  STICKY_WIDTH,
  isSticky,
  noteElements,
  noteTextHeight,
  stickyElements,
} from "./sticky";

/**
 * A note is two elements wired to each other: a box, and the words bound inside
 * it. What is asserted here is that wiring, because it is the part the canvas
 * depends on — a text that does not name its container is a floating label, and
 * a container that does not name its text cannot be typed into.
 */
describe("a note", () => {
  function note() {
    const [shape, label] = stickyElements({ id: "n1", x: 10, y: 20, text: "buy milk" });
    return { shape: shape!, label: label! };
  }

  test("is a box and its words, in that order", () => {
    const elements = stickyElements({ id: "n1", x: 10, y: 20, text: "buy milk" });
    expect(elements.map((element) => element.type)).toEqual(["rectangle", "text"]);

    // The box sorts before the words that sit in it.
    expect(elements[0]!.index).toBeNull();
    expect(elements[1]!.index).toBeNull();
  });

  test("binds each element to the other", () => {
    const { shape, label } = note();
    expect(shape.boundElements).toEqual([{ type: "text", id: label.id }]);
    expect(label.containerId).toBe(shape.id);
  });

  test("reads as a note rather than as a container", () => {
    const { shape } = note();
    expect(shape.backgroundColor).toBe(STICKY_FILL);
    expect(shape.roundness).toEqual({ type: 3 });
    expect(shape.fillStyle).toBe("solid");
  });

  test("writes its words in the middle", () => {
    const { label } = note();
    expect(label.textAlign).toBe("center");
    expect(label.verticalAlign).toBe("middle");

    // A centred note's words wrap to the width it was given, never wider.
    expect(Number(label.width)).toBeLessThanOrEqual(STICKY_WIDTH);
  });

  test("centres the words vertically in the box", () => {
    const { shape, label } = note();
    const top = Number(shape.y) + (Number(shape.height) - Number(label.height)) / 2;
    expect(Number(label.y)).toBeCloseTo(top, 6);
  });

  test("starts blank, which is what makes it editable on a double-click", () => {
    const [shape, label] = stickyElements({ id: "n2", x: 0, y: 0 });
    expect(label!.text).toBe("");
    expect(label!.containerId).toBe(shape!.id);
    // An empty bound text is still a bound text: the canvas opens this one.
    expect(shape!.boundElements).not.toBeNull();
  });

  test("is a square-ish default, so two notes tile", () => {
    const [shape] = stickyElements({ id: "n3", x: 0, y: 0 });
    expect(shape!.width).toBe(STICKY_WIDTH);
    expect(shape!.height).toBe(STICKY_HEIGHT);
  });

  test("claims the marker, and keeps whatever its producer already said", () => {
    const { shape } = note();
    expect(isSticky(shape)).toBe(true);

    const agentNote = noteElements({
      shapeId: "a1",
      labelId: "a1-t",
      rect: { x: 0, y: 0, width: 100, height: 100 },
      text: "one",
      fill: "#ffffff",
      stroke: "#adb5bd",
      customData: { qqdraw: { agent: { requestId: "r", workerId: "w", by: "sam" } } },
    });
    expect(isSticky(agentNote.shape)).toBe(true);
    expect(agentNote.shape.customData).toEqual({
      qqdraw: {
        note: true,
        agent: { requestId: "r", workerId: "w", by: "sam" },
      },
    });
  });
});

describe("isSticky", () => {
  test("refuses anything that is not a marked note", () => {
    for (const value of [
      null,
      undefined,
      "note",
      {},
      { customData: null },
      { customData: { qqdraw: {} } },
      { customData: { qqdraw: { note: "yes" } } },
      { customData: { note: true } },
    ]) {
      expect(isSticky(value)).toBe(false);
    }
  });
});

describe("noteTextHeight", () => {
  test("grows a line at a time, and never returns zero", () => {
    expect(noteTextHeight("", 200, 13)).toBeGreaterThan(0);

    const one = noteTextHeight("one line", 200, 13);
    const wrapped = noteTextHeight("word ".repeat(40), 200, 13);
    expect(wrapped).toBeGreaterThan(one);
  });

  test("counts a hard break as a line", () => {
    expect(noteTextHeight("a\nb", 400, 13)).toBeCloseTo(
      noteTextHeight("a", 400, 13) * 2,
      6,
    );
  });
});
