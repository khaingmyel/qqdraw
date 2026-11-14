/**
 * What the answer is for, as opposed to what it looks like.
 *
 * The tool decides the shape; the strategy decides what belongs inside it. The
 * same three columns are a good retrospective and a bad brainstorm, and the
 * difference is not geometry — it is whether every note is a thing that happened
 * or a thing that might. A planner told "this is a retrospective" writes both
 * anyway; a planner told "this is a critique, be specific about what failed"
 * does not.
 *
 * So the strategy is judged once, with the tool, and code injects the paragraph
 * that matches it. Like every other judgement here, it is a hint and the planner
 * may disagree: a request that plainly asks for something else wins.
 */

export type StrategyId =
  | "diverge"
  | "converge"
  | "organise"
  | "sequence"
  | "critique"
  | "explain";

export type StrategyOption = {
  id: StrategyId;
  /** The Choice's criteria, and the name the hint uses. */
  name: string;
  description: string;
};

export const STRATEGIES: readonly StrategyOption[] = [
  {
    id: "diverge",
    name: "generating options",
    description:
      "The person wants more possibilities than they have: ideas for a name, things to try, features to consider, causes to investigate. Nothing is being judged yet, and quantity is the point.",
  },
  {
    id: "converge",
    name: "choosing between options",
    description:
      "The person is weighing things up and wants a decision: which of these to do first, which option wins, what is worth the effort. The picture ends in a choice, not a longer list.",
  },
  {
    id: "organise",
    name: "sorting what exists",
    description:
      "The material already exists and needs putting somewhere: notes from a workshop grouped up, findings sorted into themes, loose items in the right bucket.",
  },
  {
    id: "sequence",
    name: "laying work out over time",
    description:
      "The person needs to see order: what happens now and what later, the stages of a project, the steps a person goes through, which work precedes which.",
  },
  {
    id: "critique",
    name: "finding what is wrong",
    description:
      "Something exists and is being examined: a review of a design, a retrospective on a project, a look for the causes of a failure, a plan stress-tested before it starts.",
  },
  {
    id: "explain",
    name: "breaking something down",
    description:
      "The person wants to understand something: how a thing is put together, what its parts are for, why it works the way it does, what it is made of.",
  },
];

export function strategyOption(id: StrategyId): StrategyOption {
  return STRATEGIES.find((entry) => entry.id === id)!;
}

export function isStrategy(value: string): value is StrategyId {
  return STRATEGIES.some((entry) => entry.id === value);
}

/**
 * What the planner is told about filling in, for each strategy.
 *
 * Written as rules a person could disagree with, not as adjectives. "Be concrete"
 * is advice a model already believes it is following; "no note may be a category,
 * and every note must be something a reader could disagree with" is advice it can
 * act on.
 */
const GUIDANCE: Record<StrategyId, string> = {
  diverge: `## This request is about generating options

- Produce more than the person asked for, and keep every entry short. A note is a phrase a person could say out loud, not a paragraph.
- Judge nothing. No priorities, no "best", no ordering that implies a verdict, and no entry that only says more work is needed.
- Every option must be distinct. Two notes that differ by a synonym are one note written twice.
- If the material is thin, generate from what a person in this situation would actually try, rather than inventing placeholders like "option 3".`,

  converge: `## This request is about choosing between options

- Every option carries its reason, not just its name. A row that says "Option A" and nothing else has not answered the question.
- Weigh the same criteria across every option, so the picture can be compared down a column and across a row.
- The answer must land somewhere. Finish with a recommendation, or with the one criterion that decides it — a longer list is not a decision.
- Say what would change the answer. A recommendation with no condition attached is a guess dressed up as a conclusion.`,

  organise: `## This request is about sorting what already exists

- Use the person's own words for what goes in each group. Rewriting a note into your vocabulary loses the thing they said.
- Every item belongs to exactly one group. An item that fits two probably belongs to a third group that is missing.
- Group by one idea, not by several at once. A theme that is "pricing and also onboarding" is two themes.
- Leave a group empty rather than filling it with a made-up item. An empty group is an honest answer about the material.`,

  sequence: `## This request is about order over time

- Left to right is forward in time unless the request says otherwise: earlier first.
- Every stage holds things that happen in that stage, not things that happen across all of them.
- Name a stage for what happens in it, in the words the person would use, rather than for a phase of a methodology.
- Do not invent durations, dates or week numbers. The order is the answer; a date the person did not give is a fiction.`,

  critique: `## This request is about finding what is wrong

- Be specific enough to act on. "Communication" is not a finding; "the deploy notes live in one person's head" is.
- Separate what works from what does not before saying what to change, because a change that breaks something that works is not a fix.
- Every problem gets a fix, or is explicitly marked as having none yet. A wall of complaints is not a critique.
- Do not soften. A finding that could describe any project at all has not found anything.`,

  explain: `## This request is about breaking something down

- One level of detail per box. A box that holds both a part and the parts of that part is two boxes.
- Name parts for what they do, not for what they are made of, unless the material is what matters.
- Cover the whole, not the interesting half. A breakdown that skips the boring part is a partial answer.
- Say how the parts meet, not only that they exist. What passes between two of them is usually the useful bit.`,
};

export function strategyGuidance(strategy: StrategyId): string {
  return GUIDANCE[strategy];
}
