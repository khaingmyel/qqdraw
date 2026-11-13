import { describe, expect, test } from "bun:test";
import {
  createLlmPlanner,
  createPlanner,
  extractJson,
  fetchChatTransport,
  type ChatRequest,
  type ChatTransport,
  type FetchLike,
} from "./planner";
import { parsePartition, type Partition } from "./partition";

function asPartition(value: unknown): Partition {
  const parsed = parsePartition(value);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.partition;
}

const DRAWABLE = {
  regions: [
    {
      role: "checkout",
      plan: {
        title: "Checkout",
        nodes: [{ id: "cart", label: "Cart", kind: "service" }],
        edges: [],
      },
    },
  ],
};

const UNDRAWABLE = {
  regions: [
    {
      role: "checkout",
      plan: {
        title: "Checkout",
        // No label: the one thing a model most often forgets.
        nodes: [{ id: "cart" }],
        edges: [],
      },
    },
  ],
};

function scripted(replies: string[]) {
  const requests: ChatRequest[] = [];
  const transport: ChatTransport = {
    async complete(request) {
      // Copied because the planner appends its repair to the same array.
      requests.push({
        ...request,
        messages: request.messages.map((message) => ({ ...message })),
      });
      const reply = replies.shift();
      if (reply === undefined) throw new Error("no more replies");
      return reply;
    },
  };

  return { requests, transport };
}

function fakeFetch(reply: (body: Record<string, unknown>) => Response) {
  const calls: {
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  }[] = [];

  const doFetch: FetchLike = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body,
    });
    return reply(body);
  };

  return { calls, doFetch };
}

function answer(value: unknown, status = 200): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }] }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

