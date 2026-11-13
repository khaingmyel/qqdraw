import { describe, expect, test } from "bun:test";
import { readAgentProvenance, type SceneElement } from "@qqdraw/shared";
import { buildDiagram, type BuildOptions } from "./build";
import { layoutPlan } from "./layout";
import { parsePlan } from "./plan";

const OPTIONS: BuildOptions = {
  requestId: "req-1",
  workerId: "checkout",
  by: "user-alice",
  originX: 100,
  originY: 200,
  now: 1_700_000_000_000,
};

function build(overrides: Partial<BuildOptions> = {}): SceneElement[] {
  const parsed = parsePlan({
    title: "Checkout",
    nodes: [
      { id: "web", label: "Storefront" },
      { id: "api", label: "Checkout API" },
      { id: "orders", label: "Orders", kind: "store" },
    ],
    edges: [
      { from: "web", to: "api", label: "POST" },
      { from: "api", to: "orders" },
    ],
  });

  if (!parsed.ok) throw new Error(parsed.error);

  return buildDiagram(layoutPlan(parsed.plan), { ...OPTIONS, ...overrides });
}

function byType(elements: SceneElement[], type: string): SceneElement[] {
  return elements.filter((element) => element.type === type);
}

function sampleLayout() {
  const parsed = parsePlan({
    title: "Checkout",
    nodes: [
      { id: "web", label: "Storefront" },
      { id: "api", label: "Checkout API" },
    ],
    edges: [{ from: "web", to: "api" }],
  });

  if (!parsed.ok) throw new Error(parsed.error);
  return layoutPlan(parsed.plan);
}

function find(elements: SceneElement[], id: string): SceneElement {
  const match = elements.find((element) => element.id === id);
  if (!match) throw new Error(`no element ${id}`);
  return match;
}

