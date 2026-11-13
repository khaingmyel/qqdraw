import { describe, expect, test } from "bun:test";
import {
  DIALECTS,
  DIALECT_PROBABILITY,
  DIAGRAM_FITS_YES,
  decideDialect,
  dialectHintText,
  namedDialect,
} from "./dialect";
import type { SystemOneTransport, WireResult } from "./system-one";
import { env } from "../env.ts";

/** A transport that answers from a table and keeps what it was asked. */
function answering(choiceId: string, probability: number, fits: number) {
  const calls: Parameters<SystemOneTransport["systemOne"]>[0][] = [];

  const transport: SystemOneTransport = {
    async systemOne(request) {
      calls.push(request);

      const others = DIALECTS.filter((entry) => entry.id !== choiceId);
      const answers = Object.fromEntries(
        others.map((entry) => [entry.id, (1 - probability) / others.length]),
      );

      return {
        model: "jev-test",
        answers: {
          dialect: {
            type: "choice",
            choice: choiceId,
            confidence: 0.9,
            probabilities: { ...answers, [choiceId]: probability },
          },
          is_diagram: { type: "noul", noul: fits },
        },
        usage: { input_tokens: 20, output_tokens: 0 },
      } as WireResult;
    },
  };

  return { transport, calls };
}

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

describe("decideDialect", () => {
  test("settles a named dialect without asking the model", async () => {
    const { transport, calls } = answering("flowchart", 0.9, 0.9);

    const hint = await decideDialect("sequence diagram of login", undefined, {
      transport,
    });

    expect(calls).toHaveLength(0);
    expect(hint).toEqual({
      dialect: "sequence",
      probability: 1,
      source: "named",
    });
  });

  test("takes a confident answer about a diagram request", async () => {
    const { transport } = answering("sequence", 0.88, 0.93);

    const hint = await decideDialect(
      "what happens when a user signs in",
      undefined,
      { transport },
    );

    expect(hint).toEqual({
      dialect: "sequence",
      probability: 0.88,
      source: "model",
    });
  });

  test("says nothing when the request is probably a picture", async () => {
    // A cat is not a diagram, whatever the Choice was forced to pick.
    const { transport } = answering("flowchart", 0.62, 0.2);

    expect(
      await decideDialect("draw a cat", undefined, { transport }),
    ).toBeNull();
  });

  test("says nothing when the choice is not settled", async () => {
    const { transport } = answering("flowchart", 0.51, 0.95);

    expect(
      await decideDialect("coin: heads or tails", undefined, { transport }),
    ).toBeNull();
  });

  test("hints exactly at the thresholds", async () => {
    const atBoth = answering("sequence", DIALECT_PROBABILITY, DIAGRAM_FITS_YES);
    expect(
      (await decideDialect("x", undefined, { transport: atBoth.transport }))?.dialect,
    ).toBe("sequence");

    const justUnder = answering(
      "sequence",
      DIALECT_PROBABILITY - 0.01,
      DIAGRAM_FITS_YES,
    );
    expect(
      await decideDialect("x", undefined, { transport: justUnder.transport }),
    ).toBeNull();
  });

  test("raises a failed call rather than turning it into no hint", async () => {
    const transport: SystemOneTransport = {
      async systemOne() {
        throw new Error("connection refused");
      },
    };

    // The caller decides what a failed judgement means. Here it is the planner,
    // which draws anyway and logs the failure.
    await expect(
      decideDialect("sign in", undefined, { transport }),
    ).rejects.toThrow("connection refused");
  });

  test("raises when the model answers a dialect nobody offered", async () => {
    const { transport } = answering("gantt", 0.95, 0.95);

    await expect(
      decideDialect("x", undefined, { transport }),
    ).rejects.toThrow("nobody offered");
  });

  test("raises when an answer is missing", async () => {
    const transport: SystemOneTransport = {
      async systemOne() {
        return {
          model: "jev-test",
          answers: {},
          usage: null,
        } as WireResult;
      },
    };

    await expect(
      decideDialect("x", undefined, { transport }),
    ).rejects.toThrow("did not answer");
  });

  test("asks one question set, naming the request and the dialects", async () => {
    const { transport, calls } = answering("flowchart", 0.9, 0.9);
    const prompt = "how a bill becomes law";

    await decideDialect(prompt, undefined, { transport });

    expect(calls).toHaveLength(1);
    const request = calls[0]!;
    // The pinned model, so a change in judgement can be traced to a version.
    expect(request.model).toBe(env.typesafeModel);

    const state = request.state as {
      request: string;
      dialects: { id: string; description: string }[];
    };
    expect(state.request).toBe(prompt);
    expect(state.dialects.map((entry) => entry.id)).toEqual(
      DIALECTS.map((entry) => entry.id),
    );

    expect(Object.keys(request.questions).sort()).toEqual([
      "dialect",
      "is_diagram",
    ]);
  });

  test("asks nothing once the turn has been cancelled", async () => {
    const { transport, calls } = answering("flowchart", 0.9, 0.9);
    const controller = new AbortController();
    controller.abort();

    const hint = await decideDialect("the architecture of Shopify", controller.signal, {
      transport,
    });

    expect(hint).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("dialectHintText", () => {
  test("names the dialect", () => {
    expect(
      dialectHintText({ dialect: "sequence", probability: 0.9, source: "model" }),
    ).toContain("a sequence diagram");
    expect(
      dialectHintText({ dialect: "flowchart", probability: 0.9, source: "named" }),
    ).toContain("a flowchart");
    // The name decides the article; "a entity-relationship" reads as a bug.
    expect(
      dialectHintText({
        dialect: "entity_relationship",
        probability: 0.9,
        source: "model",
      }),
    ).toContain("an entity-relationship diagram");
    expect(
      dialectHintText({ dialect: "state", probability: 0.9, source: "named" }),
    ).toContain("a state diagram");
  });

  test("leaves the planner free to disagree", () => {
    const text = dialectHintText({
      dialect: "sequence",
      probability: 0.9,
      source: "model",
    });

    expect(text).toContain("unless the request plainly says otherwise");
    expect(text).toContain("ignore this if the request is a sketch or an edit");
  });
});