describe("createLlmPlanner", () => {
  test("asks with a system prompt and the request, then returns the partition", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    const result = asPartition(
      await planner.partition({
        prompt: "the architecture of Shopify",
        signal: new AbortController().signal,
      }),
    );

    expect(requests).toHaveLength(1);
    expect(requests[0]!.model).toBe("test-model");
    expect(requests[0]!.messages[0]!.role).toBe("system");
    expect(requests[0]!.messages[0]!.content).toContain("Never give positions");

    // The planner is not an architecture tool: the same prompt has to serve a
    // study plan and a recipe, and a prompt that assumes software quietly bends
    // every answer towards services and queues.
    expect(requests[0]!.messages[0]!.content).toContain(
      "Do not assume it is about software",
    );
    expect(requests[0]!.messages[0]!.content).toContain("step");
    expect(requests[0]!.messages[0]!.content).toContain("decision");

    expect(requests[0]!.messages[1]).toEqual({
      role: "user",
      content: "the architecture of Shopify",
    });

    expect(result.regions[0]!.role).toBe("checkout");
  });

  test("repairs once, telling the model exactly what was wrong", async () => {
    const { requests, transport } = scripted([
      JSON.stringify(UNDRAWABLE),
      JSON.stringify(DRAWABLE),
    ]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    const result = asPartition(
      await planner.partition({
        prompt: "checkout",
        signal: new AbortController().signal,
      }),
    );

    expect(result.regions[0]!.role).toBe("checkout");
    expect(requests).toHaveLength(2);

    // The failing path is the point: it is what a model can act on.
    const repair = requests[1]!.messages.at(-1)!;
    expect(repair.role).toBe("user");
    expect(repair.content).toContain("nodes[0].label");
    expect(requests[1]!.messages.at(-2)).toEqual({
      role: "assistant",
      content: JSON.stringify(UNDRAWABLE),
    });
  });

  test("gives up after one repair rather than paying for the same answer twice", async () => {
    const { requests, transport } = scripted([
      JSON.stringify(UNDRAWABLE),
      JSON.stringify(UNDRAWABLE),
    ]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    await expect(
      planner.partition({
        prompt: "checkout",
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/drawable plan: .*nodes\[0\]\.label/);

    expect(requests).toHaveLength(2);
  });

  test("reads an answer wrapped in prose, which the last format rung allows", async () => {
    const { transport } = scripted([
      `Here you go:\n\`\`\`json\n${JSON.stringify(DRAWABLE)}\n\`\`\`\nHope that helps.`,
    ]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    const result = asPartition(
      await planner.partition({
        prompt: "checkout",
        signal: new AbortController().signal,
      }),
    );

    expect(result.regions[0]!.plan.title).toBe("Checkout");
  });
});

describe("extractJson", () => {
  test("parses a bare object", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });

  test("finds an object inside surrounding text", () => {
    expect(extractJson('prefix {"a":1} suffix')).toEqual({ a: 1 });
  });

  test("is not fooled by braces inside a string", () => {
    expect(extractJson('{"a":"}{"}')).toEqual({ a: "}{" });
  });

  test("gives nothing back when there is no object", () => {
    expect(extractJson("no json here")).toBeNull();
  });

  test("gives nothing back when the object is truncated", () => {
    expect(extractJson('{"regions":[{"role":"x"')).toBeNull();
  });
});

describe("fetchChatTransport", () => {
  test("posts to /chat/completions with the model and the key", async () => {
    const { calls, doFetch } = fakeFetch(() => answer(DRAWABLE));
    const transport = fetchChatTransport({
      baseUrl: "https://model.example/v1",
      apiKey: "secret",
      fetch: doFetch,
    });

    const text = await transport.complete({
      model: "test-model",
      messages: [{ role: "user", content: "hi" }],
    });

    expect(JSON.parse(text)).toEqual(DRAWABLE);
    expect(calls[0]!.url).toBe("https://model.example/v1/chat/completions");
    expect(calls[0]!.headers.Authorization).toBe("Bearer secret");
    expect(calls[0]!.body.model).toBe("test-model");
    expect(calls[0]!.body.temperature).toBe(0);
    expect(calls[0]!.body.stream).toBe(false);
    expect((calls[0]!.body.response_format as { type: string }).type).toBe(
      "json_schema",
    );
  });

  test("downgrades a rejected schema to json_object, and remembers", async () => {
    const { calls, doFetch } = fakeFetch((body) =>
      (body.response_format as { type: string } | undefined)?.type === "json_schema"
        ? new Response(
            JSON.stringify({
              error: { message: "response_format json_schema is not supported" },
            }),
            { status: 400 },
          )
        : answer(DRAWABLE),
    );

    const transport = fetchChatTransport({
      baseUrl: "https://model.example/v1",
      apiKey: "secret",
      fetch: doFetch,
    });

    const request: ChatRequest = {
      model: "test-model",
      messages: [{ role: "user", content: "hi" }],
    };

    expect(JSON.parse(await transport.complete(request))).toEqual(DRAWABLE);
    expect(
      calls.map(
        (call) => (call.body.response_format as { type: string } | undefined)?.type,
      ),
    ).toEqual(["json_schema", "json_object"]);

    // Second turn starts where the first ended: a downgrade is paid for once.
    await transport.complete(request);
    expect(
      calls.map(
        (call) => (call.body.response_format as { type: string } | undefined)?.type,
      ),
    ).toEqual(["json_schema", "json_object", "json_object"]);
  });

  test("falls all the way back to no response_format when neither is accepted", async () => {
    const { calls, doFetch } = fakeFetch((body) =>
      "response_format" in body
        ? new Response(
            JSON.stringify({ error: { message: "unknown field response_format" } }),
            { status: 400 },
          )
        : answer(DRAWABLE),
    );

    const transport = fetchChatTransport({
      baseUrl: "https://model.example/v1",
      apiKey: "secret",
      fetch: doFetch,
    });

    await transport.complete({
      model: "test-model",
      messages: [{ role: "user", content: "hi" }],
    });

    expect(calls).toHaveLength(3);
    expect(calls[2]!.body.response_format).toBeUndefined();
  });

  test("does not retry a failure that says nothing about the format", async () => {
    const { calls, doFetch } = fakeFetch(
      () => new Response("upstream exploded", { status: 500 }),
    );

    const transport = fetchChatTransport({
      baseUrl: "https://model.example/v1",
      apiKey: "secret",
      fetch: doFetch,
    });

    await expect(
      transport.complete({
        model: "test-model",
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toThrow(/500/);

    expect(calls).toHaveLength(1);
  });

  test("treats an empty answer as a failure rather than an empty plan", async () => {
    const { doFetch } = fakeFetch(
      () => new Response(JSON.stringify({ choices: [{ message: {} }] })),
    );

    const transport = fetchChatTransport({
      baseUrl: "https://model.example/v1",
      apiKey: "secret",
      fetch: doFetch,
    });

    await expect(
      transport.complete({
        model: "test-model",
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toThrow(/nothing/);
  });
});

describe("createPlanner", () => {
  test("the stub never reaches for a model", async () => {
    let called = false;
    const transport: ChatTransport = {
      async complete() {
        called = true;
        return "{}";
      },
    };

    const planner = createPlanner({
      kind: "stub",
      baseUrl: "https://model.example/v1",
      apiKey: "secret",
      model: "test-model",
      transport,
    });

    const result = asPartition(
      await planner.partition({
        prompt: "Shopify",
        signal: new AbortController().signal,
      }),
    );

    expect(called).toBe(false);
    expect(result.regions.length).toBeGreaterThan(0);
  });
});
