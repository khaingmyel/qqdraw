import { describe, expect, test } from "bun:test";
import { CLOUD_PROBABILITY, decideDomain, domainGuidance } from "./domain";
import type { SystemOneTransport, WireResult } from "./system-one";

/** A transport that answers the one question and keeps what it was asked. */
function answering(probability: number) {
  const calls: Parameters<SystemOneTransport["systemOne"]>[0][] = [];

  const transport: SystemOneTransport = {
    async systemOne(request) {
      calls.push(request);
      return {
        model: "jev-test",
        answers: { cloud: { type: "noul", noul: probability } },
        usage: { input_tokens: 12, output_tokens: 0 },
      } as WireResult;
    },
  };

  return { transport, calls };
}

/** A transport that answers with something that is not a Noul. */
const silent: SystemOneTransport = {
  async systemOne() {
    return { model: "jev-test", answers: {}, usage: null } as WireResult;
  },
};

describe("decideDomain", () => {
  test("settles a request that names cloud infrastructure without asking", async () => {
    const { transport, calls } = answering(0);

    for (const prompt of [
      "draw our AWS architecture",
      "the VPC layout for the payments service",
      "kubernetes cluster for the api",
      "a cloud architecture for a video site",
      "network diagram of the office",
    ]) {
      const hint = await decideDomain(prompt, undefined, { transport });

      expect(hint).toEqual({ domain: "cloud", probability: 1, source: "named" });
    }

    // A named request costs no round trip.
    expect(calls).toHaveLength(0);
  });

  test("leaves an ordinary request to the model", async () => {
    const { transport, calls } = answering(0.1);

    // Neither of these is about deployment, and neither names a product.
    expect(
      await decideDomain("the architecture of Shopify", undefined, { transport }),
    ).toBeNull();
    expect(
      await decideDomain("integrate x cos x", undefined, { transport }),
    ).toBeNull();

    expect(calls).toHaveLength(2);
  });

  test("takes a confident answer, and says nothing below the threshold", async () => {
    const sure = answering(0.92);
    expect(
      await decideDomain("where does the order service run", undefined, {
        transport: sure.transport,
      }),
    ).toEqual({ domain: "cloud", probability: 0.92, source: "model" });

    const unsure = answering(CLOUD_PROBABILITY - 0.01);
    expect(
      await decideDomain("where does the order service run", undefined, {
        transport: unsure.transport,
      }),
    ).toBeNull();
  });

  test("takes the threshold as inclusive at the useful end", async () => {
    const exactly = answering(CLOUD_PROBABILITY);
    expect(
      await decideDomain("where does the order service run", undefined, {
        transport: exactly.transport,
      }),
    ).not.toBeNull();
  });

  test("asks one question, naming the request", async () => {
    const { transport, calls } = answering(0.9);
    await decideDomain("where does the order service run", undefined, {
      transport,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.state).toEqual({
      request: "where does the order service run",
    });
    expect(Object.keys(calls[0]!.questions)).toEqual(["cloud"]);
  });

  test("raises when the answer is missing, rather than reading it as no domain", async () => {
    // "could not ask" and "not deployment" must not look the same to the caller.
    await expect(
      decideDomain("where does the order service run", undefined, {
        transport: silent,
      }),
    ).rejects.toThrow();
  });

  test("asks nothing once the turn has been cancelled", async () => {
    const { transport, calls } = answering(0.9);
    const aborted = new AbortController();
    aborted.abort();

    expect(
      await decideDomain("where does the order service run", aborted.signal, {
        transport,
      }),
    ).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("domainGuidance", () => {
  const cloud = domainGuidance("cloud");

  test("teaches the boundary syntax, which is the thing it adds", () => {
    expect(cloud).toContain("subgraph");
    // A boundary with no example is a rule a model has to guess the shape of.
    expect(cloud).toContain("end");
  });

  test("says where things run, and what to leave outside", () => {
    expect(cloud).toContain("where things run");
    expect(cloud.toLowerCase()).toContain("availability zone");
    // The point of a boundary is that something is outside it.
    expect(cloud.toLowerCase()).toContain("outside");
  });

  test("names the shapes it can actually draw", () => {
    expect(cloud).toContain("A[(");
    expect(cloud).toContain("A>");
  });

  test("forbids decoration, which is what makes an architecture look generic", () => {
    const text = cloud.toLowerCase();
    expect(text).toContain("legend");
    expect(text).toContain("logo");
  });

  test("tells the planner to ignore it when the request is not about deployment", () => {
    // The section is injected on a judgement, and a judgement can be wrong; it
    // must not bend an answer that was never about infrastructure.
    expect(cloud.toLowerCase()).toContain("ignore all of the above");
  });
});
