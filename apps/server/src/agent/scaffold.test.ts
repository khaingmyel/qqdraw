import { describe, expect, test } from "bun:test";
import {
  isLinearElement,
  normaliseLinearPoints,
  type SceneElement,
} from "@qqdraw/shared";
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
  const x = Number(item.x);
  const y = Number(item.y);

  // A line's drawn extent is its points, not `x` to `x + width`: its origin is
  // the first point, so a stroke that runs up or left sits outside that box.
  const points = isLinearElement(item)
    ? normaliseLinearPoints(item.points)
    : null;
  if (points === null) {
    return { x, y, width: Number(item.width), height: Number(item.height) };
  }

  const xs = points.map(([px]) => x + px);
  const ys = points.map(([, py]) => y + py);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);

  return {
    x: minX,
    y: minY,
    width: Math.max(...xs) - minX,
    height: Math.max(...ys) - minY,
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

/** Everything but the containers: what may hold a note is not its peer. */
function notesOnly(list: readonly SceneElement[]): SceneElement[] {
  return list.filter((item) => !String(item.id).includes("-p-"));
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

  test("leads a blank board with how to run it", () => {
    for (const entry of SCAFFOLDS) {
      const guide = elements(resolve(plan(entry.id))).find((item) =>
        String(item.id).endsWith("-guide"),
      );
      expect(guide?.text).toBe(entry.guide);
    }
  });

  test("drops the guide once anything is written", () => {
    const filled = plan("retro", [
      { label: "Went well", items: ["shipped it"], at: null },
    ]);
    const guide = elements(resolve(filled)).find((item) =>
      String(item.id).endsWith("-guide"),
    );
    expect(guide).toBeUndefined();
  });

  test("puts the guide above everything else it draws", () => {
    for (const entry of SCAFFOLDS) {
      const list = elements(resolve(plan(entry.id)));
      const guide = list.find((item) => String(item.id).endsWith("-guide"))!;
      const below = Number(guide.y) + Number(guide.height);
      for (const item of list) {
        if (item === guide) continue;
        expect(Number(item.y)).toBeGreaterThanOrEqual(below);
      }
    }
  });

  test("names a blank frame after its template", () => {
    // The catalog's title, not its lowercase `name`: the name is a criterion the
    // judge reads, the title is what a person sees on the frame's tab.
    expect(scaffoldTitle(plan("retro"))).toBe("Retrospective");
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
    // Backlog, Ready, Doing, Review, Done — with nothing in them, which is the point.
    expect(panels).toHaveLength(5);
  });

  test("gives a blank column room to write in, not a strip", () => {
    const panel = elements(resolve(plan("retro"))).find(
      (item) => item.id.includes("-p-0") && item.type === "rectangle",
    )!;
    // Four notes' worth of body under the heading and its prompt.
    expect(Number(panel.height)).toBeGreaterThan(4 * 64);
  });

  test("says what goes under each catalog heading", () => {
    const hints = elements(resolve(plan("retro")))
      .filter((item) => String(item.id).endsWith("-hint"))
      .map((item) => String(item.text).replace(/\n/g, " "));

    expect(hints).toEqual([...scaffoldOption("retro").prompts]);
  });

  test("keeps every prompt inside its column, clear of the first note", () => {
    const filled = plan(
      "retro",
      scaffoldOption("retro").sections.map((label) => ({
        label,
        items: ["a note"],
        at: null,
      })),
    );
    const list = elements(resolve(filled));

    for (const hint of list.filter((item) => String(item.id).endsWith("-hint"))) {
      const column = String(hint.id).match(/-p-(\d+)-hint$/)![1];
      const panel = list.find(
        (item) => item.id.endsWith(`-p-${column}`) && item.type === "rectangle",
      )!;
      const firstNote = list.find((item) =>
        item.id.endsWith(`-c-${column}-0`),
      )!;

      expect(inside(rectOf(hint), rectOf(panel))).toBe(true);
      expect(Number(hint.y) + Number(hint.height)).toBeLessThanOrEqual(
        Number(firstNote.y),
      );
    }
  });

  test("drops the prompt under a heading the answer renamed", () => {
    const renamed = plan("retro", [
      { label: "Went well", items: [], at: null },
      { label: "Lacked", items: [], at: null },
    ]);
    const hints = elements(resolve(renamed)).filter((item) =>
      String(item.id).endsWith("-hint"),
    );

    // "Went well" kept its place and its prompt; "Lacked" is the answer's own.
    expect(hints).toHaveLength(1);
    expect(hints[0]!.text).toContain("Wins");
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
    // The quadrant washes hold the notes on purpose; peers must not collide.
    expect(colliding(notesOnly(elements(result)))).toEqual([]);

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
    expect(colliding(notesOnly(elements(resolve(sorted))))).toEqual([]);
  });

  test("draws four washes that never touch, each holding its own notes", () => {
    const list = elements(resolve(sorted));
    const washes = list.filter(
      (item) => item.type === "rectangle" && String(item.id).includes("-p-q-"),
    );

    expect(washes).toHaveLength(4);
    expect(colliding(washes)).toEqual([]);

    for (const note of boxes(list).filter((item) => item.id.includes("-c-"))) {
      const at = String(note.id).match(/-c-(tl|tr|bl|br)-/)![1];
      const wash = washes.find((item) => item.id.endsWith(`-p-q-${at}`))!;
      expect(inside(rectOf(note), rectOf(wash))).toBe(true);
    }
  });

  test("keeps both axes in the gutters between the washes", () => {
    const list = elements(resolve(sorted));
    const washes = list.filter((item) => String(item.id).includes("-p-q-"));
    const [horizontal, vertical] = list.filter((item) => item.type === "line");

    for (const wash of washes) {
      const rect = rectOf(wash);
      const y = Number(horizontal!.y);
      const x = Number(vertical!.x);
      expect(y > rect.y && y < rect.y + rect.height).toBe(false);
      expect(x > rect.x && x < rect.x + rect.width).toBe(false);
    }
  });

  test("names a blank catalog matrix's corners", () => {
    const texts = elements(resolve(plan("swot"))).map((item) => item.text);
    for (const name of ["Strengths", "Weaknesses", "Opportunities", "Threats"]) {
      expect(texts).toContain(name);
    }
  });

  test("puts each catalog corner where its axes say it belongs", () => {
    const list = elements(resolve(plan("swot")));
    const named = (text: string) => list.find((item) => item.text === text)!;
    const [horizontal, vertical] = list.filter((item) => item.type === "line");

    // Helpful is up, internal is left: Strengths sits top left, Threats bottom right.
    expect(Number(named("Strengths").y)).toBeLessThan(Number(horizontal!.y));
    expect(Number(named("Strengths").x)).toBeLessThan(Number(vertical!.x));
    expect(Number(named("Threats").y)).toBeGreaterThan(Number(horizontal!.y));
    expect(Number(named("Threats").x)).toBeGreaterThan(Number(vertical!.x));
  });

  test("drops the catalog's corner names when the person chose other axes", () => {
    const texts = elements(
      resolve(
        plan("matrix", [], {
          axes: { x: ["cheap", "dear"], y: ["minor", "vital"] },
        }),
      ),
    ).map((item) => item.text);

    // "Quick wins" over "vital, cheap" would contradict the person's measures.
    expect(texts).not.toContain("Quick wins");
    expect(texts).toContain("vital, cheap");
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

  test("never runs a branch's connector through its own prompt", () => {
    const list = elements(resolve(plan("mindmap")));
    for (const hint of list.filter((item) => String(item.id).endsWith("-hint"))) {
      const own = String(hint.id).match(/-map-(\d+)-hint$/)![1];
      const line = list.find((item) => item.id.endsWith(`-map-${own}-l`))!;
      // The connector's box: a prompt clear of it is clear of the line.
      expect(overlaps(hint, line)).toBe(false);
    }
  });

  test("asks for the topic in a blank centre, rather than naming the template", () => {
    const list = elements(resolve(plan("mindmap")));
    expect(list.some((item) => item.text === "Central topic")).toBe(true);
    expect(list.some((item) => item.text === "mind map")).toBe(false);
  });

  test("keeps a blank map's prompts clear of every other branch", () => {
    const list = elements(resolve(plan("mindmap")));
    const hints = list.filter((item) => String(item.id).endsWith("-hint"));
    expect(hints).toHaveLength(scaffoldOption("mindmap").sections.length);

    // A prompt hangs under its own branch; it must not land on a neighbour.
    for (const hint of hints) {
      const own = String(hint.id).match(/-map-(\d+)-hint$/)![1];
      for (const branch of boxes(list)) {
        if (branch.id.endsWith(`-map-${own}`) || branch.type === "ellipse") continue;
        expect(overlaps(hint, branch)).toBe(false);
      }
    }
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

  test("asks for the problem in a blank head", () => {
    const list = elements(resolve(plan("fishbone")));
    expect(list.some((item) => item.text === "The problem")).toBe(true);
  });

  test("keeps an empty bone's prompt clear of every card", () => {
    const list = elements(resolve(plan("fishbone")));
    const hints = list.filter((item) => String(item.id).endsWith("-hint"));
    expect(hints).toHaveLength(scaffoldOption("fishbone").sections.length);

    for (const hint of hints) {
      for (const card of boxes(list)) {
        expect(overlaps(hint, card)).toBe(false);
      }
    }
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

  test("starts every connector's points at the origin it sits at", () => {
    // The canvas's linear editor asserts this whenever the element is selected:
    // a first point anywhere else logs "Linear element is not normalized" and
    // jumps the line the first time somebody drags it.
    for (const entry of SCAFFOLDS) {
      for (const item of elements(resolve(plan(entry.id)))) {
        if (item.type !== "line" && item.type !== "arrow") continue;

        expect((item.points as number[][])[0]).toEqual([0, 0]);
      }
    }
  });
});
