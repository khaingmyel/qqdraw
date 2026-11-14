import { describe, expect, test } from "bun:test";
import {
  layoutMath,
  MAX_MATH_NOTE,
  MAX_MATH_STEPS,
  MAX_MATH_TEX,
  parseMath,
  renderTex,
} from "./math";
import { ARTIFACT_PADDING, HEADER_HEIGHT } from "./layout";

/**
 * A calculation is the one thing on a board that the canvas cannot draw for
 * itself, so these tests are about the boundary rather than the artwork: what is
 * accepted, what is refused with a reason, and what a laid-out column measures.
 */

const PLAN = {
  title: "Solving 2x + 3 = 11",
  steps: [
    { tex: "2x + 3 = 11", note: "the equation" },
    { tex: "2x = 8", note: "subtract 3 from both sides" },
    { tex: "x = 4", note: "divide both sides by 2" },
  ],
};

describe("renderTex", () => {
  test("sets a line and reports the size of its glyphs", () => {
    const rendered = renderTex("E = mc^2");
    expect(rendered).not.toBeNull();
    expect(rendered!.width).toBeGreaterThan(0);
    expect(rendered!.height).toBeGreaterThan(0);
    expect(rendered!.svg.startsWith("<svg")).toBe(true);
  });

  test("writes the colour in, because an image cannot inherit one", () => {
    const rendered = renderTex("a + b")!;
    expect(rendered.svg).toContain("#1e1e1e");
    expect(rendered.svg).not.toContain("currentColor");
  });

  test("strips the global glyph counter so bytes are a function of the TeX", () => {
    const rendered = renderTex("\\frac{a}{b}")!;
    // MathJax numbers every glyph with a counter shared by the process, which
    // would make the same line produce different bytes on a rebuild.
    expect(rendered.svg).not.toMatch(/MJX-\d+-/);
    expect(rendered.svg).toContain("MJX-");
  });

  test("declares the namespaces its body uses, because an image is parsed as XML", () => {
    const rendered = renderTex("\\frac{a}{b}")!;

    expect(rendered.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    // MathJax refers to its glyphs as `xlink:href`. Rebuilding the root tag is
    // what makes this easy to lose, and an undeclared prefix is a parse error
    // for an `<img>` — a blank box, not a warning.
    if (rendered.svg.includes("xlink:")) {
      expect(rendered.svg).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    }
  });

  test("gives back nothing for a line it cannot set", () => {
    expect(renderTex("\\left( x")).toBeNull();
  });
});

describe("parseMath", () => {
  test("accepts a worked calculation", () => {
    const result = parseMath(PLAN);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plan.title).toBe("Solving 2x + 3 = 11");
    expect(result.plan.steps).toHaveLength(3);
    expect(result.plan.steps[0]).toEqual({
      tex: "2x + 3 = 11",
      note: "the equation",
    });
  });

  test("takes the title from the region when the answer omits it", () => {
    const result = parseMath(
      { steps: [{ tex: "x = 4" }] },
      { title: "Solving" },
    );

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.plan.title).toBe("Solving");
  });

  test("removes the delimiters a model wraps maths in", () => {
    for (const tex of ["$x = 4$", "$$x = 4$$", "\\[x = 4\\]"]) {
      const result = parseMath({ title: "T", steps: [{ tex }] });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.plan.steps[0]!.tex).toBe("x = 4");
    }
  });

  test("leaves a step without a note without one", () => {
    const result = parseMath({ title: "T", steps: [{ tex: "x = 4" }] });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.plan.steps[0]).toEqual({ tex: "x = 4" });
  });

  test("refuses an answer with no title", () => {
    const result = parseMath({ steps: [{ tex: "x = 4" }] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("title");
  });

  test("refuses an empty working", () => {
    expect(parseMath({ title: "T", steps: [] }).ok).toBe(false);
    expect(parseMath({ title: "T", steps: "x = 4" }).ok).toBe(false);
  });

  test("refuses more lines than a board has room for", () => {
    const steps = Array.from({ length: MAX_MATH_STEPS + 1 }, () => ({
      tex: "x = 4",
    }));

    const result = parseMath({ title: "T", steps });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(String(MAX_MATH_STEPS));
  });

  test("refuses a line longer than a line of TeX should be", () => {
    const result = parseMath({
      title: "T",
      steps: [{ tex: "x".repeat(MAX_MATH_TEX + 1) }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("steps[0].tex");
  });

  test("refuses a line it cannot set, naming the step", () => {
    const result = parseMath({
      title: "T",
      steps: [{ tex: "x = 4" }, { tex: "\\left( x" }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("steps[1].tex");
      expect(result.error).toContain("not maths the board can draw");
    }
  });

  test("refuses a command the board does not draw", () => {
    const result = parseMath({
      title: "T",
      steps: [{ tex: "\\notacommand{x}" }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("steps[0].tex");
  });

  test("refuses a note that is a sentence rather than a caption", () => {
    const result = parseMath({
      title: "T",
      steps: [{ tex: "x = 4", note: "n".repeat(MAX_MATH_NOTE + 1) }],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("note");
  });
});

describe("layoutMath", () => {
  test("stacks the lines under the heading without gaps or overlaps", () => {
    const parsed = parseMath(PLAN);
    if (!parsed.ok) throw new Error(parsed.error);

    const laid = layoutMath(parsed.plan);

    expect(laid.steps).toHaveLength(3);
    expect(laid.width).toBeGreaterThan(ARTIFACT_PADDING * 2);
    expect(laid.height).toBeGreaterThan(HEADER_HEIGHT);

    // Each line starts below the previous one and above the frame's bottom.
    let previous = HEADER_HEIGHT;
    for (const step of laid.steps) {
      expect(step.y).toBeGreaterThanOrEqual(previous);
      expect(step.y + step.height).toBeLessThanOrEqual(laid.height);
      previous = step.y + step.height;
    }
  });

  test("centres the maths and left-aligns the notes that introduce it", () => {
    const parsed = parseMath(PLAN);
    if (!parsed.ok) throw new Error(parsed.error);

    const laid = layoutMath(parsed.plan);

    for (const step of laid.steps) {
      // Whole board units, so a line can sit half a unit off centre.
      expect(Math.abs(step.x + step.width / 2 - laid.width / 2)).toBeLessThanOrEqual(1);
      expect(step.noteY).toBeDefined();
      expect(step.noteY!).toBeLessThan(step.y);
    }
  });

  test("does not invent a caption line for a step without a note", () => {
    const parsed = parseMath({ title: "T", steps: [{ tex: "x = 4" }] });
    if (!parsed.ok) throw new Error(parsed.error);

    const laid = layoutMath(parsed.plan);
    expect(laid.steps[0]!.noteY).toBeUndefined();
    expect(laid.steps[0]!.y).toBe(HEADER_HEIGHT);
  });

  test("is at least wide enough to read as a panel, not a strip", () => {
    const parsed = parseMath({ title: "T", steps: [{ tex: "x" }] });
    if (!parsed.ok) throw new Error(parsed.error);

    expect(layoutMath(parsed.plan).width).toBeGreaterThanOrEqual(320);
  });
});
