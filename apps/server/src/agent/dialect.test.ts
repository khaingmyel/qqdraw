import { describe, expect, test } from "bun:test";
import { DIALECTS, dialectHintText, namedDialect } from "./dialect";

describe("DIALECTS", () => {
  test("has no duplicate ids", () => {
    expect(new Set(DIALECTS.map((entry) => entry.id)).size).toBe(DIALECTS.length);
  });

  test("describes every dialect, because the description is the criteria", () => {
    for (const entry of DIALECTS) {
      expect(entry.name.trim().length).toBeGreaterThan(0);
      expect(entry.description.trim().length).toBeGreaterThan(40);
    }
  });

  test("offers only what the builders can draw", () => {
    expect(DIALECTS.map((entry) => entry.id).sort()).toEqual([
      "entity_relationship",
      "flowchart",
      "sequence",
      "state",
    ]);
  });
});

describe("namedDialect", () => {
  test("reads a dialect the request names outright", () => {
    expect(namedDialect("draw a sequence diagram of signing in")).toBe("sequence");
    expect(namedDialect("a flowchart for checkout")).toBe("flowchart");
    expect(namedDialect("Flow chart of the refunds process")).toBe("flowchart");
    // People paste the header they have seen in Mermaid.
    expect(namedDialect("sequenceDiagram for the login")).toBe("sequence");
    expect(namedDialect("an ER diagram of the shop")).toBe(
      "entity_relationship",
    );
    expect(namedDialect("the ERD for billing")).toBe("entity_relationship");
    expect(namedDialect("an entity-relationship diagram")).toBe(
      "entity_relationship",
    );
    expect(namedDialect("a state machine for a traffic light")).toBe("state");
    expect(namedDialect("the state diagram of an order")).toBe("state");
  });

  test("leaves an ordinary request alone", () => {
    expect(namedDialect("the architecture of Shopify")).toBeNull();
    expect(namedDialect("how a bill becomes law")).toBeNull();
  });

  test("refuses to choose when the request names both", () => {
    // "a flowchart of the sequence" is a real sentence, and guessing which
    // noun was meant is worse than leaving the choice to the planner.
    expect(namedDialect("a flowchart of the sequence diagram")).toBeNull();
  });

  test("does not fire on a word that merely contains it", () => {
    expect(namedDialect("flowcharting is fun")).toBeNull();
  });
});

describe("dialectHintText", () => {
  test("names the dialect", () => {
    expect(dialectHintText("sequence")).toContain("a sequence diagram");
    expect(dialectHintText("flowchart")).toContain("a flowchart");
    // The name decides the article; "a entity-relationship" reads as a bug.
    expect(dialectHintText("entity_relationship")).toContain(
      "an entity-relationship diagram",
    );
    expect(dialectHintText("state")).toContain("a state diagram");
  });

  test("leaves the planner free to disagree", () => {
    const text = dialectHintText("sequence");

    expect(text).toContain("unless the request plainly says otherwise");
    expect(text).toContain("ignore this if the request is a sketch, a scaffold or an edit");
  });
});
