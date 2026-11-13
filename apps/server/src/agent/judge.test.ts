import { describe, expect, test } from "bun:test";
import {
  FITS_NO,
  FITS_YES,
  PLACE_PROBABILITY,
  outcomeFor,
  resolveFacets,
  type JudgeItem,
  type JudgeTransport,
} from "./judge";

describe("outcomeFor", () => {
  test("places a confident answer with a confident fit", () => {
    expect(outcomeFor(0.9, 0.95)).toBe("place");
  });

  test("places an unsure fit visibly, not silently", () => {
    expect(outcomeFor(0.9, 0.5)).toBe("place-uncertain");
  });

  test("files nothing when the label fits no facet", () => {
    expect(outcomeFor(0.99, 0.05)).toBe("unfiled");
  });

  test("files nothing when the chosen facet is not likely enough", () => {
    expect(outcomeFor(0.4, 0.95)).toBe("unfiled");
  });

  test("treats the thresholds as inclusive at the useful end", () => {
    expect(outcomeFor(PLACE_PROBABILITY, FITS_YES)).toBe("place");
    expect(outcomeFor(PLACE_PROBABILITY, FITS_YES - 0.01)).toBe("place-uncertain");
    expect(outcomeFor(0.99, FITS_NO)).toBe("unfiled");
  });
});

/** A transport that answers from a table and counts how often it was asked. */
function stubTransport(answers: Record<string, unknown>) {
  let calls = 0;

  const transport: JudgeTransport = {
    async systemOne() {
      calls += 1;
      return {
        model: "jev-test",
        answers: answers as never,
        usage: { input_tokens: 42, output_tokens: 0 },
      };
    },
  };

  return { transport, calls: () => calls };
}

function choiceAnswer(option: string, probability: number) {
  return {
    type: "choice",
    choice: option,
    confidence: 0.5,
    probabilities: { [option]: probability },
  };
}

describe("resolveFacets", () => {
  test("does not call the model when every label resolves in code", async () => {
    const stub = stubTransport({});

    const result = await resolveFacets(
      [
        { id: "a", label: "typography" },
        { id: "b", label: "the grid I want" },
      ],
      { transport: stub.transport },
    );

    expect(stub.calls()).toBe(0);
    expect(result.model).toBeNull();
    expect(result.decisions.map((d) => d.option)).toEqual([
      "typography",
      "layout",
    ]);
  });

  test("asks only about the labels code could not settle, keeping their places", async () => {
    const stub = stubTransport({
      facet_0: choiceAnswer("colour", 0.88),
      fits_0: { type: "noul", noul: 0.93 },
    });

    const items: JudgeItem[] = [
      { id: "a", label: "typography" },
      { id: "b", label: "too corporate" },
      { id: "c", label: "the grid I want" },
    ];

    const result = await resolveFacets(items, { transport: stub.transport });

    expect(stub.calls()).toBe(1);
    expect(result.model).toBe("jev-test");

    // Only `b` was asked about, and it kept its place in the returned order.
    const [first, second, third] = result.decisions;
    expect(first).toMatchObject({ id: "a", option: "typography", source: "label" });
    expect(second).toMatchObject({
      id: "b",
      option: "colour",
      outcome: "place",
      source: "model",
      probability: 0.88,
      fits: 0.93,
    });
    expect(third).toMatchObject({ id: "c", option: "layout", source: "label" });
  });

  test("treats a failed answer as an error, never as 'nothing fits'", async () => {
    // Only one of the two required answers came back.
    const stub = stubTransport({ facet_0: choiceAnswer("colour", 0.9) });

    await expect(
      resolveFacets([{ id: "a", label: "too corporate" }], {
        transport: stub.transport,
      }),
    ).rejects.toThrow(/did not answer/);
  });

  test("leaves a blank label alone rather than asking about it", async () => {
    const stub = stubTransport({});

    const result = await resolveFacets([{ id: "a", label: "   " }], {
      transport: stub.transport,
    });

    expect(stub.calls()).toBe(0);
    expect(result.decisions[0]).toMatchObject({
      source: "unresolved",
      outcome: "unfiled",
    });
  });
});
