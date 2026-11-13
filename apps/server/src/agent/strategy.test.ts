import { describe, expect, test } from "bun:test";
import {
  STRATEGIES,
  isStrategy,
  strategyGuidance,
  strategyOption,
} from "./strategy";

describe("STRATEGIES", () => {
  test("names each strategy once", () => {
    expect(new Set(STRATEGIES.map((entry) => entry.id)).size).toBe(STRATEGIES.length);
  });

  test("describes what the person is trying to do, not how to draw it", () => {
    for (const entry of STRATEGIES) {
      expect(entry.name.trim().length).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(60);
    }
  });
});

describe("strategyGuidance", () => {
  test("gives every strategy a section of its own", () => {
    const sections = STRATEGIES.map((entry) => strategyGuidance(entry.id));

    for (const [index, section] of sections.entries()) {
      expect(section.length).toBeGreaterThan(200);
      // Each starts with a heading, because it is appended to a headed prompt.
      expect(section.startsWith("## ")).toBe(true);
      // And no two are the same paragraph under a different name.
      expect(sections.indexOf(section)).toBe(index);
    }
  });

  test("tells a critique to be specific, which is the failure mode", () => {
    const text = strategyGuidance("critique");

    expect(text.toLowerCase()).toContain("specific");
    expect(text).toContain("Communication");
  });

  test("tells a diverge not to judge, which is the failure mode there", () => {
    const text = strategyGuidance("diverge").toLowerCase();

    expect(text).toContain("judge nothing");
    expect(text).toContain("distinct");
  });

  test("forbids invented dates, which is what a roadmap generates", () => {
    const text = strategyGuidance("sequence").toLowerCase();

    expect(text).toContain("order is the answer");
    expect(text).toContain("invent");
  });

  test("says a comparison has to land on a recommendation", () => {
    const text = strategyGuidance("converge").toLowerCase();

    expect(text).toContain("recommendation");
    expect(text).toContain("weigh");
  });
});

describe("strategyOption", () => {
  test("returns the catalog entry for a strategy", () => {
    expect(strategyOption("critique").name).toBe("finding what is wrong");
  });
});

describe("isStrategy", () => {
  test("recognises a strategy and rejects anything else", () => {
    expect(isStrategy("diverge")).toBe(true);
    expect(isStrategy("brainstorm")).toBe(false);
  });
});
