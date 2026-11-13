import { describe, expect, test } from "bun:test";
import { dataUrlByteLength, decodeDataUrl, toDataUrl } from "./data-url.ts";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("decodeDataUrl", () => {
  test("reads a base64 payload into its type and bytes", () => {
    const decoded = decodeDataUrl(PNG);

    expect(decoded).not.toBeNull();
    expect(decoded!.mimeType).toBe("image/png");
    expect([...decoded!.bytes]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  });

  test("reads a percent-encoded payload, which is how SVGs often arrive", () => {
    const svg = `data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    )}`;

    const decoded = decodeDataUrl(svg);

    expect(decoded!.mimeType).toBe("image/svg+xml");
    expect(new TextDecoder().decode(decoded!.bytes)).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    );
  });

  test("refuses anything that is not a data URL", () => {
    expect(decodeDataUrl("https://example.com/x.png")).toBeNull();
    expect(decodeDataUrl("data:image/png;base64")).toBeNull();
  });

  test("round-trips through toDataUrl", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252]);

    const decoded = decodeDataUrl(toDataUrl("image/webp", bytes));

    expect(decoded!.mimeType).toBe("image/webp");
    expect([...decoded!.bytes]).toEqual([...bytes]);
  });

  test("measures base64 payloads exactly, without decoding them", () => {
    for (const length of [1, 2, 3, 4, 5, 100, 1001]) {
      const bytes = new Uint8Array(length).fill(7);
      expect(dataUrlByteLength(toDataUrl("image/png", bytes))).toBe(length);
    }
  });

  test("measures a percent-encoded payload as its encoded length", () => {
    const svg = "data:image/svg+xml,%3Csvg%2F%3E";
    expect(dataUrlByteLength(svg)).toBe("%3Csvg%2F%3E".length);
  });

  test("a string that is not a data URL measures nothing", () => {
    expect(dataUrlByteLength("https://example.com/x.png")).toBe(0);
  });
});
