/**
 * A planning scaffold: the box a thought goes in.
 *
 * A diagram answers "what are the parts". A scaffold answers "where does my
 * thinking go" — a retro with three columns, a 2×2 to sort a backlog into, a
 * mind map with a middle to branch from. The model's job is the content; the
 * geometry, the headings and the empty state are decided here, which is what
 * lets a bare template draw in a few hundred milliseconds with no tokens spent.
 *
 * Templates are the vocabulary. Like `DIALECTS`, this list may only name things
 * that have a builder: a template with no geometry is a card that draws nothing,
 * and code cannot tell by looking at it.
 *
 * Four families rather than thirteen layouts, because people recognise the
 * family and not the instance: a retro and a kanban are the same columns with
 * different headings, and adding a third is a line in the catalog.
 *
 * The catalog lives in `shared` rather than in the server because it has two
 * producers and must have one vocabulary: the agent chooses a template from it
 * when it reads a request, and a person picks the same template from the board's
 * gallery. A gallery offering a layout the agent cannot draw — or a layout the
 * agent drawing one the gallery does not list — would be two catalogs drifting.
 */

export type ScaffoldTemplate =
  | "brainstorm"
  | "retro"
  | "kanban"
  | "roadmap"
  | "journey"
  | "review"
  | "themes"
  | "why"
  | "compare"
  | "sprint"
  | "matrix"
  | "mindmap"
  | "fishbone";

export type ScaffoldFamily = "columns" | "axes" | "radial" | "spine";

/** Where a section sits in a 2×2. Only the `axes` family reads it. */
export type Quadrant = "tl" | "tr" | "bl" | "br";

export type ScaffoldOption = {
  id: ScaffoldTemplate;
  /** The Choice's criteria, and the name the hint uses. */
  name: string;
  description: string;
  family: ScaffoldFamily;
  /**
   * The headings a blank template opens with.
   *
   * Required, because a template that cannot draw without a model is not a
   * template: "draw an empty retro" must work with no content at all.
   */
  sections: readonly string[];
  /** The two ends of each axis, low then high. Only `axes` reads it. */
  axes?: { x: [string, string]; y: [string, string] };
};

