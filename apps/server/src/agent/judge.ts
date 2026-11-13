import { choice, noul, type Question } from "@typesafe-ai/sdk";
import {
  LABEL_VOCABULARY,
  facetForLabel,
} from "@qqdraw/shared";
import { env } from "../env.ts";

/**
 * Where a Choice's probability stops being good enough to place an element.
 *
 * A probability is the likelihood that the answer is correct. `confidence` is
 * not: it only says how concentrated the distribution is, so it is not the gate
 * here. Both thresholds live together, in one module, because they are the part
 * people retune.
 */
export const PLACE_PROBABILITY = 0.6;

/** A companion Noul at or above this says something fits. */
export const FITS_YES = 0.7;

/** At or below this it says nothing fits. Between the two, nobody is sure. */
export const FITS_NO = 0.3;

/** One request carries every unresolved label; past this, split the work. */
export const MAX_JUDGED_ITEMS = 60;

/** The agent is not allowed to hang a board behind a slow call. */
const REQUEST_TIMEOUT_MS = 15_000;

export type JudgeOption = { id: string; description: string };

export type JudgeItem = { id: string; label: string };

export type JudgeOutcome = "place" | "place-uncertain" | "unfiled";

export type JudgeDecision = {
  id: string;
  label: string;
  /** The chosen option id, or null when nothing was chosen. */
  option: string | null;
  outcome: JudgeOutcome;
  /** Probability of the chosen option. Null when code settled it alone. */
  probability: number | null;
  /** Companion Noul: the probability that any option fits. */
  fits: number | null;
  source: "label" | "model" | "unresolved";
};

export type JudgeResult = {
  decisions: JudgeDecision[];
  /** The versioned model that answered, so results can be traced to a build. */
  model: string | null;
  usage: { inputTokens: number | null; outputTokens: number | null } | null;
};

/** The fields of an answer this module reads, and nothing else. */
export type WireAnswer =
  | {
      type: "choice";
      choice: string;
      confidence: number;
      probabilities: Record<string, number>;
    }
  | { type: "noul"; noul: number };

export type WireResult = {
  model: string;
  answers: Record<string, WireAnswer>;
  usage: { input_tokens: number | null; output_tokens: number | null } | null;
};

export type JudgeTransport = {
  systemOne(request: {
    model: string;
    state: unknown;
    questions: Record<string, Question>;
  }): Promise<WireResult>;
};

export type JudgeDeps = { transport?: JudgeTransport };

/**
 * Every cell of the table has an outcome, including the band where the Noul
 * cannot say either way — that case is placed, but visibly flagged.
 */
export function outcomeFor(probability: number, fits: number): JudgeOutcome {
  if (fits <= FITS_NO) return "unfiled";
  if (probability < PLACE_PROBABILITY) return "unfiled";
  return fits >= FITS_YES ? "place" : "place-uncertain";
}

/**
 * Talks to `/v1/systemone` directly rather than through the SDK's client.
 *
 * The SDK buffers responses by taking a reader on a clone and a second reader on
 * the original; on Bun 1.4 the second reader marks the body consumed, so every
 * call fails with `Body already used`. The request and response are plain JSON,
 * so the client is the only piece not worth working around — the question
 * builders and their types still come from the package. Swap this back to
 * `TypeSafeClient` once the SDK handles Bun's `Response`.
 */
