import { describe, expect, test } from "bun:test";
import { CLOUD_PROBABILITY, domainGuidance, namedDomain } from "./domain";

describe("namedDomain", () => {
  test("settles a request that names cloud infrastructure without judging it", () => {
    for (const prompt of [
      "draw our AWS architecture",
      "the VPC layout for the payments service",
      "kubernetes cluster for the api",
      "a cloud architecture for a video site",
      "network diagram of the office",
    ]) {
      expect(namedDomain(prompt)).toBe("cloud");
    }
  });

  test("leaves an ordinary request to the model", () => {
    // Neither of these is about deployment, and neither names a product.
    expect(namedDomain("the architecture of Shopify")).toBeNull();
    expect(namedDomain("integrate x cos x")).toBeNull();
    expect(namedDomain("a sequence diagram of signing in")).toBeNull();
  });

  test("does not fire on a word that merely contains a product name", () => {
    // "lambda" is a calculus as often as a function, and "region" is anywhere.
    expect(namedDomain("the lambda calculus")).toBeNull();
    expect(namedDomain("our region's sales plan")).toBeNull();
  });
});

describe("one threshold", () => {
  test("is a probability, not a confidence, so it sits where a person would put it", () => {
    expect(CLOUD_PROBABILITY).toBeGreaterThan(0.5);
    expect(CLOUD_PROBABILITY).toBeLessThan(1);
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
