import { env } from "../env.ts";
import {
  MAX_PLAN_EDGES,
  MAX_PLAN_LABEL_LENGTH,
  MAX_PLAN_NODES,
  MAX_PLAN_TITLE_LENGTH,
  PLAN_NODE_KINDS,
} from "./plan.ts";
import {
  MAX_PARTITION_REGIONS,
  parsePartition,
  stubPartition,
} from "./partition.ts";
import type { Planner } from "./run.ts";

/**
 * The planner that asks a model, and the transport that reaches one.
 *
 * Two jobs kept apart: this file decides *what to ask* and what to accept back;
 * `ChatTransport` knows how to make an OpenAI-compatible request. That split is
 * what lets the whole planning path be tested against a fake transport, with no
 * network and no key.
 *
 * A model is asked for meaning only — nodes, edges, kinds. It never sees a
 * coordinate and is never asked for one, because geometry is computed from the
 * plan and a model that guesses positions produces overlapping boxes.
 */

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type ChatRequest = {
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
};

export type ChatTransport = {
  /** Returns the assistant's raw text. Parsing is the caller's problem. */
  complete(request: ChatRequest): Promise<string>;
};

/** A model is not allowed to hang a board behind a request. */
const REQUEST_TIMEOUT_MS = 60_000;

/** One repair is worth it; a third attempt is just paying twice for the same answer. */
const MAX_ATTEMPTS = 2;

const SYSTEM_PROMPT = `You turn one request into a drawing: a few named regions, each with the nodes it needs and the edges between them.

Rules:
- Answer with as many regions as the request actually needs, up to ${MAX_PARTITION_REGIONS}. One is a legitimate answer for a small request; more is not better.
- A role is one or two lowercase words naming the region: "introduction", "checkout", "week-one".
- Give a region as many nodes as it genuinely needs and no more. Two is a fine answer. Do not pad a small region to match a large one.
- A node id is local to its plan and only connects edges; it is never shown.
- A node kind is one of: ${PLAN_NODE_KINDS.join(", ")}. Use "step" for an action in a process, "decision" for a choice, "actor" for a person or role, "store" for something kept, "note" for an aside.
- A label is what a reader sees in a box: at most ${MAX_PLAN_LABEL_LENGTH} characters, in the words they would use themselves. Plain language beats jargon.
- Label an edge when a reader would otherwise have to ask what it carries.
- Regions must be independent. Never draw an edge from one region into another.
- Never give positions, sizes, colours, coordinates or counts. Geometry is computed from what you say.

This is used for any kind of request: a software architecture, a study plan, an essay outline, a project timeline, a decision the person is weighing up, a recipe. Read the request and choose the shape that fits it. Do not assume it is about software.

If the request is vague, choose a sensible, conventional structure and name it. Do not ask questions.`;

function repairPrompt(error: string): string {
  return `That could not be drawn: ${error}. Return the whole partition again, corrected. Keep every part that was already valid.`;
}

/**
 * The wire shape, written as JSON Schema so a provider can constrain decoding.
 *
 * `strict` is left off by the caller and `edges[].label` is not required: strict
 * mode insists every property be required, and an edge without a label is a
 * legitimate answer. Providers that reject the looser shape are handled by the
 * fallback ladder in the transport, not by weakening the schema here.
 */