export const SCAFFOLDS: readonly ScaffoldOption[] = [
  {
    id: "brainstorm",
    name: "sticky-note wall",
    description:
      "A pile of ideas to generate before judging any of them: options for a name, features to consider, everything we could try. The picture is a wide space of separate short notes.",
    family: "columns",
    sections: ["Ideas", "Build on", "Park"],
  },
  {
    id: "retro",
    name: "retrospective",
    description:
      "A look back at work that has already happened: what went well, what did not, what to change next time. The picture is three columns of notes.",
    family: "columns",
    sections: ["Went well", "Didn't work", "Try next"],
  },
  {
    id: "kanban",
    name: "kanban board",
    description:
      "Work in flight, moving through stages: to do, doing, done; backlog, in progress, shipped. The picture is columns that stand for a status.",
    family: "columns",
    sections: ["Backlog", "Doing", "Done"],
  },
  {
    id: "roadmap",
    name: "roadmap",
    description:
      "Work ordered by when it happens: now, next, later; this quarter, next quarter; phase one to three. The picture is columns that stand for a period of time.",
    family: "columns",
    sections: ["Now", "Next", "Later"],
  },
  {
    id: "journey",
    name: "story map",
    description:
      "What a person does, in the order they do it: sign up, browse, buy, return; discover, decide, use, come back. The picture is stages read left to right.",
    family: "columns",
    sections: ["Discover", "Decide", "Use", "Return"],
  },
  {
    id: "review",
    name: "critique",
    description:
      "A structured pass over something that exists, finding what to keep and what to fix: a design review, a read-through, a critique of a plan. The picture separates what works from what does not.",
    family: "columns",
    sections: ["Keep", "Problems", "Fix"],
  },
  {
    id: "themes",
    name: "grouping by theme",
    description:
      "Loose material sorted into named groups: everything said in a workshop, the findings of a study, a wall of notes to cluster. The picture is one column per theme.",
    family: "columns",
    sections: ["Theme", "Evidence", "Next step"],
  },
  {
    id: "why",
    name: "five whys",
    description:
      "One problem chased down through its causes: why it happened, why that happened, until the root cause. The picture is a chain of questions ending in one conclusion.",
    family: "columns",
    sections: ["Problem", "Why", "Why", "Root cause"],
  },
  {
    id: "compare",
    name: "comparison",
    description:
      "Two or three options weighed against shared criteria: which database, which supplier, which design. The picture is a criterion per row and an option per column.",
    family: "columns",
    sections: ["Criterion", "Option A", "Option B"],
  },
  {
    id: "sprint",
    name: "design sprint",
    description:
      "A fixed run of workshop days: understand, sketch, decide, prototype, test. The picture is the days in order, each holding what happens in it.",
    family: "columns",
    sections: ["Understand", "Sketch", "Decide", "Prototype", "Test"],
  },
  {
    id: "matrix",
    name: "2×2 matrix",
    description:
      "Things sorted by two measures at once: impact against effort, urgency against importance, cost against value. The picture is four quadrants around a crossing pair of axes.",
    family: "axes",
    // No headings: a 2×2's four corners are named by its axes, so a blank matrix
    // that shipped with "Quick wins" hard-coded would contradict the first person
    // to ask for a different pair of measures.
    sections: [],
    axes: {
      x: ["low effort", "high effort"],
      y: ["low impact", "high impact"],
    },
  },
  {
    id: "mindmap",
    name: "mind map",
    description:
      "One idea opening into branches, each with its own points: a topic explored outward, a plan broken into areas, notes radiating from a centre. The picture is a centre with branches around it.",
    family: "radial",
    sections: ["Branch", "Branch", "Branch"],
  },
  {
    id: "fishbone",
    name: "fishbone",
    description:
      "One effect with the causes that produced it, sorted into categories: why a launch failed, what makes a process slow, the reasons for a defect. The picture is a spine, a head and bones.",
    family: "spine",
    sections: ["People", "Process", "Tooling", "Environment"],
  },
];

export function scaffoldOption(id: ScaffoldTemplate): ScaffoldOption {
  return SCAFFOLDS.find((entry) => entry.id === id)!;
}

export function isScaffoldTemplate(value: string): value is ScaffoldTemplate {
  return SCAFFOLDS.some((entry) => entry.id === value);
}

/** Caps, so a model answering a workshop into one section cannot fill a board. */
export const MAX_SCAFFOLD_SECTIONS = 8;
export const MAX_SCAFFOLD_ITEMS = 12;
export const MAX_SCAFFOLD_LABEL = 48;
export const MAX_SCAFFOLD_ITEM = 120;
export const MAX_SCAFFOLD_TITLE = 80;

export type ScaffoldSection = {
  label: string;
  items: string[];
  /** Where it sits, for the `axes` family. Absent everywhere else. */
  at: Quadrant | null;
};

export type ScaffoldPlan = {
  template: ScaffoldTemplate;
  /** Blank when the answer gave none; the frame then carries the template name. */
  title: string;
  sections: ScaffoldSection[];
  /** Overrides the catalog's axis ends when the person's words differ. */
  axes: { x: [string, string]; y: [string, string] } | null;
};

/**
 * A scaffold asked for by a person rather than by a model: the gallery's blank
 * template.
 *
 * Deliberately narrower than `ScaffoldPlan`: the headings and the axis ends come
 * from the catalog, so a request only has to name a template and, optionally,
 * what to call it. Everything a model may add — items, quadrant placement, its
 * own axis wording — is absent because there is nothing to add when the point is
 * an empty box to fill in.
 */
export type ScaffoldRequest = {
  template: ScaffoldTemplate;
  title?: string;
};
