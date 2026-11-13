import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  LABEL_FACET_IDS,
  LABEL_MAX_LENGTH,
  LABEL_VOCABULARY,
  facetForLabel,
  normaliseLabel,
  readLabel,
  trimLabel,
} from "./labels";

describe("LABEL_VOCABULARY", () => {
  test("has no duplicate ids", () => {
    expect(new Set(LABEL_FACET_IDS).size).toBe(LABEL_FACET_IDS.length);
  });

  test("gives every facet a description, because it is the model's criteria", () => {
    for (const facet of LABEL_VOCABULARY) {
      expect(facet.description.trim().length).toBeGreaterThan(20);
      expect(facet.name.trim().length).toBeGreaterThan(0);
    }
  });

  test("covers every id exactly once", () => {
    expect(LABEL_VOCABULARY.map((facet) => facet.id)).toEqual([...LABEL_FACET_IDS]);
  });
});

describe("facetForLabel", () => {
  test("resolves a bare facet name", () => {
    expect(facetForLabel("typography")).toBe("typography");
  });

  test("resolves a name in any case, with punctuation", () => {
    expect(facetForLabel("  Typography!  ")).toBe("typography");
  });

  test("resolves an alias inside a sentence", () => {
    expect(facetForLabel("the grid I want")).toBe("layout");
    expect(facetForLabel("grainy paper texture")).toBe("texture");
  });

  test("does not match an alias inside a longer word", () => {
    // `icon` must not fire on `icons`-like words it merely appears within.
    expect(facetForLabel("biconvex")).toBeNull();
  });

  test("leaves a judgement alone when it names no facet", () => {
    // A good label that resolves to nothing is not a failure.
    expect(facetForLabel("too corporate")).toBeNull();
    expect(facetForLabel("feels like a 70s catalogue")).toBeNull();
  });

  test("ignores an empty label", () => {
    expect(facetForLabel("   ")).toBeNull();
  });
});

describe("normaliseLabel", () => {
  test("lowercases and turns punctuation into single spaces", () => {
    expect(normaliseLabel("Grid / Structure")).toBe("grid structure");
  });
});

describe("trimLabel", () => {
  test("collapses whitespace and enforces the cap", () => {
    expect(trimLabel("  a   b  ")).toBe("a b");
    expect(trimLabel("x".repeat(LABEL_MAX_LENGTH + 20))).toHaveLength(
      LABEL_MAX_LENGTH,
    );
  });
});

describe("readLabel", () => {
  test("reads a well-formed customData block", () => {
    expect(
      readLabel({ customData: { qqdraw: { label: "the grid I want", facet: "layout" } } }),
    ).toEqual({ label: "the grid I want", facet: "layout" });
  });

  test("drops a facet the vocabulary does not know", () => {
    expect(
      readLabel({ customData: { qqdraw: { label: "x", facet: "vibes" } } }),
    ).toEqual({ label: "x", facet: null });
  });

  test("survives elements with no customData at all", () => {
    expect(readLabel({})).toEqual({ label: null, facet: null });
    expect(readLabel({ customData: null })).toEqual({ label: null, facet: null });
    expect(readLabel({ customData: { qqdraw: "nope" } })).toEqual({
      label: null,
      facet: null,
    });
  });

  test("treats a blank label as absent, so the agent is asked to label it", () => {
    expect(readLabel({ customData: { qqdraw: { label: "   " } } }).label).toBeNull();
  });
});

describe("docs/labelling.md", () => {
  test("lists exactly the vocabulary the code ships", () => {
    const doc = readFileSync(
      new URL("../../../docs/labelling.md", import.meta.url),
      "utf8",
    );

    const section = doc.split("## The vocabulary")[1]?.split("\n## ")[0] ?? "";
    const documented = [...section.matchAll(/^\|\s*`([a-z-]+)`\s*\|/gm)].map(
      (match) => match[1]!,
    );

    // The guide is how people learn the convention, so it must not drift from
    // the ids the model is asked to choose between.
    expect([...documented].sort()).toEqual([...LABEL_FACET_IDS].sort());
  });
});