describe("buildDiagram", () => {
  test("leads with one frame, named after what was asked", () => {
    const elements = build();
    const [first] = elements;

    expect(first!.type).toBe("frame");
    expect(first!.name).toBe("Checkout");
    expect(first!.frameId).toBeNull();
  });

  test("puts every other element inside the frame", () => {
    const elements = build();
    const frameId = elements[0]!.id;

    for (const element of elements.slice(1)) {
      expect(element.frameId).toBe(frameId);
    }
  });

  test("gives each node a shape with its label bound into it", () => {
    const elements = build();
    const shape = find(elements, "req-1-checkout-n-web");
    const text = find(elements, "req-1-checkout-t-web");

    expect(text.text).toBe("Storefront");
    expect(text.containerId).toBe(shape.id);
    expect(shape.boundElements).toContainEqual({ id: text.id, type: "text" });
  });

  test("draws a store as something other than a plain box", () => {
    const elements = build();
    expect(find(elements, "req-1-checkout-n-orders").type).toBe("rectangle");

    const queue = parsePlan({
      title: "Q",
      nodes: [
        { id: "a", label: "A" },
        { id: "q", label: "Jobs", kind: "queue" },
      ],
      edges: [{ from: "a", to: "q" }],
    });
    if (!queue.ok) throw new Error(queue.error);

    const built = buildDiagram(layoutPlan(queue.plan), OPTIONS);
    expect(find(built, "req-1-checkout-n-q").type).toBe("diamond");
  });

  test("draws a decision as a diamond, the same way a queue is drawn", () => {
    const parsed = parsePlan({
      title: "Decide",
      nodes: [
        { id: "a", label: "Enough sources?", kind: "decision" },
        { id: "b", label: "Draft", kind: "step" },
      ],
      edges: [{ from: "a", to: "b" }],
    });
    if (!parsed.ok) throw new Error(parsed.error);

    const built = buildDiagram(layoutPlan(parsed.plan), OPTIONS);

    expect(find(built, "req-1-checkout-n-a").type).toBe("diamond");
    expect(find(built, "req-1-checkout-n-b").type).toBe("rectangle");
  });

  test("binds an arrow to both ends, so dragging a box keeps the edge attached", () => {
    const elements = build();
    const from = find(elements, "req-1-checkout-n-web");
    const to = find(elements, "req-1-checkout-n-api");
    const arrow = find(elements, "req-1-checkout-e-web-api");

    expect(arrow.startBinding).toMatchObject({ elementId: from.id });
    expect(arrow.endBinding).toMatchObject({ elementId: to.id });
    expect(arrow.points).toEqual([
      [0, 0],
      [expect.any(Number), expect.any(Number)],
    ] as unknown);

    // The other half of a binding: the shapes have to know the arrow exists.
    expect(from.boundElements).toContainEqual({ id: arrow.id, type: "arrow" });
    expect(to.boundElements).toContainEqual({ id: arrow.id, type: "arrow" });
  });

  test("binds an edge label to its arrow, so the label travels with it", () => {
    const elements = build();
    const arrow = find(elements, "req-1-checkout-e-web-api");
    const label = find(elements, "req-1-checkout-e-web-api-label");

    expect(label.containerId).toBe(arrow.id);
    expect(arrow.boundElements).toContainEqual({ id: label.id, type: "text" });
  });

  test("stamps provenance on every element, which is what makes revert exact", () => {
    for (const element of build()) {
      expect(readAgentProvenance(element)).toEqual({
        requestId: "req-1",
        workerId: "checkout",
        by: "user-alice",
      });
    }
  });

  test("is deterministic, so a rebuild is a no-op and a test can pin it", () => {
    expect(build()).toEqual(build());
  });

  test("gives every element the fields the merge rule relies on", () => {
    for (const element of build()) {
      expect(element.version).toBe(1);
      expect(typeof element.versionNonce).toBe("number");
      expect(element.index).toBeNull();
      expect(element.isDeleted).toBe(false);
      expect(element.updated).toBe(OPTIONS.now!);
    }
  });

  test("places the artifact where the supervisor reserved space", () => {
    const elements = build();
    const frame = elements[0]!;

    expect(frame.x).toBe(OPTIONS.originX);
    expect(frame.y).toBe(OPTIONS.originY);

    for (const element of elements.slice(1)) {
      expect(element.x as number).toBeGreaterThanOrEqual(frame.x as number);
      expect(element.y as number).toBeGreaterThanOrEqual(frame.y as number);
    }
  });

  test("keeps two workers of a turn in separate id spaces", () => {
    const one = build({ workerId: "storefront" });
    const two = build({ workerId: "checkout" });

    const ids = new Set(one.map((element) => element.id));
    expect(two.some((element) => ids.has(element.id))).toBe(false);
  });

  test("can reserve the frame alone, before a worker draws into it", () => {
    const frames = buildDiagram(sampleLayout(), {
      ...OPTIONS,
      part: "frame",
    });

    expect(frames).toHaveLength(1);
    expect(frames[0]!.type).toBe("frame");
  });

  test("draws contents into the frame the supervisor already made", () => {
    const layout = sampleLayout();
    const [frame] = buildDiagram(layout, { ...OPTIONS, part: "frame" });
    const contents = buildDiagram(layout, { ...OPTIONS, part: "contents" });

    expect(contents.length).toBeGreaterThan(0);
    expect(contents.some((element) => element.type === "frame")).toBe(false);
    for (const element of contents) {
      expect(element.frameId).toBe(frame!.id);
    }
  });

  test("keeps the frame id stable when the worker's name is different", () => {
    const layout = sampleLayout();
    const one = buildDiagram(layout, { ...OPTIONS, regionId: "checkout", workerId: "w1" });
    const two = buildDiagram(layout, { ...OPTIONS, regionId: "checkout", workerId: "w2" });

    expect(one[0]!.id).toBe(two[0]!.id);
    expect(one.slice(1).map((element) => element.id)).not.toEqual(
      two.slice(1).map((element) => element.id),
    );
  });
});
