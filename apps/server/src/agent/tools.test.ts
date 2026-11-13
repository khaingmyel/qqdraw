import { describe, expect, test } from "bun:test";
import { TOOLS, isTool, toolHintText, toolOption } from "./tools";

describe("TOOLS", () => {
  test("names each tool once", () => {
    expect(new Set(TOOLS.map((entry) => entry.id)).size).toBe(TOOLS.length);
  });

  test("describes every tool as what a request describes", () => {
    // The description is the Choice's criteria, so it has to say what the request
    // looks like rather than what the planner should do about it.
    for (const entry of TOOLS) {
      expect(entry.description.length).toBeGreaterThan(60);
      expect(entry.description.toLowerCase()).not.toContain("you should");
    }
  });

  test("offers only tools that have a mode to answer in", () => {
    // A tool with no builder is a hint towards an answer the server cannot draw.
    for (const entry of TOOLS) {
      expect(["scaffold", "diagram", "sketch", "edit"]).toContain(entry.mode);
    }
  });

  test("covers every mode the planner understands", () => {
    const modes = new Set(TOOLS.map((entry) => entry.mode));

    // Both halves matter: a mode nobody can reach is dead prompt text, and a tool
    // whose mode does not exist is a parse failure waiting for a real request.
    expect(modes).toEqual(new Set(["scaffold", "diagram", "sketch", "edit"]));
  });
});

describe("toolHintText", () => {
  test("names the tool and the mode to answer in", () => {
    expect(toolHintText("scaffold")).toContain("a planning scaffold");
    expect(toolHintText("scaffold")).toContain('mode "scaffold"');

    expect(toolHintText("sketch")).toContain("a picture");
    expect(toolHintText("sketch")).toContain('mode "sketch"');

    expect(toolHintText("edit")).toContain("a change to the board");
    expect(toolHintText("edit")).toContain('mode "edit"');
  });

  test("says a calculation is a diagram holding math", () => {
    const text = toolHintText("math");

    expect(text).toContain("a worked calculation");
    // The mode alone would send the planner looking for Mermaid.
    expect(text).toContain('mode "diagram"');
    expect(text).toContain('"math"');
  });

  test("leaves the planner free to disagree", () => {
    for (const entry of TOOLS) {
      expect(toolHintText(entry.id)).toContain(
        "unless the request plainly says otherwise",
      );
    }
  });
});

describe("toolOption", () => {
  test("returns the catalog entry for a tool", () => {
    expect(toolOption("scaffold").mode).toBe("scaffold");
  });
});

describe("isTool", () => {
  test("recognises a tool and rejects anything else", () => {
    expect(isTool("diagram")).toBe(true);
    expect(isTool("gantt")).toBe(false);
  });
});