const fetchTransport: JudgeTransport = {
  async systemOne(request) {
    if (!env.typesafeEnabled) {
      throw new Error(
        "The agent has no model to ask: TYPESAFE_API_KEY is not set.",
      );
    }

    const response = await fetch(env.typesafeSystemOneUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.typesafeApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const body = await response.text();

    // A failure is an error, never an empty answer: "could not ask" and
    // "nothing fits" must not look the same to the caller.
    if (!response.ok) {
      throw new Error(
        `TypeSafe returned ${response.status}: ${body.slice(0, 300)}`,
      );
    }

    const parsed = JSON.parse(body) as Partial<WireResult>;
    if (typeof parsed.model !== "string" || !parsed.answers) {
      throw new Error("TypeSafe returned a response with no answers.");
    }

    return {
      model: parsed.model,
      answers: parsed.answers,
      usage: parsed.usage ?? null,
    };
  },
};

/**
 * Resolves labels to facets.
 *
 * Anything a person would call obvious is settled in code; only what is left
 * goes to the model, in one request, with a companion Noul so code can tell
 * "this fits nothing" from "this fits something, weakly".
 */
export async function resolveFacets(
  items: readonly JudgeItem[],
  deps: JudgeDeps = {},
): Promise<JudgeResult> {
  const decisions: JudgeDecision[] = [];
  const pending: { at: number; item: JudgeItem }[] = [];

  for (const item of items) {
    const label = item.label.trim();
    const facet = label.length > 0 ? facetForLabel(label) : null;

    decisions.push({
      id: item.id,
      label,
      option: facet,
      outcome: facet ? "place" : "unfiled",
      probability: null,
      fits: null,
      source: facet ? "label" : "unresolved",
    });

    if (!facet && label.length > 0) pending.push({ at: decisions.length - 1, item });
  }

  if (pending.length === 0) {
    return { decisions, model: null, usage: null };
  }
  if (pending.length > MAX_JUDGED_ITEMS) {
    throw new Error(
      `Too many labels to judge at once: ${pending.length} > ${MAX_JUDGED_ITEMS}`,
    );
  }

  const judged = await ask(
    LABEL_VOCABULARY.map((facet) => ({
      id: facet.id,
      description: facet.description,
    })),
    pending.map((entry) => entry.item),
    deps.transport ?? fetchTransport,
  );

  for (const [offset, entry] of pending.entries()) {
    const answer = judged.decisions[offset]!;
    decisions[entry.at] = {
      ...answer,
      id: entry.item.id,
      label: entry.item.label.trim(),
    };
  }

  return { decisions, model: judged.model, usage: judged.usage };
}

/**
 * One request for every item. Questions run in parallel and cannot see each
 * other, so each one names its own item by path rather than an id to look up.
 */
async function ask(
  options: readonly JudgeOption[],
  items: readonly JudgeItem[],
  transport: JudgeTransport,
): Promise<JudgeResult> {
  const state = {
    facets: options.map((option) => ({
      id: option.id,
      description: option.description,
    })),
    items: items.map((item) => ({ label: item.label })),
  };

  const criteria = Object.fromEntries(
    options.map((option) => [option.id, option.description]),
  );

  const questions: Record<string, Question> = {};
  for (const [index] of items.entries()) {
    questions[`facet_${index}`] = choice(
      `Which of \`facets\` does \`items[${index}].label\` describe?`,
      criteria,
    );
    // A Choice always picks something, so ask separately whether anything fits.
    questions[`fits_${index}`] = noul(
      `Does \`items[${index}].label\` describe any of \`facets\`?`,
    );
  }

  const result = await transport.systemOne({
    model: env.typesafeModel,
    state,
    questions,
  });

  const decisions = items.map((item, index): JudgeDecision => {
    const chosen = result.answers[`facet_${index}`];
    const fits = result.answers[`fits_${index}`];

    if (chosen?.type !== "choice" || fits?.type !== "noul") {
      throw new Error(`The model did not answer label ${index}.`);
    }

    const probability = chosen.probabilities[chosen.choice] ?? 0;

    return {
      id: item.id,
      label: item.label,
      option: chosen.choice,
      outcome: outcomeFor(probability, fits.noul),
      probability,
      fits: fits.noul,
      source: "model",
    };
  });

  return {
    decisions,
    model: result.model,
    usage: result.usage
      ? {
          inputTokens: result.usage.input_tokens,
          outputTokens: result.usage.output_tokens,
        }
      : null,
  };
}
