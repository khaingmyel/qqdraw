import { describe, expect, test } from "bun:test";
import {
  MAX_PARTITION_REGIONS,
  parsePartition,
  slugRole,
  stubPartition,
} from "./partition";

function region(role: string, id = "a") {
  return {
    role,
    plan: {
      title: "Part",
      nodes: [{ id, label: id }],
      edges: [],
    },
  };
}

describe("slugRole", () => {
  test("turns a phrase into something an id can carry", () => {
    expect(slugRole("Checkout API")).toBe("checkout-api");
    expect(slugRole("  data / storage  ")).toBe("data-storage");
  });

  test("keeps a role short enough for a cursor label", () => {
    expect(slugRole("a".repeat(200)).length).toBeLessThanOrEqual(32);
  });

  test("does not leave a trailing dash after truncating", () => {
    const slug = slugRole(`${"a".repeat(31)} rest`);
    expect(slug.endsWith("-")).toBe(false);
  });

  test("gives nothing back for something with no letters or digits", () => {
    expect(slugRole("—")).toBe("");
  });
});

describe("parsePartition", () => {
  test("accepts a well-formed partition", () => {
    const result = parsePartition({
      regions: [region("frontend"), region("checkout", "b")],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.partition.regions.map((entry) => entry.role)).toEqual([
      "frontend",
      "checkout",
    ]);
    expect(result.partition.regions[1]!.plan.nodes[0]!.label).toBe("b");
  });

  test("normalises a role rather than refusing the region", () => {
    const result = parsePartition({ regions: [region("Checkout API")] });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.partition.regions[0]!.role).toBe("checkout-api");
  });

  test("refuses two regions that slug to the same id", () => {
    const result = parsePartition({
      regions: [region("Checkout API", "a"), region("checkout-api", "b")],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("duplicate");
  });

  test("names the offending region when its plan is bad", () => {
    const result = parsePartition({
      regions: [
        region("frontend"),
        { role: "bad", plan: { title: "X", nodes: [], edges: [] } },
      ],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("regions[1].plan");
  });

  test("refuses an empty partition", () => {
    expect(parsePartition({ regions: [] }).ok).toBe(false);
  });

  test("refuses more regions than there are agent slots", () => {
    const regions = Array.from({ length: MAX_PARTITION_REGIONS + 1 }, (_, index) =>
      region(`r${index}`, `n${index}`),
    );

    const result = parsePartition({ regions });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("too many regions");
  });

  test("refuses a role that leaves nothing to name the region with", () => {
    expect(parsePartition({ regions: [region("—")] }).ok).toBe(false);
  });
});

describe("stubPartition", () => {
  test("produces a partition the parser accepts", () => {
    expect(parsePartition(stubPartition("the architecture of Shopify")).ok).toBe(
      true,
    );
  });

  test("names its frames after what was asked", () => {
    const partition = stubPartition("Shopify");
    expect(partition.regions[0]!.plan.title).toContain("Shopify");
  });

  test("is the same on every run", () => {
    expect(stubPartition("Shopify")).toEqual(stubPartition("Shopify"));
  });
});
