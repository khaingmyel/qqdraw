import { describe, expect, test } from "bun:test";
import type { SceneElement } from "@qqdraw/shared";
import { frameIndexFor } from "./build";
import {
  MAX_SCAFFOLD_ITEMS,
  MAX_SCAFFOLD_SECTIONS,
  SCAFFOLDS,
  parseScaffold,
  resolveScaffold,
  scaffoldOption,
  scaffoldTitle,
  type ScaffoldPlan,
  type ScaffoldTemplate,
} from "./scaffold";

/** The scaffold every geometry test builds on, with the answer's own content. */
function plan(
  template: ScaffoldTemplate,
  sections: ScaffoldPlan["sections"] = [],
  extra: Partial<ScaffoldPlan> = {},
): ScaffoldPlan {
  return { template, title: "", sections, axes: null, ...extra };
}

function resolve(
  subject: ScaffoldPlan,
  origin = { x: 0, y: 0 },
): ReturnType<typeof resolveScaffold> {
  return resolveScaffold(subject, {
    requestId: "req",
    by: "sam",
    origin,
    now: 1_700_000_000_000,
  });
}

function elements(result: ReturnType<typeof resolveScaffold>): SceneElement[] {
  return result.stops.flatMap((stop) => stop.elements);
}

/** Boxes a reader would see, which is what must not collide. */
function boxes(list: readonly SceneElement[]): SceneElement[] {
  return list.filter((item) => item.type === "rectangle" || item.type === "ellipse");
}

function rectOf(item: SceneElement) {
  return {
    x: Number(item.x),
    y: Number(item.y),
    width: Number(item.width),
    height: Number(item.height),
  };
}

function overlaps(a: SceneElement, b: SceneElement): boolean {
  const first = rectOf(a);
  const second = rectOf(b);
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
}

/** Every pair of boxes, with the ids that collided named for the failure. */
function colliding(list: readonly SceneElement[]): string[] {
  const found: string[] = [];
  const shapes = boxes(list);

  for (let i = 0; i < shapes.length; i++) {
    for (let j = i + 1; j < shapes.length; j++) {
      if (overlaps(shapes[i]!, shapes[j]!)) {
        found.push(`${shapes[i]!.id} / ${shapes[j]!.id}`);
      }
    }
  }

  return found;
}

function inside(rect: ReturnType<typeof rectOf>, outer: ReturnType<typeof rectOf>) {
  return (
    rect.x >= outer.x - 0.001 &&
    rect.y >= outer.y - 0.001 &&
    rect.x + rect.width <= outer.x + outer.width + 0.001 &&
    rect.y + rect.height <= outer.y + outer.height + 0.001
  );
}

describe("a blank template", () => {
  test("draws every template, blank, with something in it", () => {
    // The contract that makes a scaffold instant: no content, no model, still a
    // picture. A template that resolved to nothing would be a failed turn.
    for (const entry of SCAFFOLDS) {
      const result = resolve(plan(entry.id));
      expect(result.stops.length).toBeGreaterThan(0);
      expect(elements(result).length).toBeGreaterThan(0);
    }
  });

  test("names a blank frame after its template", () => {
    expect(scaffoldTitle(plan("retro"))).toBe("retrospective");
    expect(scaffoldTitle(plan("retro", [], { title: "Sprint 12" }))).toBe("Sprint 12");
  });
});

