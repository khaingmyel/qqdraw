import type { Question } from "@typesafe-ai/sdk";
import { env } from "../env.ts";

/**
 * The one place that talks to `/v1/systemone`.
 *
 * Two callers need it — the label judge and the diagram-type router — and each
 * brings its own questions. What they share is the endpoint, the wire format and
 * the Bun workaround below, which is exactly the kind of thing that should exist
 * once.
 */

/** The agent is not allowed to hang a board behind a slow call. */
const REQUEST_TIMEOUT_MS = 15_000;

/** The fields of an answer a caller may read, and nothing else. */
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

export type SystemOneTransport = {
  systemOne(request: {
    model: string;
    state: unknown;
    questions: Record<string, Question>;
  }): Promise<WireResult>;
};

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
export const fetchSystemOne: SystemOneTransport = {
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
