import { describe, expect, test } from "bun:test";
import type { GraphSpec } from "@qqdraw/shared";
import { graphPreview, svgDataUrl } from "./graph";

const spec = (overrides: Partial<GraphSpec> = {}): GraphSpec => ({
  expression: "x",
  variables: [],
  values: {},
  xMin: -10,
  xMax: 10,
  ...overrides,
});

describe("svgDataUrl", () => {
  test("builds a base64 data URL that decodes back to the same SVG", () => {
    const svg = '<svg><text>y = x² · é</text></svg>';
    const url = svgDataUrl(svg);

    const prefix = "data:image/svg+xml;base64,";
    expect(url.startsWith(prefix)).toBe(true);

    // `btoa` only took Latin-1 on the way in, so decode the UTF-8 bytes back.
    const binary = atob(url.slice(prefix.length));
    const decoded = new TextDecoder().decode(
      Uint8Array.from(binary, (char) => char.charCodeAt(0)),
    );
    expect(decoded).toBe(svg);
  });
});

describe("graphPreview", () => {
  test("a drawable curve becomes a picture and the window it was drawn in", () => {
    const preview = graphPreview(spec());

    expect(preview).not.toBeNull();
    expect(preview?.dataUrl.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(preview?.width).toBeGreaterThan(0);
    expect(preview?.height).toBeGreaterThan(0);
    expect(preview?.view.xMin).toBe(-10);
    expect(preview?.view.xMax).toBe(10);
  });

  test("a title is passed through without changing the answer", () => {
    expect(graphPreview(spec(), "y = x")).not.toBeNull();
  });

  test("an expression that is not a function of x has no curve", () => {
    expect(graphPreview(spec({ expression: "2 + 3" }))).toBeNull();
  });

  test("an unparseable expression has no curve rather than throwing", () => {
    expect(graphPreview(spec({ expression: "x +" }))).toBeNull();
  });
});