export const PARTITION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["regions"],
  properties: {
    regions: {
      type: "array",
      minItems: 1,
      maxItems: MAX_PARTITION_REGIONS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["role", "plan"],
        properties: {
          role: { type: "string", maxLength: 32 },
          plan: {
            type: "object",
            additionalProperties: false,
            required: ["title", "nodes"],
            properties: {
              title: { type: "string", maxLength: MAX_PLAN_TITLE_LENGTH },
              nodes: {
                type: "array",
                minItems: 1,
                maxItems: MAX_PLAN_NODES,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["id", "label", "kind"],
                  properties: {
                    id: { type: "string", maxLength: MAX_PLAN_LABEL_LENGTH },
                    label: { type: "string", maxLength: MAX_PLAN_LABEL_LENGTH },
                    kind: { type: "string", enum: [...PLAN_NODE_KINDS] },
                  },
                },
              },
              edges: {
                type: "array",
                maxItems: MAX_PLAN_EDGES,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["from", "to"],
                  properties: {
                    from: { type: "string", maxLength: MAX_PLAN_LABEL_LENGTH },
                    to: { type: "string", maxLength: MAX_PLAN_LABEL_LENGTH },
                    label: { type: "string", maxLength: MAX_PLAN_LABEL_LENGTH },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
} as const;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

class ChatError extends Error {
  readonly status: number;
  readonly body: string;

  constructor(status: number, body: string, message?: string) {
    super(message ?? `The model returned ${status}: ${body.slice(0, 300)}`);
    this.name = "ChatError";
    this.status = status;
    this.body = body;
  }
}

/**
 * Whether a failure is the provider refusing this *shape* of request rather than
 * the request being wrong.
 *
 * Only these are worth retrying with a plainer request: a 500 or a timeout says
 * nothing about `response_format`, and retrying those just spends money.
 */
function rejectedFormat(error: unknown): boolean {
  if (error instanceof ChatError) {
    if (error.status !== 400 && error.status !== 404 && error.status !== 422) {
      return false;
    }
    return /response_format|json_schema|json_object|schema/i.test(error.body);
  }
  if (error instanceof SyntaxError) return true;
  return false;
}

/**
 * Formats in the order they are tried.
 *
 * Not every "OpenAI-compatible" server accepts `json_schema`, and the ones that
 * do not usually accept `json_object`; a few accept neither. Rather than making
 * the operator discover this, the transport walks down the ladder and remembers
 * the rung that worked, so a turn pays for a downgrade once per process.
 */
const FORMATS = ["schema", "object", "none"] as const;
type Format = (typeof FORMATS)[number];

export function fetchChatTransport(options: {
  baseUrl: string;
  apiKey: string;
  fetch?: FetchLike;
}): ChatTransport {
  const doFetch = options.fetch ?? fetch;
  let accepted: Format = "schema";

  async function once(
    format: Format,
    request: ChatRequest,
  ): Promise<string> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeout])
      : timeout;

    const response = await doFetch(`${options.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: request.model,
        messages: request.messages,
        // Zero: the same request should give the same split, so a rebuild is a
        // no-op and a bad answer is reproducible.
        temperature: 0,
        stream: false,
        ...(format === "none"
          ? {}
          : {
              response_format:
                format === "schema"
                  ? {
                      type: "json_schema",
                      json_schema: {
                        name: "partition",
                        strict: false,
                        schema: PARTITION_SCHEMA,
                      },
                    }
                  : { type: "json_object" },
            }),
      }),
      signal,
    });

    const body = await response.text();
    if (!response.ok) throw new ChatError(response.status, body);

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new ChatError(response.status, body, "The model returned no JSON.");
    }

    const content = (
      parsed as { choices?: { message?: { content?: unknown } }[] }
    ).choices?.[0]?.message?.content;

    if (typeof content !== "string" || content.trim().length === 0) {
      throw new ChatError(response.status, body, "The model answered with nothing.");
    }

    return content;
  }

  return {
    async complete(request) {
      let index = FORMATS.indexOf(accepted);
      let lastError: unknown;

      for (; index < FORMATS.length; index++) {
        const format = FORMATS[index]!;
        try {
          const text = await once(format, request);
          accepted = format;
          return text;
        } catch (error) {
          lastError = error;
          if (!rejectedFormat(error)) throw error;
        }
      }

      throw lastError instanceof Error
        ? lastError
        : new Error("The model did not answer.");
    },
  };
}

/**
 * Pulls a JSON value out of whatever the model returned.
 *
 * The last rung of the ladder is plain text, where a model is free to wrap its
 * answer in prose or a fenced block. Scanning for the first balanced object
 * handles that without a regex that guesses where the answer ends.
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();

  try {
    return JSON.parse(trimmed);
  } catch {
    // Not bare JSON; look for an object inside it.
  }

  const start = trimmed.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < trimmed.length; index++) {
    const char = trimmed[index];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === "{") depth++;
    else if (char === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(trimmed.slice(start, index + 1));
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

/**
 * Asks, checks, and repairs once.
 *
 * The repair carries the exact failing path, which is the whole reason the plan
 * parser names paths: "nodes[3].label is empty" is fixable by a model, "invalid
 * plan" is not.
 */
export function createLlmPlanner(options: {
  model: string;
  transport: ChatTransport;
}): Planner {
  return {
    async partition({ prompt, signal }) {
      const messages: ChatMessage[] = [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ];

      let lastError = "the answer was not JSON";

      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const text = await options.transport.complete({
          model: options.model,
          messages,
          signal,
        });

        if (signal.aborted) throw new Error("The request was cancelled.");

        const value = extractJson(text);
        if (value !== null) {
          const parsed = parsePartition(value);
          if (parsed.ok) return parsed.partition;
          lastError = parsed.error;
        }

        messages.push({ role: "assistant", content: text });
        messages.push({ role: "user", content: repairPrompt(lastError) });
      }

      throw new Error(`The model could not produce a drawable plan: ${lastError}`);
    },
  };
}

export type PlannerSettings = {
  kind: "stub" | "llm";
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Injected by a test; the default reaches the network. */
  transport?: ChatTransport;
};

/** The one place that decides which planner a turn gets. */
export function createPlanner(settings: PlannerSettings): Planner {
  if (settings.kind === "stub") {
    return {
      // A stub that guessed would make a broken planner look like a working one.
      partition: async ({ prompt }) => stubPartition(prompt),
    };
  }

  const transport =
    settings.transport ??
    fetchChatTransport({
      baseUrl: settings.baseUrl,
      apiKey: settings.apiKey,
    });

  return createLlmPlanner({ model: settings.model, transport });
}

export function plannerFromEnv(deps: { transport?: ChatTransport } = {}): Planner {
  return createPlanner({
    kind: env.agentPlanner,
    baseUrl: env.agentLlmBaseUrl,
    apiKey: env.agentLlmApiKey,
    model: env.agentLlmModel,
    transport: deps.transport,
  });
}

/** Exported so a caller can log what a turn actually asked, without the key. */
export function describePlanner(): string {
  return env.agentPlanner === "stub"
    ? "stub (fixed diagram, no model)"
    : `${env.agentLlmModel} at ${env.agentLlmBaseUrl}`;
}
