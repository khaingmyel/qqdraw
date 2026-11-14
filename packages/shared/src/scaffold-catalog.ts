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
 * Four families rather than seventeen layouts, because people recognise the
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
  | "startstop"
  | "kanban"
  | "roadmap"
  | "journey"
  | "review"
  | "premortem"
  | "themes"
  | "why"
  | "compare"
  | "sprint"
  | "matrix"
  | "priorities"
  | "swot"
  | "mindmap"
  | "fishbone";

export type ScaffoldFamily = "columns" | "axes" | "radial" | "spine";

/** Where a section sits in a 2×2. Only the `axes` family reads it. */
export type Quadrant = "tl" | "tr" | "bl" | "br";

export type ScaffoldOption = {
  id: ScaffoldTemplate;
  /** The Choice's criteria, and the name the hint uses. */
  name: string;
  /**
   * What a person calls it: the gallery card and the frame's tab. `name` stays
   * lowercase and plain because a judge reads it as a criterion, not a title.
   */
  title: string;
  /** One line for the gallery, in a person's words. */
  summary: string;
  description: string;
  family: ScaffoldFamily;
  /**
   * The headings a blank template opens with.
   *
   * Required, because a template that cannot draw without a model is not a
   * template: "draw an empty retro" must work with no content at all.
   */
  sections: readonly string[];
  /**
   * What goes under each heading, one per section, drawn as a muted line under
   * it. This is what makes a blank template usable rather than decorative: a
   * column called "Decide" says nothing about what to write in it.
   *
   * Only drawn under the catalog's own heading. A model that renamed a column
   * has changed what goes in it, and a prompt written for the old name would
   * contradict the new one.
   */
  prompts: readonly string[];
  /**
   * How to run it, in one line along the top of a blank board. Drawn only while
   * the board is empty: once there are notes, the notes are the instructions.
   */
  guide: string;
  /** The two ends of each axis, low then high. Only `axes` reads it. */
  axes?: { x: [string, string]; y: [string, string] };
  /**
   * The corners' own names, for a 2×2 whose quadrants mean something by
   * themselves (Quick wins, Strengths). Drawn only while the catalog's axes are
   * in force: a person who asked for different measures gets corners named by
   * theirs, because "Quick wins" over "cheap, vital" would be a contradiction.
   */
  corners?: Record<Quadrant, string>;
  /**
   * The words in a blank map's centre or a blank fishbone's head, which is the
   * thing the person is meant to replace first. Only `radial` and `spine`.
   */
  focus?: string;
};

