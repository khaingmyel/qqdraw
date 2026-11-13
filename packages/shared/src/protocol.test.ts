import { describe, expect, test } from "bun:test";
import { MAX_FILES_PER_MESSAGE, parseClientMessage } from "./protocol";

function json(value: unknown): string {
  return JSON.stringify(value);
}

describe("parseClientMessage", () => {
  test("accepts a JSON string frame", () => {
    const result = parseClientMessage(
      json({ t: "hello", boardId: "board-1", user: { userId: "u1", name: "Ada" } }),
    );

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "hello") {
      expect(result.value.user.name).toBe("Ada");
    }
  });

  test("accepts an already-parsed frame (Elysia parses text frames)", () => {
    const result = parseClientMessage({
      t: "hello",
      boardId: "board-1",
      user: { userId: "u1", name: "Ada" },
    });

    expect(result.ok).toBe(true);
  });

  test("rejects invalid JSON", () => {
    const result = parseClientMessage("not json");
    expect(result.ok).toBe(false);
  });

  test("rejects unknown message types", () => {
    const result = parseClientMessage({ t: "hack" });
    expect(result.ok).toBe(false);
  });

  test("rejects a hello with a missing user", () => {
    const result = parseClientMessage({ t: "hello", boardId: "b" });
    expect(result.ok).toBe(false);
  });

  test("normalises optional element fields", () => {
    const result = parseClientMessage(json({
      t: "elements",
      elements: [{ id: "e1", type: "rectangle", version: 1, versionNonce: 2 }],
    }));

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "elements") {
      expect(result.value.elements[0]).toMatchObject({
        index: null,
        isDeleted: false,
      });
    }
  });

  test("rejects elements without a numeric version", () => {
    const result = parseClientMessage({
      t: "elements",
      elements: [{ id: "e1", type: "rectangle", version: "1", versionNonce: 2 }],
    });

    expect(result.ok).toBe(false);
  });

  test("clamps presence to the expected shape", () => {
    const result = parseClientMessage({
      t: "presence",
      pointer: { x: "nope", y: 5 },
      button: "sideways",
      selectedElementIds: ["a", 2, "b"],
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "presence") {
      expect(result.value.pointer).toEqual({ x: 0, y: 5 });
      expect(result.value.button).toBe("up");
      expect(result.value.selectedElementIds).toEqual(["a", "b"]);
    }
  });

  test("keeps the peer's active tool on its pointer", () => {
    const result = parseClientMessage({
      t: "presence",
      pointer: { x: 12, y: 34, tool: "rectangle" },
      button: "up",
      selectedElementIds: [],
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "presence") {
      expect(result.value.pointer).toEqual({ x: 12, y: 34, tool: "rectangle" });
    }
  });

  test("drops a tool the canvas cannot draw", () => {
    const result = parseClientMessage({
      t: "presence",
      pointer: { x: 12, y: 34, tool: "death-ray" },
      button: "up",
      selectedElementIds: [],
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "presence") {
      // Unknown tools fall back to plain pointing rather than being forwarded.
      expect(result.value.pointer).toEqual({ x: 12, y: 34 });
    }
  });

  test("rejects files that are not data URLs", () => {
    const result = parseClientMessage({
      t: "files",
      files: [{ id: "f", mimeType: "image/png", dataURL: "https://x/y.png" }],
    });

    expect(result.ok).toBe(false);
  });

  test("caps the number of files in a single message", () => {
    const result = parseClientMessage({
      t: "files",
      files: Array.from({ length: MAX_FILES_PER_MESSAGE + 1 }, (_, index) => ({
        id: `f${index}`,
        mimeType: "image/png",
        dataURL: "data:image/png;base64,AAAA",
      })),
    });

    expect(result.ok).toBe(false);
  });
});
