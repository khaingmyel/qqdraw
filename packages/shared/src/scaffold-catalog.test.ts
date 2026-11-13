import { describe, expect, test } from "bun:test";
import {
  MAX_SCAFFOLD_ITEM,
  MAX_SCAFFOLD_LABEL,
  MAX_SCAFFOLD_SECTIONS,
  SCAFFOLDS,
  isScaffoldTemplate,
  scaffoldOption,
  type ScaffoldFamily,
} from "./scaffold-catalog";

/**
 * The catalog is a vocabulary shared by two producers — the agent that picks a
 * template from a request, and the gallery a person clicks in — so what is
 * asserted here is that it stays a vocabulary: one name per thing, and nothing
 * named that cannot be drawn.
 */
describe("the scaffold catalog", () => {
  test("names each template once", () => {
    const ids = SCAFFOLDS.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("describes every template well enough to be chosen", () => {
    for (const entry of SCAFFOLDS) {
      // A Choice's criteria are the description, so an empty one is a template
      // the judge can never pick for a good reason.
      expect(entry.name.length).toBeGreaterThan(1);
      expect(entry.description.length).toBeGreaterThan(40);
    }
  });

  test("gives every template a heading, or names its corners another way", () => {
    for (const entry of SCAFFOLDS) {
      if (entry.family === "axes") {
        // A 2×2's corners come from its axes, so it needs no headings at all.
        expect(entry.axes).toBeDefined();
        continue;
      }

      expect(entry.sections.length).toBeGreaterThan(0);
      expect(entry.sections.length).toBeLessThanOrEqual(MAX_SCAFFOLD_SECTIONS);
      for (const heading of entry.sections) {
        expect(heading.trim().length).toBeGreaterThan(0);
        expect(heading.length).toBeLessThanOrEqual(MAX_SCAFFOLD_LABEL);
      }
    }
  });

  test("gives axes only to the family that draws them", () => {
    for (const entry of SCAFFOLDS) {
      expect(Boolean(entry.axes)).toBe(entry.family === "axes");
    }
  });

  test("uses every family it declares, so no builder is speculative", () => {
    const used = new Set<ScaffoldFamily>(SCAFFOLDS.map((entry) => entry.family));

    // Each family is a builder in the server's geometry. A family with no
    // template is a builder nobody can reach; a template with no family is one
    // that cannot be drawn.
    expect([...used].sort()).toEqual(["axes", "columns", "radial", "spine"]);
  });

  test("keeps its caps in an order that means something", () => {
    // A note may be longer than a heading: one is read from a distance on a
    // board, the other is a label over a column.
    expect(MAX_SCAFFOLD_ITEM).toBeGreaterThan(MAX_SCAFFOLD_LABEL);
  });
});

describe("scaffoldOption", () => {
  test("returns the catalog entry for a template", () => {
    for (const entry of SCAFFOLDS) {
      expect(scaffoldOption(entry.id)).toBe(entry);
    }
  });
});

describe("isScaffoldTemplate", () => {
  test("accepts every id in the catalog", () => {
    for (const entry of SCAFFOLDS) {
      expect(isScaffoldTemplate(entry.id)).toBe(true);
    }
  });

  test("refuses a name that is not a template", () => {
    for (const value of ["", "retrospective", "swimlane", "RETRO"]) {
      expect(isScaffoldTemplate(value)).toBe(false);
    }
  });
});
