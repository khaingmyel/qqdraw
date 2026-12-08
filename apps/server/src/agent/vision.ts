import { env } from "../env.ts";
import { dataUrlByteLength } from "../files/data-url.ts";
import {
  extractJson,
  fetchChatTransport,
  type ChatMessage,
  type ChatTransport,
  type FetchLike,
} from "./planner.ts";

/**
 * Reading a crop, kept apart from deciding what to draw.
 *
 * Recognition is one stateless question about one image: is this a shape, an
 * equation, or neither? Everything else — the geometry, the TeX, the elements —
 * is the answer's problem. That is why this file only knows how to send an image
 * and get text back, and why it never touches a board.
 */

/**
 * The largest crop, measured as decoded image bytes.
 *
 * The recognition route's JSON body is planned with a 6 MB cap, because base64
 * grows a payload by a third: a 4 MB crop is the largest thing that still fits.
 * Checked here too because a direct caller (the probe script) has no route to do
 * it, and a crop should cost a parse rather than a model call.
 */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** A crop is a two-second question; it must not hold a board for a minute. */
const VISION_TIMEOUT_MS = 15_000;

const IMAGE_PATTERN = /^data:image\/(png|jpeg|webp);base64,/i;

export type VisionErrorCode = "bad-image" | "unavailable" | "unreadable";

/**
 * A recognition failure with a name the caller can act on.
 *
 * The code names which part failed, so the route in Phase 2 can report it
 * without reading a string — and so a test can tell a refused crop from a
 * model that never answered.
 */
export class VisionError extends Error {
  readonly code: VisionErrorCode;

  constructor(
    code: VisionErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "VisionError";
    this.code = code;
  }
}

export type CropKind = "geometry" | "equation" | "none";

export type CropReading = { kind: CropKind; confidence: number };

export type CropResult = {
  reading: CropReading;
  text: string;
  model: string;
};

export type VisionRequest = {
  /** A base64 `data:` URL: the crop, exactly as the browser exported it. */
  image: string;
  prompt: string;
  system?: string;
  schema: { name: string; schema: unknown };
  signal?: AbortSignal;
};

export type Vision = {
  complete(request: VisionRequest): Promise<string>;
  classify(image: string, signal?: AbortSignal): Promise<CropResult>;
};

/**
 * Asks for a classification, and for nothing else.
 *
 * A model given room will describe the sketch instead of naming it. The
 * instruction is firm and the schema is narrow for the same reason: one word
 * and a number are easier to trust than prose that has to be read again.
 */
export const CLASSIFY_PROMPT = `Decide what this crop is. Answer "geometry" when it is a recognisable geometric sketch: a drawn triangle, circle, rectangle, or a simple solid. Answer "equation" when it is handwritten maths: an equation, expression, or function. Answer "none" for anything else, including notes, stray marks, and sketches too rough to name. Answer only with the JSON object. Do not guess when it is not clear.`;

export const CLASSIFY_SCHEMA = {
  name: "crop_kind",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["kind", "confidence"],
    properties: {
      kind: {
        type: "string",
        enum: ["geometry", "equation", "none"],
      },
      confidence: {
        type: "number",
        minimum: 0,
        maximum: 1,
      },
    },
  },
} as const;

/**
 * Reads a classification out of whatever the model returned.
 *
 * The last rung of the transport ladder is plain text, so the answer may arrive
 * wrapped in prose; `extractJson` already handles that. What remains is to
 * refuse anything that is not one of the three kinds, because a typo in a kind
 * is the difference between drawing a shape and drawing nothing.
 */
export function parseCropReading(text: string): CropReading {
  const value = extractJson(text);

  if (typeof value !== "object" || value === null) {
    throw new VisionError(
      "unreadable",
      "The crop answer was not a JSON object.",
    );
  }

  const { kind, confidence } = value as {
    kind?: unknown;
    confidence?: unknown;
  };

  if (kind !== "geometry" && kind !== "equation" && kind !== "none") {
    throw new VisionError(
      "unreadable",
      `The crop answer named no kind: ${JSON.stringify(kind) ?? "nothing"}.`,
    );
  }

  // A missing or impossible confidence is not a reason to decline: the kind is
  // what the caller acts on, and an unset score reads as "no opinion".
  const clamped =
    typeof confidence === "number" && Number.isFinite(confidence)
      ? Math.min(1, Math.max(0, confidence))
      : 0;

  return { kind, confidence: clamped };
}

/**
 * The vision client, or nothing when it is switched off.
 *
 * Returning null rather than throwing keeps the switch honest: a deployment
 * without a key has no vision, and the caller decides what to tell the person
 * instead of catching a constructor.
 */
export function visionFromEnv(
  deps: {
    transport?: ChatTransport;
    fetch?: FetchLike;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    enabled?: boolean;
  } = {},
): Vision | null {
  const enabled = deps.enabled ?? env.agentVisionEnabled;
  const apiKey = deps.apiKey ?? env.agentLlmApiKey;
  if (!enabled || apiKey === "") return null;

  const model = deps.model ?? env.agentVisionModel;
  const transport =
    deps.transport ??
    fetchChatTransport({
      baseUrl: deps.baseUrl ?? env.agentLlmBaseUrl,
      apiKey,
      fetch: deps.fetch,
    });

  async function complete(request: VisionRequest): Promise<string> {
    // Checked before the request: a bad crop should cost a parse, not a model
    // call, and the message can then say what was wrong with the image itself.
    if (!IMAGE_PATTERN.test(request.image)) {
      throw new VisionError(
        "bad-image",
        "The crop must be a base64 data URL (png, jpeg or webp).",
      );
    }

    // Decoded bytes, not the base64 string: the cap is about how large the
    // picture actually is, and the wire is a third larger than that by design.
    const bytes = dataUrlByteLength(request.image);
    if (bytes === 0) {
      throw new VisionError("bad-image", "The crop is empty.");
    }
    if (bytes > MAX_IMAGE_BYTES) {
      throw new VisionError(
        "bad-image",
        `The crop is ${bytes} bytes; the limit is ${MAX_IMAGE_BYTES}.`,
      );
    }

    const messages: ChatMessage[] = [];
    if (request.system !== undefined) {
      messages.push({ role: "system", content: request.system });
    }
    messages.push({
      role: "user",
      content: [
        { type: "text", text: request.prompt },
        { type: "image_url", image_url: { url: request.image, detail: "high" } },
      ],
    });

    const timeout = AbortSignal.timeout(VISION_TIMEOUT_MS);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeout])
      : timeout;

    try {
      return await transport.complete({
        model,
        messages,
        signal,
        responseSchema: request.schema,
      });
    } catch (error) {
      // The reason is carried through: "unavailable" is what the route reports,
      // but an operator reading the log needs to know whether it timed out or
      // was refused.
      const detail = error instanceof Error ? error.message : String(error);
      throw new VisionError(
        "unavailable",
        `The vision model did not answer: ${detail}`,
        { cause: error },
      );
    }
  }

  return {
    complete,

    async classify(image, signal) {
      const text = await complete({
        image,
        prompt: CLASSIFY_PROMPT,
        schema: CLASSIFY_SCHEMA,
        signal,
      });

      return { reading: parseCropReading(text), text, model };
    },
  };
}