describe("parseScaffold", () => {
  test("accepts a bare template, which is the whole blank-scaffold contract", () => {
    const parsed = parseScaffold({ template: "retro" });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.scaffold.template).toBe("retro");
    expect(parsed.scaffold.sections).toEqual([]);
    expect(parsed.scaffold.title).toBe("");
  });

  test("reads a filled board", () => {
    const parsed = parseScaffold({
      template: "retro",
      title: "  Sprint 12  ",
      sections: [
        { label: "Went well", items: ["shipped the thing", "no incidents"] },
        { label: "Didn't work", items: [] },
      ],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.scaffold.title).toBe("Sprint 12");
    expect(parsed.scaffold.sections).toHaveLength(2);
    expect(parsed.scaffold.sections[0]!.items).toEqual([
      "shipped the thing",
      "no incidents",
    ]);
  });

  test("refuses a template nobody can draw, and says which are on offer", () => {
    const parsed = parseScaffold({ template: "gantt" });

    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toContain("gantt");
    expect(parsed.error).toContain("retro");
  });

  test("names the failing path, which is what makes a repair turn fixable", () => {
    const parsed = parseScaffold({
      template: "retro",
      sections: [{ label: "Went well" }, { label: "" }],
    });

    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toContain("sections[1].label");
  });

  test("refuses more sections than a board can hold", () => {
    const parsed = parseScaffold({
      template: "retro",
      sections: Array.from({ length: MAX_SCAFFOLD_SECTIONS + 1 }, (_, index) => ({
        label: `Column ${index}`,
      })),
    });

    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toContain(String(MAX_SCAFFOLD_SECTIONS));
  });

  test("refuses more notes than a column can hold", () => {
    const parsed = parseScaffold({
      template: "retro",
      sections: [
        {
          label: "Went well",
          items: Array.from({ length: MAX_SCAFFOLD_ITEMS + 1 }, (_, i) => `n${i}`),
        },
      ],
    });

    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toContain("items");
  });

  test("clips a note that reads like a sentence, rather than refusing the board", () => {
    // A model that wrote prose into a sticky note has not misunderstood the
    // request: 120 characters is still a note, just a long one.
    const parsed = parseScaffold({
      template: "retro",
      sections: [{ label: "Went well", items: ["x".repeat(400)] }],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.scaffold.sections[0]!.items[0]!.length).toBeLessThanOrEqual(120);
  });

  test("drops a blank note instead of drawing an empty card", () => {
    const parsed = parseScaffold({
      template: "retro",
      sections: [{ label: "Went well", items: ["", "   ", "real"] }],
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.scaffold.sections[0]!.items).toEqual(["real"]);
  });

  test("reads a quadrant, and refuses one that is not a corner", () => {
    const placed = parseScaffold({
      template: "matrix",
      sections: [{ label: "Quick wins", at: "tr" }],
    });
    expect(placed.ok).toBe(true);
    if (placed.ok) expect(placed.scaffold.sections[0]!.at).toBe("tr");

    const wrong = parseScaffold({
      template: "matrix",
      sections: [{ label: "Middle", at: "centre" }],
    });
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.error).toContain("sections[0].at");
  });

  test("reads the axes in the person's words", () => {
    const parsed = parseScaffold({
      template: "matrix",
      axes: { x: ["cheap", "expensive"], y: ["nice", "essential"] },
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.scaffold.axes).toEqual({
      x: ["cheap", "expensive"],
      y: ["nice", "essential"],
    });
  });

  test("refuses axes that are not two ends", () => {
    const parsed = parseScaffold({
      template: "matrix",
      axes: { x: ["one"], y: ["low", "high"] },
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("axes.x");
  });

  test("refuses a scaffold that is not an object at all", () => {
    expect(parseScaffold("retro").ok).toBe(false);
    expect(parseScaffold(null).ok).toBe(false);
  });
});

describe("columns", () => {
  const retro = plan("retro", [
    { label: "Went well", items: ["shipped it", "no incidents"], at: null },
    { label: "Didn't work", items: ["flaky test"], at: null },
    { label: "Try next", items: [], at: null },
  ]);

  test("draws one panel per heading, all the same height", () => {
    const result = resolve(retro);
    const panels = elements(result).filter((item) =>
      item.id.includes("-p-") && item.type === "rectangle",
    );

    expect(panels).toHaveLength(3);
    const heights = new Set(panels.map((panel) => Number(panel.height)));
    // A ragged board reads as three lists; equal columns read as one board.
    expect(heights.size).toBe(1);
  });

  test("puts every note inside its own panel", () => {
    const list = elements(resolve(retro));
    const panels = list.filter(
      (item) => item.id.includes("-p-") && item.type === "rectangle",
    );

    for (const note of boxes(list).filter((item) => item.id.includes("-c-"))) {
      const holder = panels.find((panel) => inside(rectOf(note), rectOf(panel)));
      expect(holder).toBeDefined();
    }
  });

  test("never overlaps two panels, or two notes", () => {
    const list = elements(resolve(retro));
    const panels = list.filter((item) => String(item.id).includes("-p-"));
    const notes = boxes(list).filter((item) => String(item.id).includes("-c-"));

    // A note sits inside its panel on purpose; what must not happen is two peers
    // sharing a space.
    expect(colliding(panels)).toEqual([]);
    expect(colliding(notes)).toEqual([]);
  });

  test("keeps a column tall enough for the longest note in it", () => {
    const long = plan("retro", [
      {
        label: "Went well",
        items: ["a".repeat(140), "b".repeat(140), "c".repeat(140)],
        at: null,
      },
      { label: "Didn't work", items: [], at: null },
    ]);

    const list = elements(resolve(long));

    for (const note of boxes(list).filter((item) => item.id.includes("-c-"))) {
      expect(Number(note.height)).toBeGreaterThan(60);
    }

    expect(
      colliding(boxes(list).filter((item) => String(item.id).includes("-c-"))),
    ).toEqual([]);
  });

  test("fills a blank template from the catalog", () => {
    const result = resolve(plan("kanban"));
    const panels = elements(result).filter(
      (item) => item.id.includes("-p-") && item.type === "rectangle",
    );
    // Backlog, Doing, Done — with nothing in them, which is the point.
    expect(panels).toHaveLength(3);
  });

  test("draws the answer's own headings rather than the catalog's", () => {
    const list = elements(
      resolve(
        plan("retro", [
          { label: "Liked", items: [], at: null },
          { label: "Lacked", items: [], at: null },
          { label: "Learned", items: [], at: null },
        ]),
      ),
    );
    const headings = list
      .filter((item) => item.type === "text" && item.id.includes("-p-"))
      .map((item) => item.text);

    expect(headings).toEqual(["Liked", "Lacked", "Learned"]);
  });
});

describe("the 2x2", () => {
  const sorted = plan("matrix", [
    { label: "Quick wins", items: ["rename the button"], at: "tl" },
    { label: "Big bets", items: ["rebuild search"], at: "tr" },
    { label: "Fill-ins", items: [], at: "bl" },
    { label: "Thankless", items: ["migrate the cron"], at: "br" },
  ]);

  test("draws both axes with an arrow, so the crossing reads as a plot", () => {
    const list = elements(resolve(sorted));
    const lines = list.filter((item) => item.type === "line");

    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.endArrowhead).toBe("arrow");
    }
  });

  test("labels all four ends of the axes", () => {
    const texts = elements(resolve(sorted))
      .filter((item) => item.type === "text" && String(item.id).includes("-axis-"))
      .map((item) => item.text);

    expect(texts).toContain("low effort");
    expect(texts).toContain("high effort");
    expect(texts).toContain("low impact");
    expect(texts).toContain("high impact");
  });

  test("places a note in the corner it was given", () => {
    const list = elements(resolve(sorted));
    const note = list.find((item) => item.text === "rebuild search");
    expect(note).toBeDefined();

    // Top right: the note sits above the crossing and to its right.
    const axes = list.filter((item) => item.type === "line");
    const horizontal = axes[0]!;
    const vertical = axes[1]!;

    const crossingY = Number(horizontal.y);
    const crossingX = Number(vertical.x);

    expect(Number(note!.y)).toBeLessThan(crossingY);
    expect(Number(note!.x)).toBeGreaterThan(crossingX);
  });

  test("takes quadrants in reading order when the answer names none", () => {
    const unnamed = plan("matrix", [
      { label: "First", items: ["one"], at: null },
      { label: "Second", items: [], at: null },
      { label: "Third", items: [], at: null },
      { label: "Fourth", items: [], at: null },
    ]);

    const list = elements(resolve(unnamed));
    const note = list.find((item) => item.text === "one")!;
    const horizontal = list.filter((item) => item.type === "line")[0]!;
    const vertical = list.filter((item) => item.type === "line")[1]!;

    expect(Number(note.y)).toBeLessThan(Number(horizontal.y));
    expect(Number(note.x)).toBeLessThan(Number(vertical.x));
  });

  test("names an empty corner from its axes, so the plot still reads", () => {
    const texts = elements(resolve(plan("matrix", [], {
      axes: { x: ["cheap", "dear"], y: ["minor", "vital"] },
    })))
      .filter((item) => item.type === "text")
      .map((item) => item.text);

    expect(texts).toContain("vital, cheap");
    expect(texts).toContain("minor, dear");
  });

  test("fills every quadrant to the cap without spilling onto the axes", () => {
    const full = plan(
      "matrix",
      ["tl", "tr", "bl", "br"].map((at) => ({
        label: `Corner ${at}`,
        items: Array.from({ length: 12 }, (_, note) => `item ${note}`),
        at: at as "tl" | "tr" | "bl" | "br",
      })),
    );

    const result = resolve(full);
    expect(colliding(elements(result))).toEqual([]);

    // The lowest note must finish above the bottom axis labels, which is where an
    // over-tall quadrant used to land.
    const list = elements(result);
    const bottomLabels = list.filter((item) =>
      String(item.id).includes("-axis-x-"),
    );
    const lowestNote = Math.max(
      ...list
        .filter((item) => String(item.id).includes("-c-"))
        .map((item) => Number(item.y) + Number(item.height)),
    );
    const labelsTop = Math.min(...bottomLabels.map((item) => Number(item.y)));

    expect(bottomLabels).toHaveLength(2);
    expect(lowestNote).toBeLessThan(labelsTop);
  });

  test("never overlaps two notes", () => {
    expect(colliding(elements(resolve(sorted)))).toEqual([]);
  });
});

describe("the mind map", () => {
  const map = plan("mindmap", [
    { label: "Marketing", items: ["site refresh", "launch email"], at: null },
    { label: "Pricing", items: [], at: null },
    { label: "Support", items: ["docs"], at: null },
    { label: "Platform", items: [], at: null },
  ], { title: "Next quarter" });

  test("draws a centre that carries the title", () => {
    const centre = elements(resolve(map)).find((item) => item.type === "ellipse");
    expect(centre).toBeDefined();
    expect(elements(resolve(map)).some((item) => item.text === "Next quarter")).toBe(
      true,
    );
  });

  test("draws one connector per branch", () => {
    const lines = elements(resolve(map)).filter((item) => item.type === "line");
    expect(lines).toHaveLength(4);
    // A connector is a line, not an arrow: a mind map is not a flow.
    for (const line of lines) expect(line.endArrowhead).toBeNull();
  });

  test("keeps branches apart, however many points they carry", () => {
    const crowded = plan(
      "mindmap",
      Array.from({ length: 8 }, (_, index) => ({
        label: `Branch ${index}`,
        items: index === 0 ? ["a", "b", "c", "d"] : [],
        at: null,
      })),
    );

    expect(colliding(elements(resolve(crowded)))).toEqual([]);
  });

  test("keeps branches apart at the caps: eight branches of twelve points", () => {
    // The worst map a model can ask for. The ring radius is chosen from the
    // fullest branch, so this is where a fixed radius would collide.
    const worst = plan(
      "mindmap",
      Array.from({ length: 8 }, (_, index) => ({
        label: `Branch ${index}`,
        items: Array.from({ length: 12 }, (_, note) => `point ${note}`),
        at: null,
      })),
    );

    const result = resolve(worst);
    expect(colliding(elements(result))).toEqual([]);
  });

  test("fans a one-branch map out rather than dividing by nothing", () => {
    const single = plan("mindmap", [{ label: "Only", items: [], at: null }]);
    const result = resolve(single);

    expect(result.stops.length).toBeGreaterThan(1);
    expect(Number.isFinite(result.bounds.width)).toBe(true);
  });
});

describe("the fishbone", () => {
  const bones = plan(
    "fishbone",
    [
      { label: "People", items: ["no owner"], at: null },
      { label: "Process", items: ["no review"], at: null },
      { label: "Tooling", items: [], at: null },
    ],
    { title: "Why the launch slipped" },
  );

  test("puts the effect in a head at the end of the spine", () => {
    const list = elements(resolve(bones));
    const head = list.find((item) => String(item.id).includes("-head"));
    expect(head).toBeDefined();

    const spine = list.find((item) => String(item.id).includes("-spine"))!;
    // The head sits past the end of the spine, which is what makes it the effect.
    expect(Number(head!.x)).toBeGreaterThanOrEqual(
      Number(spine.x) + Number(spine.width) - 1,
    );
    expect(list.some((item) => item.text === "Why the launch slipped")).toBe(true);
  });

  test("alternates bones above and below the spine", () => {
    const list = elements(resolve(bones));
    const spineY = Number(list.find((item) => String(item.id).includes("-spine"))!.y);
    const boneCards = list.filter(
      (item) => String(item.id).includes("-bone-") && item.type === "rectangle",
    );

    expect(boneCards).toHaveLength(3);
    expect(Number(boneCards[0]!.y)).toBeLessThan(spineY);
    expect(Number(boneCards[1]!.y)).toBeGreaterThan(spineY);
    expect(Number(boneCards[2]!.y)).toBeLessThan(spineY);
  });

  test("puts a bone's category and its causes in one card", () => {
    const texts = elements(resolve(bones))
      .filter((item) => item.type === "text")
      .map((item) => item.text);

    expect(texts).toContain("People\nno owner");
  });

  test("never overlaps two bones", () => {
    expect(colliding(elements(resolve(bones)))).toEqual([]);
  });
});

describe("what every scaffold shares", () => {
  test("contains everything it draws, so the frame is the reservation", () => {
    for (const entry of SCAFFOLDS) {
      const result = resolve(plan(entry.id));
      const frame = rectOf({ ...result.bounds } as unknown as SceneElement);

      for (const item of elements(result)) {
        expect(inside(rectOf(item), frame)).toBe(true);
      }
    }
  });

  test("numbers its contents after the frame, so a label never precedes its box", () => {
    const result = resolve(plan("retro"));
    const frameKey = frameIndexFor("req", "scaffold");

    for (const item of elements(result)) {
      expect(typeof item.index).toBe("string");
      // Fractional-index keys order lexicographically, and a box must come
      // before the words inside it or the editor paints a label into nothing.
      expect(String(item.index) > frameKey).toBe(true);
    }
  });

  test("is deterministic, so a turn can be replayed and reverted by id", () => {
    const first = resolve(plan("roadmap", [
      { label: "Now", items: ["ship it"], at: null },
    ]));
    const second = resolve(plan("roadmap", [
      { label: "Now", items: ["ship it"], at: null },
    ]));

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  test("moves with the origin without changing shape", () => {
    const atZero = resolve(plan("retro"));
    const atHundred = resolve(plan("retro"), { x: 100, y: 50 });

    expect(atHundred.bounds.x - atZero.bounds.x).toBe(100);
    expect(atHundred.bounds.y - atZero.bounds.y).toBe(50);
    expect(atHundred.bounds.width).toBe(atZero.bounds.width);
  });

  test("gives every stop something to draw", () => {
    for (const entry of SCAFFOLDS) {
      for (const stop of resolve(plan(entry.id)).stops) {
        expect(stop.elements.length).toBeGreaterThan(0);
        expect(Number.isFinite(stop.at.x)).toBe(true);
        expect(Number.isFinite(stop.at.y)).toBe(true);
      }
    }
  });

  test("attributes every element to the request that drew it", () => {
    for (const item of elements(resolve(plan("kanban")))) {
      const data = item.customData as {
        qqdraw: { agent: { requestId: string; workerId: string; by: string } };
      };
      expect(data.qqdraw.agent).toEqual({
        requestId: "req",
        workerId: "scaffold",
        by: "sam",
      });
    }
  });
});

describe("the catalog's own geometry", () => {
  test("draws a filled board of every template without overlapping", () => {
    // The realistic case: a model fills every heading. A layout that only works
    // when empty is a layout that fails the moment it is used.
    for (const entry of SCAFFOLDS) {
      const filled = plan(
        entry.id,
        entry.sections.map((heading) => ({
          label: heading,
          items: ["one", "two", "three"],
          at: null,
        })),
      );

      const result = resolve(filled);
      const shapes = boxes(elements(result));

      // Cards may sit inside a panel, which is containment rather than a crash;
      // what must never happen is two peers sharing the same space.
      const collisions = colliding(
        shapes.filter((item) => !String(item.id).includes("-p-")),
      );
      expect(collisions).toEqual([]);
    }
  });

  test("keeps every template inside a sensible width", () => {
    for (const entry of SCAFFOLDS) {
      const result = resolve(plan(entry.id));
      // A board that runs off the screen is a board nobody reads. This is a
      // ceiling, not a target: eight columns are genuinely this wide.
      expect(result.bounds.width).toBeLessThan(3_200);
      expect(result.bounds.height).toBeLessThan(2_400);
    }
  });

  test("gives the same heading count as the catalog promises", () => {
    for (const entry of SCAFFOLDS) {
      if (entry.family !== "columns") continue;

      const panels = elements(resolve(plan(entry.id))).filter(
        (item) => item.type === "rectangle" && String(item.id).includes("-p-"),
      );
      expect(panels).toHaveLength(entry.sections.length);
    }
  });
});

describe("scaffoldOption", () => {
  test("returns the catalog entry for a template", () => {
    expect(scaffoldOption("retro").sections).toEqual([
      "Went well",
      "Didn't work",
      "Try next",
    ]);
  });
});

/**
 * The shape a connector is stored in.
 *
 * This is a whole-board bug when it is wrong, not a cosmetic one: the canvas
 * reads each point positionally, so an object throws "object is not iterable"
 * while it computes the scene's bounds — every time the board is opened, for
 * everyone in it. Asserted across every template because two of the four
 * families draw connectors and they do not share a code path.
 */
describe("connector geometry", () => {
  test("writes points as [x, y] pairs, which is the only form the canvas reads", () => {
    for (const entry of SCAFFOLDS) {
      for (const item of elements(resolve(plan(entry.id)))) {
        if (item.type !== "line" && item.type !== "arrow") continue;

        expect(Array.isArray(item.points)).toBe(true);
        for (const point of item.points as unknown[]) {
          expect(Array.isArray(point)).toBe(true);
          expect(point).toHaveLength(2);
          for (const value of point as unknown[]) {
            expect(Number.isFinite(value)).toBe(true);
          }
        }
      }
    }
  });

  test("gives every connector at least two points to draw between", () => {
    for (const entry of SCAFFOLDS) {
      for (const item of elements(resolve(plan(entry.id)))) {
        if (item.type !== "line" && item.type !== "arrow") continue;
        expect((item.points as unknown[]).length).toBeGreaterThanOrEqual(2);
      }
    }
  });
});