export const SCAFFOLDS: readonly ScaffoldOption[] = [
  {
    id: "brainstorm",
    name: "sticky-note wall",
    title: "Brainstorm",
    summary: "Go wide first, then pick what to build on.",
    description:
      "A pile of ideas to generate before judging any of them: options for a name, features to consider, everything we could try. The picture is a wide space of separate short notes.",
    family: "columns",
    sections: ["Ideas", "Build on", "Park"],
    prompts: [
      "One idea per note. Quantity first, no judging yet.",
      "The ideas worth taking further, and how.",
      "Good, but not now. Nothing is thrown away.",
    ],
    guide: "8 minutes of silent writing · read them out · move the strongest to Build on",
  },
  {
    id: "retro",
    name: "retrospective",
    title: "Retrospective",
    summary: "Look back on a sprint and agree what to change.",
    description:
      "A look back at work that has already happened: what went well, what did not, what to change next time. The picture is three columns of notes.",
    family: "columns",
    sections: ["Went well", "Didn't work", "Try next"],
    prompts: [
      "Wins, things that helped, people to thank.",
      "Friction, surprises, things that slowed us down.",
      "One change each, small enough to start on Monday.",
    ],
    guide: "Write alone for 5 minutes · group duplicates · vote on the top three to act on",
  },
  {
    id: "startstop",
    name: "start, stop, continue",
    title: "Start · Stop · Continue",
    summary: "Three verbs that turn feedback into decisions.",
    description:
      "Feedback sorted into what to begin, what to drop and what to keep doing: a team health check, feedback on a process, a quick retro that ends in decisions. The picture is three columns named by a verb.",
    family: "columns",
    sections: ["Start", "Stop", "Continue"],
    prompts: [
      "Something we don't do yet and should.",
      "Something that costs more than it gives.",
      "Something working well that we must protect.",
    ],
    guide: "Every note starts with a verb · one owner per Start · revisit in two weeks",
  },
  {
    id: "kanban",
    name: "kanban board",
    title: "Kanban",
    summary: "Work moving left to right, with a limit on what's in flight.",
    description:
      "Work in flight, moving through stages: to do, doing, done; backlog, in progress, shipped. The picture is columns that stand for a status.",
    family: "columns",
    sections: ["Backlog", "Ready", "Doing", "Review", "Done"],
    prompts: [
      "Everything we might do, roughly in priority order.",
      "Shaped, sized and clear enough to pick up.",
      "In progress now. Keep it to three or fewer.",
      "Waiting on a second pair of eyes.",
      "Shipped. Note the date it landed.",
    ],
    guide: "Pull work from the left · finish before starting · a card stuck for 3 days gets a conversation",
  },
  {
    id: "roadmap",
    name: "roadmap",
    title: "Now · Next · Later",
    summary: "A roadmap by confidence, not by date.",
    description:
      "Work ordered by when it happens: now, next, later; this quarter, next quarter; phase one to three. The picture is columns that stand for a period of time.",
    family: "columns",
    sections: ["Now", "Next", "Later"],
    prompts: [
      "Committed and in progress. Small, specific, owned.",
      "Likely next. Shaped, but open to change.",
      "Bets and directions. Problems, not solutions.",
    ],
    guide: "Write outcomes, not features · detail fades left to right · review every month",
  },
  {
    id: "journey",
    name: "story map",
    title: "Customer journey",
    summary: "What a person does, thinks and feels, stage by stage.",
    description:
      "What a person does, in the order they do it: sign up, browse, buy, return; discover, decide, use, come back. The picture is stages read left to right.",
    family: "columns",
    sections: ["Discover", "Evaluate", "Sign up", "Use", "Come back"],
    prompts: [
      "How they first hear about us. Where they are, what they want.",
      "What they compare, what makes them hesitate.",
      "The first five minutes. Every step and every doubt.",
      "The job they hired us for, and where it gets hard.",
      "Why they return, or why they quietly don't.",
    ],
    guide: "Actions on white notes · pains on pink · ideas on green · read it as one story left to right",
  },
  {
    id: "review",
    name: "critique",
    title: "Design critique",
    summary: "A structured pass that ends in a list of fixes.",
    description:
      "A structured pass over something that exists, finding what to keep and what to fix: a design review, a read-through, a critique of a plan. The picture separates what works from what does not.",
    family: "columns",
    sections: ["Works", "Questions", "Problems", "Fix"],
    prompts: [
      "What to keep, and why it works.",
      "Things you don't understand yet. Ask before judging.",
      "Where it breaks for someone. Describe it, don't solve it.",
      "Agreed changes, each with an owner.",
    ],
    guide: "Critique the work, not the person · say what you see before what you'd do",
  },
  {
    id: "premortem",
    name: "pre-mortem",
    title: "Pre-mortem",
    summary: "Imagine it failed, then work out how to stop that.",
    description:
      "Imagining a plan has already failed and working back to why, before it starts: risks for a launch, what could sink a project, the threats to a migration. The picture is the failure, its warning signs and what prevents it.",
    family: "columns",
    sections: ["It failed because…", "Early warnings", "Prevent it by"],
    prompts: [
      "It's six months from now and it went badly. Why?",
      "What would we notice first, and when?",
      "What we do now so it never gets that far.",
    ],
    guide: "Assume it already failed · everyone writes alone first · the scariest three get an owner",
  },
  {
    id: "themes",
    name: "grouping by theme",
    title: "Affinity map",
    summary: "Sort a wall of notes into named themes.",
    description:
      "Loose material sorted into named groups: everything said in a workshop, the findings of a study, a wall of notes to cluster. The picture is one column per theme.",
    family: "columns",
    sections: ["Unsorted", "Theme A", "Theme B", "Theme C"],
    prompts: [
      "Every raw note lands here first.",
      "Rename me once a pattern shows.",
      "Rename me once a pattern shows.",
      "Rename me once a pattern shows.",
    ],
    guide: "Sort in silence · name a theme only once it has three notes · leave the odd ones out",
  },
  {
    id: "why",
    name: "five whys",
    title: "Five whys",
    summary: "Chase one problem down to its root cause.",
    description:
      "One problem chased down through its causes: why it happened, why that happened, until the root cause. The picture is a chain of questions ending in one conclusion.",
    family: "columns",
    sections: ["Problem", "Why?", "Why?", "Why?", "Root cause"],
    prompts: [
      "What happened, as a fact. No blame, no cause yet.",
      "Why did that happen?",
      "And why did that happen?",
      "And why did that happen?",
      "The cause that, fixed, stops all of the above.",
    ],
    guide: "Answer with facts you can check · stop when the answer is a process, not a person",
  },
  {
    id: "compare",
    name: "comparison",
    title: "Compare options",
    summary: "Weigh options against criteria agreed up front.",
    description:
      "Two or three options weighed against shared criteria: which database, which supplier, which design. The picture is a criterion per row and an option per column.",
    family: "columns",
    sections: ["Criteria", "Option A", "Option B", "Option C"],
    prompts: [
      "What matters, most important first. Agree these before scoring.",
      "How it does on each criterion, in the same order.",
      "How it does on each criterion, in the same order.",
      "How it does on each criterion, in the same order.",
    ],
    guide: "Fix the criteria before looking at options · one note per criterion, lined up across",
  },
  {
    id: "sprint",
    name: "design sprint",
    title: "Design sprint",
    summary: "Five days from a big problem to a tested prototype.",
    description:
      "A fixed run of workshop days: understand, sketch, decide, prototype, test. The picture is the days in order, each holding what happens in it.",
    family: "columns",
    sections: ["Map", "Sketch", "Decide", "Prototype", "Test"],
    prompts: [
      "Monday. The long-term goal, the map, the target moment.",
      "Tuesday. Lightning demos, then solutions sketched alone.",
      "Wednesday. Vote, pick a winner, storyboard it.",
      "Thursday. A realistic facade, just enough to test.",
      "Friday. Five interviews. Patterns, not opinions.",
    ],
    guide: "One decider · no devices in the room · each day builds on the last",
  },
  {
    id: "matrix",
    name: "2×2 matrix",
    title: "Impact / effort",
    summary: "Sort a backlog by what it's worth against what it costs.",
    description:
      "Things sorted by two measures at once: impact against effort, cost against value, risk against reward. The picture is four quadrants around a crossing pair of axes.",
    family: "axes",
    // No headings: a 2×2's four corners are named by its axes (and, while the
    // catalog's axes stand, by `corners`), so a blank matrix never ships words
    // that contradict the first person to ask for a different pair of measures.
    sections: [],
    prompts: [],
    guide: "Place each note against the others, not on its own · start in Quick wins",
    axes: {
      x: ["low effort", "high effort"],
      y: ["low impact", "high impact"],
    },
    corners: {
      tl: "Quick wins",
      tr: "Big bets",
      bl: "Fill-ins",
      br: "Money pit",
    },
  },
  {
    id: "priorities",
    name: "eisenhower matrix",
    title: "Urgent / important",
    summary: "Decide what to do, schedule, hand off or drop.",
    description:
      "Tasks sorted by urgency against importance, to decide what to do now, plan, delegate or drop: a crowded to-do list, a week's priorities, an inbox. The picture is the four quadrants of an Eisenhower matrix.",
    family: "axes",
    sections: [],
    prompts: [],
    guide: "Be honest about urgent · most real work lives in Schedule",
    axes: {
      x: ["urgent", "not urgent"],
      y: ["not important", "important"],
    },
    corners: {
      tl: "Do now",
      tr: "Schedule",
      bl: "Delegate",
      br: "Drop",
    },
  },
  {
    id: "swot",
    name: "swot analysis",
    title: "SWOT",
    summary: "Strengths and weaknesses inside, opportunities and threats outside.",
    description:
      "A position assessed from inside and outside: strengths, weaknesses, opportunities and threats of a product, a team, a plan or a business. The picture is four quadrants split by helpful against harmful and internal against external.",
    family: "axes",
    sections: [],
    prompts: [],
    guide: "Inside is what we control · outside is what we don't · then pair a strength with an opportunity",
    axes: {
      x: ["internal", "external"],
      y: ["harmful", "helpful"],
    },
    corners: {
      tl: "Strengths",
      tr: "Opportunities",
      bl: "Weaknesses",
      br: "Threats",
    },
  },
  {
    id: "mindmap",
    name: "mind map",
    title: "Mind map",
    summary: "One topic in the middle, branching outward.",
    description:
      "One idea opening into branches, each with its own points: a topic explored outward, a plan broken into areas, notes radiating from a centre. The picture is a centre with branches around it.",
    family: "radial",
    sections: ["Goals", "Ideas", "Questions", "Risks", "People"],
    prompts: [
      "What does good look like?",
      "Anything worth trying.",
      "What we don't know yet.",
      "What could go wrong.",
      "Who it's for, who's involved.",
    ],
    guide: "Rename the centre first · one word or phrase per note · branch off a branch freely",
    focus: "Central topic",
  },
  {
    id: "fishbone",
    name: "fishbone",
    title: "Fishbone",
    summary: "Every cause of one problem, sorted into categories.",
    description:
      "One effect with the causes that produced it, sorted into categories: why a launch failed, what makes a process slow, the reasons for a defect. The picture is a spine, a head and bones.",
    family: "spine",
    sections: ["People", "Process", "Tools", "Materials", "Measurement", "Environment"],
    prompts: [
      "Skills, ownership, handoffs.",
      "Steps, reviews, approvals.",
      "Software, systems, equipment.",
      "Inputs, data, dependencies.",
      "Metrics, alerts, what we didn't see.",
      "Deadlines, pressure, surroundings.",
    ],
    guide: "Write the problem in the head · list causes under each bone · circle the likeliest",
    focus: "The problem",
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
