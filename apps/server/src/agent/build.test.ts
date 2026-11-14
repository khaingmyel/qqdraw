import { describe, expect, test } from "bun:test";
import { readAgentProvenance, type SceneElement } from "@qqdraw/shared";
import {
  artifactFiles,
  artifactStops,
  buildDiagram,
  buildMath,
  frameIndexFor,
  mathFiles,
  type BuildOptions,
} from "./build";
import { compileEr } from "./er";
import { layoutMath, parseMath } from "./math";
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

  test("gives each kind its own fill and corner, so a block is not a wall of identical boxes", () => {
    const elements = build();
    const service = find(elements, "req-1-checkout-n-web");
    const store = find(elements, "req-1-checkout-n-orders");

    expect(service.backgroundColor).toBe("#e7f5ff");
    expect(store.backgroundColor).toBe("#fff3bf");
    // Rounded to Excalidraw's adaptive radius, so it reads as a card.
    expect(service.roundness).toEqual({ type: 3 });
    expect(service.fillStyle).toBe("solid");
  });

  test("titles the region before anything is drawn into it", () => {
    const elements = build();
    const title = find(elements, "req-1-checkout-h-title");
    const first = find(elements, "req-1-checkout-n-web");

    expect(title.text).toBe("Checkout");
    expect(title.containerId).toBeNull();
    expect((title.index as string) < (first.index as string)).toBe(true);
  });

  test("binds an arrow to both ends, so dragging a box keeps the edge attached", () => {
    const elements = build();
    const from = find(elements, "req-1-checkout-n-web");
    const to = find(elements, "req-1-checkout-n-api");
    const arrow = find(elements, "req-1-checkout-e-web-api");

    expect(arrow.startBinding).toMatchObject({ elementId: from.id });
    expect(arrow.endBinding).toMatchObject({ elementId: to.id });
    // A routed arrow is a polyline; it still begins at its own origin, which is
    // what the binding attaches to.
    expect((arrow.points as [number, number][])[0]).toEqual([0, 0]);
    expect((arrow.points as [number, number][]).length).toBeGreaterThanOrEqual(2);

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
      expect(typeof element.index).toBe("string");
      expect(element.isDeleted).toBe(false);
      expect(element.updated).toBe(OPTIONS.now!);
    }
  });

  test("numbers the frame before its contents, and the contents in draw order", () => {
    const elements = build();
    const indices = elements.map((element) => element.index as string);

    expect(indices[0]! < indices[1]!).toBe(true);
    for (let position = 1; position < indices.length; position++) {
      expect(indices[position - 1]! < indices[position]!).toBe(true);
    }
  });

  test("keeps every label after the box it is bound into", () => {
    const elements = build();
    const byId = new Map(elements.map((element) => [element.id, element]));
    const labels = elements.filter((element) => typeof element.containerId === "string");

    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      const container = byId.get(label.containerId as string)!;
      expect((label.index as string) > (container.index as string)).toBe(true);
    }
  });

  test("reserves the frame with the same key whichever part is asked for", () => {
    const layout = sampleLayout();
    const alone = buildDiagram(layout, { ...OPTIONS, part: "frame" });
    const whole = buildDiagram(layout, { ...OPTIONS, part: "all" });
    const contents = buildDiagram(layout, { ...OPTIONS, part: "contents" });

    expect(alone[0]!.index).toBe(frameIndexFor(OPTIONS.requestId, OPTIONS.workerId));
    expect(whole[0]!.index).toBe(alone[0]!.index);
    for (const element of contents) {
      expect((element.index as string) > (alone[0]!.index as string)).toBe(true);
    }
  });

  test("keeps two regions' keys apart, so neither can sort into the other", () => {
    const one = build({ regionId: "storefront" });
    const two = build({ regionId: "checkout" });

    const mine = new Set(one.map((element) => element.index));
    expect(two.some((element) => mine.has(element.index))).toBe(false);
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

describe("artifactStops", () => {
  /**
   * A block with one labelled relationship and one bare one.
   *
   * A structured plan carries meaning only — no cardinality — so the interesting
   * cardinality case is covered from a compiled ER diagram below.
   */
  function stops(overrides: Partial<BuildOptions> = {}) {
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

    const layout = layoutPlan(parsed.plan);

    return {
      layout,
      stops: artifactStops(
        { kind: "diagram", layout },
        { ...OPTIONS, part: "contents", ...overrides },
      ),
    };
  }

  test("leads with the heading, which completes no drawable", () => {
    const { stops: all } = stops();

    expect(all[0]!.elements.map((element) => element.id)).toEqual([
      "req-1-checkout-h-rule",
      "req-1-checkout-h-title",
    ]);
    // A title is not a box or an arrow, so the progress bar waits for one.
    expect(all[0]!.drawables).toBe(0);
  });

  test("hands the block over in the order it is drawn, and loses nothing", () => {
    const { stops: all } = stops();
    const drawn = build({ part: "contents" }).map((element) => element.id);

    expect(
      all.flatMap((stop) => stop.elements.map((element) => element.id)),
    ).toEqual(drawn);
  });

  test("draws a box and its label as one action", () => {
    const { stops: all } = stops();
    const box = all.find((stop) =>
      stop.elements.some((element) => element.id === "req-1-checkout-n-web"),
    );

    expect(box!.elements.map((element) => element.id)).toEqual([
      "req-1-checkout-n-web",
      "req-1-checkout-t-web",
    ]);
    expect(box!.drawables).toBe(1);
  });

  test("draws an arrow with its label and both ends as one action", () => {
    // Cardinality is meaning the plan carries and the builder emits as separate
    // text, so it is the interesting case: four elements, one action.
    const parsed = compileEr("erDiagram\n  CUSTOMER ||--o{ ORDER : places", {
      title: "Shop",
    });
    if (!parsed.ok) throw new Error(parsed.error);

    const all = artifactStops(
      { kind: "diagram", layout: layoutPlan(parsed.plan) },
      { ...OPTIONS, part: "contents" },
    );

    const arrowId = "req-1-checkout-e-CUSTOMER-ORDER";
    const arrow = all.find((stop) =>
      stop.elements.some((element) => element.id === arrowId),
    );

    expect(arrow!.elements.map((element) => element.id)).toEqual([
      arrowId,
      `${arrowId}-label`,
      `${arrowId}-from`,
      `${arrowId}-to`,
    ]);
    expect(arrow!.drawables).toBe(1);
  });

  test("rests the cursor on the box it is drawing", () => {
    const { layout, stops: all } = stops();
    const web = layout.nodes.find((node) => node.id === "web")!;
    const box = all.find((stop) =>
      stop.elements.some((element) => element.id === "req-1-checkout-n-web"),
    );

    // Scene coordinates, because the element is already built there: the cursor
    // and the box it is drawing must agree without the caller adding an origin.
    expect(box!.at).toEqual({
      x: OPTIONS.originX + web.x + web.width / 2,
      y: OPTIONS.originY + web.y + web.height / 2,
    });
  });

  test("rests the cursor on the line it is drawing, not on its bounding box", () => {
    const { layout, stops: all } = stops();
    const edge = layout.edges.find(
      (entry) => entry.from === "web" && entry.to === "api",
    )!;
    const arrow = all.find((stop) =>
      stop.elements.some((element) => element.id === "req-1-checkout-e-web-api"),
    );

    // The anchor is a point on the route — a segment's midpoint — rather than the
    // middle of the arrow's bounding box, so even an elbow puts the arrow under
    // the cursor. Element bounds only approximate a path; this is the path.
    const local = {
      x: arrow!.at.x - OPTIONS.originX,
      y: arrow!.at.y - OPTIONS.originY,
    };
    const midpoints = edge.points.slice(0, -1).map((point, index) => {
      const next = edge.points[index + 1]!;
      return { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 };
    });

    expect(midpoints).toContainEqual(local);
  });

  test("counts progress in boxes and arrows, so a block adds up to its plan", () => {
    const { layout, stops: all } = stops();

    expect(all.reduce((total, stop) => total + stop.drawables, 0)).toBe(
      layout.nodes.length + layout.edges.length,
    );
  });
});

describe("buildMath", () => {
  const PLAN = {
    title: "Solving 2x + 3 = 11",
    steps: [
      { tex: "2x + 3 = 11", note: "the equation" },
      { tex: "2x = 8", note: "subtract 3 from both sides" },
      { tex: "x = 4" },
    ],
  };

  function laid() {
    const parsed = parseMath(PLAN);
    if (!parsed.ok) throw new Error(parsed.error);
    return layoutMath(parsed.plan);
  }

  function contents(overrides: Partial<BuildOptions> = {}): SceneElement[] {
    return buildMath(laid(), { ...OPTIONS, part: "contents", ...overrides });
  }

  test("sets one heading, then a caption and a picture for every line", () => {
    const elements = contents();

    // The heading is a rule and a title; the third line has no caption.
    expect(byType(elements, "text")).toHaveLength(3);
    expect(byType(elements, "image")).toHaveLength(3);
    expect(elements.find((element) => element.id === "req-1-checkout-h-rule")?.type).toBe(
      "rectangle",
    );
  });

  test("points each picture at the file that holds its bytes", () => {
    const elements = contents();
    const files = mathFiles(laid(), { ...OPTIONS, part: "contents" });
    const images = byType(elements, "image");

    expect(images.map((image) => image.fileId)).toEqual(
      files.map((file) => file.id),
    );
    // Saved, not pending: a placeholder box is what an upload in flight shows.
    expect(images.every((image) => image.status === "saved")).toBe(true);
  });

  test("gives every picture a positive size, because a zero box draws nothing", () => {
    for (const image of byType(contents(), "image")) {
      expect(Number(image.width)).toBeGreaterThan(0);
      expect(Number(image.height)).toBeGreaterThan(0);
    }
  });

  test("reserves the frame before anybody works in it", () => {
    const elements = buildMath(laid(), { ...OPTIONS, part: "frame" });

    expect(elements).toHaveLength(1);
    expect(elements[0]!.type).toBe("frame");
    expect(elements[0]!.name).toBe("Solving 2x + 3 = 11");
  });

  test("does not redraw the frame when filling it", () => {
    expect(byType(contents(), "frame")).toHaveLength(0);
  });

  test("puts every line inside the frame and under one heading", () => {
    const frame = buildMath(laid(), { ...OPTIONS, part: "all" })[0]!;
    for (const element of buildMath(laid(), OPTIONS).slice(1)) {
      expect(element.frameId).toBe(frame.id);
    }
  });

  test("hands over one file per line, as an SVG", () => {
    const files = mathFiles(laid(), { ...OPTIONS, part: "contents" });

    expect(files).toHaveLength(3);
    expect(files.every((file) => file.mimeType === "image/svg+xml")).toBe(true);
    expect(
      files.every((file) => file.dataURL.startsWith("data:image/svg+xml;base64,")),
    ).toBe(true);
  });

  test("carries no files for a diagram, which is shapes rather than pictures", () => {
    expect(artifactFiles({ kind: "diagram", layout: sampleLayout() }, OPTIONS)).toEqual(
      [],
    );
  });

  test("draws a line of working as one action, caption included", () => {
    const layout = laid();
    const stops = artifactStops(
      { kind: "math", layout },
      { ...OPTIONS, part: "contents" },
    );

    // A heading, then one stop per line of working.
    expect(stops).toHaveLength(4);
    expect(stops[0]!.kind).toBe("heading");

    for (const [index, stop] of stops.slice(1).entries()) {
      expect(stop.kind).toBe("line");
      // The first two lines have a caption; the last does not.
      expect(stop.elements).toHaveLength(index < 2 ? 2 : 1);
      expect(stop.drawables).toBe(1);
    }
  });

  test("rests the cursor on the line it is setting, not on the caption", () => {
    const layout = laid();
    const stops = artifactStops(
      { kind: "math", layout },
      { ...OPTIONS, part: "contents" },
    );
    const line = layout.steps[0]!;

    expect(stops[1]!.at).toEqual({
      x: OPTIONS.originX + line.x + line.width / 2,
      y: OPTIONS.originY + line.y + line.height / 2,
    });
  });
});

describe("boundaries", () => {
  function draw() {
    const parsed = parsePlan({
      title: "Orders, deployed",
      nodes: [
        { id: "user", label: "Customer" },
        { id: "api", label: "Orders API", group: "vpc" },
        { id: "db", label: "Postgres", kind: "store", group: "vpc" },
      ],
      edges: [
        { from: "user", to: "api", label: "HTTPS" },
        { from: "api", to: "db", label: "SQL" },
      ],
      groups: [{ id: "vpc", label: "VPC 10.0.0.0/16" }],
    });

    if (!parsed.ok) throw new Error(parsed.error);

    const layout = layoutPlan(parsed.plan);
    return { layout, elements: buildDiagram(layout, OPTIONS) };
  }

  test("draws the boundary before what it holds", () => {
    const { elements } = draw();
    const index = (id: string) =>
      elements.findIndex((element) => element.id === id);

    // A rectangle is opaque to the painter, so a boundary drawn after its boxes
    // would cover them.
    expect(index("req-1-checkout-g-vpc")).toBeGreaterThan(-1);
    expect(index("req-1-checkout-g-vpc")).toBeLessThan(
      index("req-1-checkout-n-api"),
    );
  });

  test("names the boundary in words, as a caption rather than a label", () => {
    const { elements } = draw();
    const label = find(elements, "req-1-checkout-g-vpc-t");

    expect(label.type).toBe("text");
    expect(label.text).toBe("VPC 10.0.0.0/16");
    // A boundary's words name a place; they are not part of a shape.
    expect(label.containerId).toBeNull();
    expect(readAgentProvenance(label)?.workerId).toBe("checkout");
  });

  test("draws a nested boundary lighter than the one round it", () => {
    const parsed = parsePlan({
      title: "Orders, deployed",
      nodes: [{ id: "api", label: "Orders API", group: "zone" }],
      edges: [],
      groups: [
        { id: "region", label: "eu-west-1" },
        { id: "zone", label: "Availability zone a", parent: "region" },
      ],
    });

    if (!parsed.ok) throw new Error(parsed.error);
    const elements = buildDiagram(layoutPlan(parsed.plan), OPTIONS);

    const outer = find(elements, "req-1-checkout-g-region");
    const inner = find(elements, "req-1-checkout-g-zone");

    expect(outer.strokeStyle).toBe("solid");
    // Two solid borders a few units apart read as a mistake.
    expect(inner.strokeStyle).toBe("dashed");
  });

  test("lands a boundary as one stop, before its contents", () => {
    const { layout } = draw();
    const stops = artifactStops(
      { kind: "diagram", layout },
      { ...OPTIONS, part: "contents" },
    );

    const boundary = stops.findIndex((stop) =>
      stop.elements.some((element) => element.id === "req-1-checkout-g-vpc"),
    );
    const box = stops.findIndex((stop) =>
      stop.elements.some((element) => element.id === "req-1-checkout-n-api"),
    );

    expect(boundary).toBeGreaterThan(-1);
    expect(boundary).toBeLessThan(box);
    // The rectangle and its words are one thing being drawn, not two.
    expect(stops[boundary]!.elements).toHaveLength(2);
    expect(stops[boundary]!.drawables).toBe(1);
  });
});
