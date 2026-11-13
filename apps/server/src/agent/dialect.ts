/**
 * Which kind of diagram a request is asking for.
 *
 * The planner can choose a dialect on its own, and usually does. This exists
 * because the choice is the one part of a drawing that a model gets wrong in a
 * way no later step can repair: a request flow drawn as a flowchart is not a
 * worse picture, it is a picture of the wrong thing, and code cannot tell by
 * looking at it. So the judgement is made once, cheaply, before the planner is
 * asked — and the planner is free to disagree, because it can see the request
 * and the board while this can only see the words.
 *
 * Jev judges; code decides. The model is asked what the request describes, never
 * what to do about it. The judgement itself is made in `brief.ts`, with the tool
 * and the strategy in the same call; what lives here is the vocabulary that
 * answer is turned into.
 */

/**
 * The dialects a hint may name — exactly the ones the builders can draw.
 *
 * This list is the router's whole vocabulary, and it has to grow with the
 * server: suggesting an entity-relationship diagram before there is a reader for
 * one would produce a flowchart wearing the wrong name. Adding an entry is one
 * line here plus whatever reads it: a flowchart and a sequence have a builder of
 * their own, while an ERD and a state machine reuse the graph's layout.
 */
export type Dialect =
  | "flowchart"
  | "sequence"
  | "entity_relationship"
  | "state";

export type DialectOption = {
  id: Dialect;
  /** The Choice's criteria, and the name the hint uses. */
  name: string;
  description: string;
};

export const DIALECTS: readonly DialectOption[] = [
  {
    id: "flowchart",
    name: "flowchart",
    description:
      "Parts that exist together and are connected: an architecture, an org chart, an outline, a decision tree, a plan with stages. The picture answers what the pieces are and how they relate.",
  },
  {
    id: "sequence",
    name: "sequence diagram",
    description:
      "Messages between named parties in an order over time: a request flow, a sign-in handshake, an API call sequence, a conversation. The picture answers who says what to whom, and in what order.",
  },
  {
    id: "entity_relationship",
    name: "entity-relationship diagram",
    description:
      "Things that hold data and are related to each other: customers and orders, tables and their keys, records and the links between them. The picture answers what each thing holds, and how many of one belong to another.",
  },
  {
    id: "state",
    name: "state diagram",
    description:
      "One thing moving between conditions as events happen: an order's lifecycle, a ticket's stages, a connection's states, a sign-up that may be abandoned. The picture answers what condition something is in, and what moves it to the next.",
  },
];

/**
 * Where a Choice's probability stops being good enough to hint with.
 *
 * As in `judge.ts`, this is the probability that the answer is right, not the
 * answer's `confidence`: concentration is not correctness, so it is not the
 * gate. Both thresholds live here because they are the part people retune.
 */
export const DIALECT_PROBABILITY = 0.65;

/**
 * A dialect the request names outright, or null when it names none or both.
 *
 * This is the half of the judgement a person could make with grep, so it is made
 * in code and costs nothing. Naming both — "a flowchart of the sign-in
 * sequence" — is deliberately unresolved: two hits is a request that means both,
 * and picking one would draw half of it.
 */
const NAMED: readonly { dialect: Dialect; pattern: RegExp }[] = [
  { dialect: "sequence", pattern: /\bsequence[\s-]*diagram\b/i },
  { dialect: "flowchart", pattern: /\bflow[\s-]?chart\b/i },
  {
    dialect: "entity_relationship",
    pattern: /\b(?:er|entity[\s-]*relationship)\s+diagram\b/i,
  },
  { dialect: "entity_relationship", pattern: /\berd\b/i },
  // "state machine" is the phrasing people most often reach for, so it counts
  // as naming the dialect just as the Mermaid header does.
  { dialect: "state", pattern: /\bstate[\s-]*(?:diagram|machine)\b/i },
];

export function namedDialect(prompt: string): Dialect | null {
  const hits = NAMED.filter((entry) => entry.pattern.test(prompt));
  return hits.length === 1 ? hits[0]!.dialect : null;
}

/**
 * What the planner is told, in the words it is already thinking in.
 *
 * Written as a hint rather than an instruction, and it says so: the planner owns
 * the choice, and the escape clause is what stops a request that names its own
 * diagram from being bent to match a judgement about a sentence.
 */
export function dialectHintText(hint: Dialect): string {
  const name = DIALECTS.find((entry) => entry.id === hint)?.name ?? hint;
  // "an entity-relationship diagram", "a flowchart": the name decides.
  const article = /^[aeiou]/i.test(name) ? "an" : "a";

  return `Drawing hint: this reads as ${article} ${name}. Use that for a diagram answer unless the request plainly says otherwise, and ignore this if the request is a sketch, a scaffold or an edit.`;
}
