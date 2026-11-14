import { choice, noul } from "@typesafe-ai/sdk";
import { env } from "../env.ts";
import { fetchSystemOne, type SystemOneTransport } from "./system-one.ts";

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
 * what to do about it, and the mapping from that to a hint is the table below.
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

/** A companion Noul at or above this says the request is a diagram at all. */
export const DIAGRAM_FITS_YES = 0.7;

export type DialectHint = {
  dialect: Dialect;
  /** The likelihood the answer is right: 1 when the request named it. */
  probability: number;
  /** Traced because a wrong hint is a bug in code or in the model, not both. */
  source: "named" | "model";
};

export type DialectDeps = { transport?: SystemOneTransport };

/**
 * A dialect the request names outright, or null when it names none or both.
 *
 * This is the half of the judgement a person could make with grep, so it is made
 * in code and costs nothing. Naming both — "a flowchart of the sign-in
 * sequence" — is left to the planner rather than resolved by guessing.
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
 * What to tell the planner, or nothing.
 *
 * The table, and every row of it:
 *
 *   the request names a dialect        → hint it, without a call
 *   is_diagram < DIAGRAM_FITS_YES      → no hint: probably a picture, and a
 *                                        dialect would be noise
 *   p < DIALECT_PROBABILITY            → no hint: the choice was not settled
 *   otherwise                          → hint
 *
 * Every row that is not a hint is the same row on purpose. An unsolicited nudge
 * is worse than none: the planner already chooses, and a wrong hint bends every
 * region of the answer at once.
 */
export async function decideDialect(
  prompt: string,
  signal?: AbortSignal,
  deps: DialectDeps = {},
): Promise<DialectHint | null> {
  const named = namedDialect(prompt);
  if (named) return { dialect: named, probability: 1, source: "named" };
  if (signal?.aborted) return null;

  const transport = deps.transport ?? fetchSystemOne;
  const result = await transport.systemOne({
    model: env.typesafeModel,
    state: {
      request: prompt,
      dialects: DIALECTS.map(({ id, description }) => ({ id, description })),
    },
    questions: {
      dialect: choice(
        "Which of `dialects` does `request` describe?",
        Object.fromEntries(
          DIALECTS.map((entry) => [entry.id, entry.description]),
        ),
      ),
      // A Choice always picks something, so ask separately whether the request
      // is a diagram at all — that is what separates "nothing fits" from
      // "the best of a bad set".
      is_diagram: noul(
        "Does `request` describe a system, a process or a set of steps, rather than a picture of a single thing?",
      ),
    },
  });

  const chosen = result.answers.dialect;
  const fits = result.answers.is_diagram;
  if (chosen?.type !== "choice" || fits?.type !== "noul") {
    throw new Error("The model did not answer the dialect question.");
  }
  if (!isDialect(chosen.choice)) {
    throw new Error(`The model chose a dialect nobody offered: ${chosen.choice}`);
  }

  if (fits.noul < DIAGRAM_FITS_YES) return null;

  const probability = chosen.probabilities[chosen.choice] ?? 0;
  if (probability < DIALECT_PROBABILITY) return null;

  return { dialect: chosen.choice, probability, source: "model" };
}

function isDialect(value: string): value is Dialect {
  return DIALECTS.some((entry) => entry.id === value);
}

/**
 * What the planner is told, in the words it is already thinking in.
 *
 * Written as a hint rather than an instruction, and it says so: the planner owns
 * the choice, and the escape clause is what stops a request that names its own
 * diagram from being bent to match a judgement about a sentence.
 */
export function dialectHintText(hint: DialectHint): string {
  const name =
    DIALECTS.find((entry) => entry.id === hint.dialect)?.name ?? hint.dialect;
  // "an entity-relationship diagram", "a flowchart": the name decides.
  const article = /^[aeiou]/i.test(name) ? "an" : "a";

  return `Drawing hint: this reads as ${article} ${name}. Use that for a diagram answer unless the request plainly says otherwise, and ignore this if the request is a sketch or an edit.`;
}
