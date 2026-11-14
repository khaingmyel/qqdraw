import { describe, expect, test } from "bun:test";
import {
  MAX_AGENT_PROMPT_LENGTH,
  MAX_ANNOTATION_BODY_LENGTH,
  MAX_ELEMENT_BYTES,
  MAX_FILES_PER_MESSAGE,
  MAX_VIEWPORT_BOUNDS,
  isTurnInFlight,
  parseClientMessage,
  type AgentTurn,
  type AgentTurnState,
} from "./protocol";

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

  test("rejects an element larger than the wire will carry", () => {
    const result = parseClientMessage({
      t: "elements",
      elements: [
        {
          id: "e1",
          type: "text",
          version: 1,
          versionNonce: 2,
          text: "x".repeat(MAX_ELEMENT_BYTES),
        },
      ],
    });

    expect(result.ok).toBe(false);
  });

  test("keeps an element that is merely large", () => {
    const result = parseClientMessage({
      t: "elements",
      elements: [
        {
          id: "e1",
          type: "freedraw",
          version: 1,
          versionNonce: 2,
          points: Array.from({ length: 2000 }, (_, index) => [index, index]),
        },
      ],
    });

    expect(result.ok).toBe(true);
  });

  test("rejects a file that is not an image", () => {
    const result = parseClientMessage({
      t: "files",
      files: [
        {
          id: "f",
          mimeType: "text/html",
          dataURL: "data:text/html;base64,PHNjcmlwdD4=",
        },
      ],
    });

    expect(result.ok).toBe(false);
  });

  test("normalises the media type of an accepted file", () => {
    const result = parseClientMessage({
      t: "files",
      files: [
        {
          id: "f",
          mimeType: " IMAGE/PNG ",
          dataURL: "data:image/png;base64,AAAA",
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "files") {
      expect(result.value.files[0]?.mimeType).toBe("image/png");
    }
  });

  test("accepts starting and stopping a follow", () => {
    const start = parseClientMessage({
      t: "follow",
      target: "socket-1",
      action: "follow",
    });
    expect(start.ok).toBe(true);
    if (start.ok && start.value.t === "follow") {
      expect(start.value).toEqual({
        t: "follow",
        target: "socket-1",
        action: "follow",
      });
    }

    // An unfollow names the connection, so the right peer stops pushing.
    const stop = parseClientMessage({
      t: "follow",
      target: "socket-1",
      action: "unfollow",
    });
    expect(stop.ok).toBe(true);
  });

  test("rejects a follow with no target or an unknown action", () => {
    expect(parseClientMessage({ t: "follow", action: "follow" }).ok).toBe(false);
    expect(
      parseClientMessage({ t: "follow", target: null, action: "follow" }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({ t: "follow", target: "socket-1", action: "maybe" })
        .ok,
    ).toBe(false);
  });

  test("accepts a viewport and keeps only its four numbers", () => {
    const result = parseClientMessage({
      t: "viewport",
      bounds: { x: -100, y: 20, width: 800, height: 600, extra: "drop me" },
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "viewport") {
      expect(result.value.bounds).toEqual({
        x: -100,
        y: 20,
        width: 800,
        height: 600,
      });
    }
  });

  test("rejects a viewport that is not a usable rectangle", () => {
    const rejected = [
      { x: 0, y: 0, width: 0, height: 600 },
      { x: 0, y: 0, width: 800, height: -1 },
      { x: Number.NaN, y: 0, width: 800, height: 600 },
      { x: 0, y: 0, width: 800 },
      { x: MAX_VIEWPORT_BOUNDS + 1, y: 0, width: 800, height: 600 },
    ];

    for (const bounds of rejected) {
      expect(parseClientMessage({ t: "viewport", bounds }).ok).toBe(false);
    }
  });

  test("accepts an ask and collapses the whitespace in its prompt", () => {
    const result = parseClientMessage({
      t: "ask",
      prompt: "  build me   a diagram of Shopify ",
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "ask") {
      expect(result.value.prompt).toBe("build me a diagram of Shopify");
    }
  });

  test("rejects an ask with no prompt", () => {
    for (const prompt of ["", "   ", 7, undefined]) {
      expect(parseClientMessage({ t: "ask", prompt }).ok).toBe(false);
    }
  });

  test("rejects an ask longer than a sentence or two", () => {
    const result = parseClientMessage({
      t: "ask",
      prompt: "a".repeat(MAX_AGENT_PROMPT_LENGTH + 1),
    });

    expect(result.ok).toBe(false);
  });

  test("carries the viewport an ask was made from", () => {
    const result = parseClientMessage({
      t: "ask",
      prompt: "checkout",
      viewport: { x: 10, y: 20, width: 800, height: 600 },
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "ask") {
      expect(result.value.viewport).toEqual({
        x: 10,
        y: 20,
        width: 800,
        height: 600,
      });
    }
  });

  test("accepts an ask from a client that does not say where it is looking", () => {
    const result = parseClientMessage({ t: "ask", prompt: "checkout" });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "ask") {
      expect(result.value.viewport).toBeUndefined();
    }
  });

  test("rejects an ask whose viewport is not a real rectangle", () => {
    const rejected = [
      "everywhere",
      null,
      { x: 0, y: 0, width: 0, height: 10 },
      { x: 0, y: 0, width: -5, height: 10 },
      { x: Number.NaN, y: 0, width: 10, height: 10 },
      { x: 0, y: 0, width: MAX_VIEWPORT_BOUNDS + 1, height: 10 },
    ];

    for (const viewport of rejected) {
      expect(parseClientMessage({ t: "ask", prompt: "checkout", viewport }).ok).toBe(
        false,
      );
    }
  });

  test("carries a plan the client composed itself", () => {
    const result = parseClientMessage({
      t: "ask",
      prompt: "retrospective",
      plan: { mode: "scaffold", scaffold: { template: "retro" } },
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "ask") {
      expect(result.value.plan).toEqual({
        mode: "scaffold",
        scaffold: { template: "retro" },
      });
    }
  });

  test("keeps the title a plan gives its template", () => {
    const result = parseClientMessage({
      t: "ask",
      prompt: "retrospective",
      plan: {
        mode: "scaffold",
        scaffold: { template: "retro", title: "  Sprint   12  " },
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "ask") {
      expect(result.value.plan?.scaffold.title).toBe("Sprint 12");
    }
  });

  test("refuses a plan for a template this build cannot draw", () => {
    // A tab left open across a deploy: the template it names no longer exists,
    // and the honest answer is a refusal rather than a turn that draws something
    // else or a model call spent on a blank template.
    const result = parseClientMessage({
      t: "ask",
      prompt: "retrospective",
      plan: { mode: "scaffold", scaffold: { template: "swimlane" } },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("retro");
  });

  test("refuses a plan in a mode that is not a scaffold", () => {
    const rejected = [
      "retro",
      null,
      {},
      { mode: "sketch", scaffold: { template: "retro" } },
      { mode: "scaffold" },
      { mode: "scaffold", scaffold: "retro" },
      { mode: "scaffold", scaffold: { template: 7 } },
      { mode: "scaffold", scaffold: { template: "retro", title: 12 } },
    ];

    for (const plan of rejected) {
      expect(parseClientMessage({ t: "ask", prompt: "retro", plan }).ok).toBe(false);
    }
  });

  test("still needs a prompt when it carries a plan", () => {
    // The prompt is what the turn is recorded and replayed as, even when no
    // model reads it.
    const result = parseClientMessage({
      t: "ask",
      prompt: "  ",
      plan: { mode: "scaffold", scaffold: { template: "retro" } },
    });

    expect(result.ok).toBe(false);
  });

  test("accepts a cancel, which names nothing because it names the connection", () => {
    // A cancel cannot be aimed at somebody else's turn: the handler reads the
    // socket's own controller, so "mine" is the only thing it can mean.
    const result = parseClientMessage({ t: "cancel" });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.t).toBe("cancel");
  });

  test("accepts an undo naming the turn to take back", () => {
    const result = parseClientMessage({ t: "revert", requestId: "req-1" });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "revert") {
      expect(result.value.requestId).toBe("req-1");
    }
  });

  test("refuses an undo with no turn to name", () => {
    // No id, an empty id, or an id long enough to be a payload rather than a
    // key: all of them would tombstone nothing, or be worth refusing outright.
    for (const requestId of [undefined, "", 42, "x".repeat(65)]) {
      expect(parseClientMessage({ t: "revert", requestId }).ok).toBe(false);
    }
  });

  test("accepts admitting or refusing a guest at the door", () => {
    for (const t of ["approve", "deny"] as const) {
      const result = parseClientMessage({ t, socketId: "socket-1" });
      expect(result.ok).toBe(true);
      if (result.ok && (result.value.t === "approve" || result.value.t === "deny")) {
        expect(result.value).toEqual({ t, socketId: "socket-1" });
      }
    }
  });

  test("refuses a knock decision that names no connection", () => {
    // The server looks the id up in the queue it kept; anything that is not a
    // short string could not be a key in it.
    for (const socketId of [undefined, "", 42, null, "x".repeat(129)]) {
      expect(parseClientMessage({ t: "approve", socketId }).ok).toBe(false);
      expect(parseClientMessage({ t: "deny", socketId }).ok).toBe(false);
    }
  });
});

describe("parseClientMessage: comments and chat", () => {
  test("accepts a root comment and normalises its body", () => {
    const result = parseClientMessage({
      t: "comment",
      id: "c1",
      x: 120,
      y: -40,
      body: "  move this left  \n",
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "comment") {
      expect(result.value).toMatchObject({ id: "c1", x: 120, y: -40 });
      expect(result.value.parentId).toBeNull();
      expect(result.value.body).toBe("move this left");
    }
  });

  test("accepts a reply that names its parent", () => {
    const result = parseClientMessage({
      t: "comment",
      id: "c2",
      parentId: "c1",
      x: 0,
      y: 0,
      body: "agreed",
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "comment") {
      expect(result.value.parentId).toBe("c1");
    }
  });

  test("keeps newlines inside a body", () => {
    const result = parseClientMessage({
      t: "comment",
      id: "c1",
      x: 0,
      y: 0,
      body: "line one\nline two",
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "comment") {
      expect(result.value.body).toBe("line one\nline two");
    }
  });

  test("rejects an empty or oversized comment", () => {
    const base = { t: "comment", id: "c1", x: 0, y: 0 };
    for (const body of ["", "   ", 7, "a".repeat(MAX_ANNOTATION_BODY_LENGTH + 1)]) {
      expect(parseClientMessage({ ...base, body }).ok).toBe(false);
    }
  });

  test("rejects a comment with no real position", () => {
    const result = parseClientMessage({
      t: "comment",
      id: "c1",
      x: "nope",
      y: 0,
      body: "hi",
    });

    expect(result.ok).toBe(false);
  });

  test("rejects a position that would fly off the board", () => {
    const result = parseClientMessage({
      t: "comment",
      id: "c1",
      x: MAX_VIEWPORT_BOUNDS * 2,
      y: 0,
      body: "hi",
    });

    expect(result.ok).toBe(false);
  });

  test("accepts a resolve and a delete", () => {
    expect(
      parseClientMessage({ t: "comment-resolve", id: "c1", resolved: true }).ok,
    ).toBe(true);
    expect(parseClientMessage({ t: "comment-delete", id: "c1" }).ok).toBe(true);
  });

  test("rejects a resolve without a boolean", () => {
    expect(
      parseClientMessage({ t: "comment-resolve", id: "c1", resolved: "yes" }).ok,
    ).toBe(false);
  });

  test("accepts a chat line and trims it", () => {
    const result = parseClientMessage({
      t: "chat",
      id: "m1",
      body: "  hello everyone  ",
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "chat") {
      expect(result.value.body).toBe("hello everyone");
    }
  });

  test("rejects an empty chat line", () => {
    expect(parseClientMessage({ t: "chat", id: "m1", body: "  " }).ok).toBe(false);
  });

  test("asks for the newest page of history with a null cursor", () => {
    for (const before of [null, undefined]) {
      const result = parseClientMessage({ t: "chat-history", before });
      expect(result.ok).toBe(true);
      if (result.ok && result.value.t === "chat-history") {
        expect(result.value.before).toBeNull();
      }
    }
  });

  test("accepts a cursor naming the oldest line held", () => {
    const result = parseClientMessage({
      t: "chat-history",
      before: { createdAt: "2026-01-01T00:00:00.000Z", id: "m1" },
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "chat-history") {
      expect(result.value.before).toEqual({
        createdAt: "2026-01-01T00:00:00.000Z",
        id: "m1",
      });
    }
  });

  test("normalises a cursor timestamp to the form rows are stored in", () => {
    const result = parseClientMessage({
      t: "chat-history",
      before: { createdAt: "2026-01-01T05:30:00+05:30", id: "m1" },
    });

    expect(result.ok).toBe(true);
    if (result.ok && result.value.t === "chat-history") {
      expect(result.value.before?.createdAt).toBe("2026-01-01T00:00:00.000Z");
    }
  });

  test("rejects a cursor that could not be a row", () => {
    const rejected = [
      "yesterday",
      { createdAt: "not a date", id: "m1" },
      { createdAt: "2026-01-01T00:00:00.000Z" },
      { createdAt: "2026-01-01T00:00:00.000Z", id: "" },
      { createdAt: 0, id: "m1" },
    ];

    for (const before of rejected) {
      expect(parseClientMessage({ t: "chat-history", before }).ok).toBe(false);
    }
  });
});

/**
 * One definition of "an agent is busy", shared by the room that enforces it and
 * every surface that explains it.
 */
describe("isTurnInFlight", () => {
  const turn = (state: AgentTurnState): AgentTurn => ({
    requestId: "req-1",
    by: "user-alice",
    state,
    nodes: [],
  });

  test("is true only while the turn is still going", () => {
    for (const state of ["thinking", "partitioning", "drawing"] as const) {
      expect(isTurnInFlight(turn(state))).toBe(true);
    }
  });

  test("is false for every state a turn can finish in", () => {
    // The room keeps a finished turn so a late arrival can see it. Reading that
    // as "busy" is what held the board after the first request.
    for (const state of ["done", "failed", "cancelled", "reverted"] as const) {
      expect(isTurnInFlight(turn(state))).toBe(false);
    }
  });

  test("is false when there is no turn at all", () => {
    expect(isTurnInFlight(null)).toBe(false);
    expect(isTurnInFlight(undefined)).toBe(false);
  });
});
