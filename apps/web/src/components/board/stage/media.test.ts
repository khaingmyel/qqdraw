import { describe, expect, test } from "bun:test";
import type { SceneFile } from "@qqdraw/shared";
import { latexOf, toBinaryFile } from "./media";

describe("toBinaryFile", () => {
  test("carries the fields the canvas file type needs", () => {
    const file: SceneFile = {
      id: "f1",
      mimeType: "image/png",
      dataURL: "data:image/png;base64,AAAA",
      created: 1_700_000_000_000,
      version: 3,
    };

    expect(toBinaryFile(file)).toMatchObject({
      id: "f1",
      mimeType: "image/png",
      dataURL: "data:image/png;base64,AAAA",
      created: 1_700_000_000_000,
      version: 3,
    });
  });
});

describe("latexOf", () => {
  test("finds the TeX line a plot was drawn for", () => {
    expect(latexOf({ qqdraw: { recognition: { latex: "y = x^2" } } })).toBe(
      "y = x^2",
    );
  });

  test("each missing level is undefined, not a throw", () => {
    expect(latexOf(undefined)).toBeUndefined();
    expect(latexOf(null)).toBeUndefined();
    expect(latexOf("nope")).toBeUndefined();
    expect(latexOf({})).toBeUndefined();
    expect(latexOf({ qqdraw: {} })).toBeUndefined();
    expect(latexOf({ qqdraw: { recognition: {} } })).toBeUndefined();
  });

  test("an empty or non-string latex is not a title", () => {
    expect(latexOf({ qqdraw: { recognition: { latex: "" } } })).toBeUndefined();
    expect(latexOf({ qqdraw: { recognition: { latex: 5 } } })).toBeUndefined();
  });
});
