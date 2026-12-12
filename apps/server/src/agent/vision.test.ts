import { describe, expect, test } from "bun:test";
import {
  CLASSIFY_SCHEMA,
  MAX_IMAGE_BYTES,
  VisionError,
  parseCropReading,
  visionFromEnv,
  type Vision,
} from "./vision";
import type { ChatRequest, ChatTransport, FetchLike } from "./planner";

/** A crop that passes the gate; the bytes are never decoded here. */
const IMAGE = "data:image/png;base64,iVBORw0KGgo=";

const SCHEMA = { name: "crop_kind", schema: { type: "object" } };

function scripted(replies: string[]) {
  const requests: ChatRequest[] = [];
  const transport: ChatTransport = {
    async complete(request) {
      requests.push(request);
      const reply = replies.shift();
      if (reply === undefined) throw new Error("no more replies");
      return reply;
    },
  };

  return { requests, transport };
}

function failing(message = "boom") {
  const transport: ChatTransport = {
    async complete() {
      throw new Error(message);
    },
  };

  return transport;
}

function fakeFetch(content: string) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];

  const doFetch: FetchLike = async (url, init) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(
      JSON.stringify({ choices: [{ message: { content } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  return { calls, doFetch };
}

/** The VisionError a call throws, so a test can read its `code`. */
async function failure(run: () => Promise<unknown>): Promise<VisionError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof VisionError) return error;
    throw error;
  }
  throw new Error("expected the call to fail");
}

function client(transport: ChatTransport, model = "vision-model"): Vision {
  return visionFromEnv({
    transport,
    model,
    enabled: true,
    apiKey: "secret",
  })!;
}

describe("the vision request", () => {
  test("sends the image beside the prompt, under the requested schema", async () => {
    const { calls, doFetch } = fakeFetch('{"kind":"geometry","confidence":0.9}');
    const vision = visionFromEnv({
      fetch: doFetch,
      baseUrl: "https://model.example/v1",
      apiKey: "secret",
      model: "vision-model",
      enabled: true,
    })!;

    await vision.complete({
      image: IMAGE,
      prompt: "What is this?",
      system: "You read crops.",
      schema: SCHEMA,
    });

    const body = calls[0]!.body;
    expect(body.model).toBe("vision-model");
    expect(body.temperature).toBe(0);

    const messages = body.messages as { role: string; content: unknown }[];
    expect(messages[0]).toEqual({ role: "system", content: "You read crops." });

    // The text comes first and the image second: a model reads the instruction
    // before it looks at the picture.
    expect(messages[1]!.role).toBe("user");
    expect(messages[1]!.content).toEqual([
      { type: "text", text: "What is this?" },
      { type: "image_url", image_url: { url: IMAGE, detail: "high" } },
    ]);

    const format = body.response_format as {
      type: string;
      json_schema: { name: string; schema: unknown };
    };
    expect(format.type).toBe("json_schema");
    expect(format.json_schema.name).toBe("crop_kind");
    expect(format.json_schema.schema).toEqual(SCHEMA.schema);
  });

  test("sends only the user message when there is no system prompt", async () => {
    const { requests, transport } = scripted(['{"kind":"none","confidence":0}']);
    const vision = client(transport);

    await vision.complete({ image: IMAGE, prompt: "What is this?", schema: SCHEMA });

    expect(requests[0]!.messages).toHaveLength(1);
    expect(requests[0]!.messages[0]!.role).toBe("user");
    expect(requests[0]!.responseSchema).toEqual(SCHEMA);
  });
});

describe("the image gate", () => {
  test("refuses a bad image before the transport is asked", async () => {
    const { requests, transport } = scripted([]);
    const vision = client(transport);

    const images = [
      "data:image/gif;base64,AAAA", // a kind the model does not accept
      "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", // a drawing, not a crop
      "https://example.com/crop.png", // not a data URL at all
      "data:image/png;base64,", // a header with no image behind it
      // Decoded size is what counts, so the payload has to carry a third more
      // characters than the cap to cross it.
      `data:image/png;base64,${"A".repeat(Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4)}`,
    ];

    for (const image of images) {
      const error = await failure(() =>
        vision.complete({ image, prompt: "?", schema: SCHEMA }),
      );
      expect(error.code).toBe("bad-image");
    }

    expect(requests).toHaveLength(0);
  });

  test("accepts an uppercase media type and a crop just under the cap", async () => {
    const { requests, transport } = scripted(['{"kind":"geometry"}']);
    const vision = client(transport);
    const under = "A".repeat(Math.floor((MAX_IMAGE_BYTES * 4) / 3) - 8);

    await vision.complete({
      image: `data:image/PNG;base64,${under}`,
      prompt: "?",
      schema: SCHEMA,
    });

    expect(requests).toHaveLength(1);
  });
});

describe("classify", () => {
  test("reads a kind and clamps its confidence", async () => {
    const { transport } = scripted([
      '{"kind":"geometry","confidence":0.9}',
      '{"kind":"equation","confidence":3}',
      '{"kind":"none","confidence":-2}',
    ]);
    const vision = client(transport);

    const first = await vision.classify(IMAGE);
    expect(first.reading).toEqual({ kind: "geometry", confidence: 0.9 });
    expect(first.model).toBe("vision-model");

    expect((await vision.classify(IMAGE)).reading).toEqual({
      kind: "equation",
      confidence: 1,
    });
    expect((await vision.classify(IMAGE)).reading).toEqual({
      kind: "none",
      confidence: 0,
    });
  });

  test("declines junk and an unknown kind as unreadable", async () => {
    const { transport } = scripted([
      "I am not sure, sorry.",
      '{"kind":"scribble","confidence":0.5}',
    ]);
    const vision = client(transport);

    expect((await failure(() => vision.classify(IMAGE))).code).toBe("unreadable");
    expect((await failure(() => vision.classify(IMAGE))).code).toBe("unreadable");
  });

  test("turns a transport failure into unavailable", async () => {
    const vision = client(failing("socket closed"));

    const error = await failure(() => vision.classify(IMAGE));
    expect(error.code).toBe("unavailable");
    expect(error.message).toContain("socket closed");
  });
});

describe("parseCropReading", () => {
  test("refuses anything that is not a reading", () => {
    for (const text of ["[]", "42", "null", "not json at all", '{"kind":1}']) {
      expect(() => parseCropReading(text)).toThrow(VisionError);
      try {
        parseCropReading(text);
      } catch (error) {
        expect((error as VisionError).code).toBe("unreadable");
      }
    }
  });

  test("treats a missing or unusable confidence as no opinion", () => {
    expect(parseCropReading('{"kind":"geometry"}')).toEqual({
      kind: "geometry",
      confidence: 0,
    });
    expect(
      parseCropReading('{"kind":"geometry","confidence":"0.9"}'),
    ).toEqual({ kind: "geometry", confidence: 0 });
    expect(
      parseCropReading('{"kind":"geometry","confidence":1e999}'),
    ).toEqual({ kind: "geometry", confidence: 0 });
  });
});

describe("visionFromEnv", () => {
  test("is nothing when switched off or keyless", () => {
    expect(visionFromEnv({ enabled: false, apiKey: "secret" })).toBeNull();
    expect(visionFromEnv({ enabled: true, apiKey: "" })).toBeNull();
  });

  test("is a working client with a transport", async () => {
    const { transport } = scripted(['{"kind":"geometry","confidence":0.9}']);
    const vision = visionFromEnv({
      transport,
      enabled: true,
      apiKey: "secret",
    });

    expect(vision).not.toBeNull();
    expect((await vision!.classify(IMAGE)).reading.kind).toBe("geometry");
  });
});

describe("CLASSIFY_SCHEMA", () => {
  test("names the three kinds and a bounded confidence", () => {
    expect(CLASSIFY_SCHEMA.name).toBe("crop_kind");
    expect(CLASSIFY_SCHEMA.schema.required).toEqual(["kind", "confidence"]);
    expect(CLASSIFY_SCHEMA.schema.additionalProperties).toBe(false);
    expect(CLASSIFY_SCHEMA.schema.properties.kind.enum).toEqual([
      "geometry",
      "equation",
      "none",
    ]);
  });
});
