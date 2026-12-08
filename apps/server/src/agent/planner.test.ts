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
import { parseAgentPlan, parsePartition, type Partition } from "./partition";
import type { Brief } from "./brief";

function asPartition(value: unknown): Partition {
  const parsed = parsePartition(value);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.partition;
}

/**
 * A brief with only the fields a test cares about set.
 *
 * The whole point of the brief is that every field but the tool is optional, so
 * a helper that defaults them to `null` keeps each test reading as the one
 * judgement it is about.
 */
function BRIEF(overrides: Partial<Brief> = {}): Brief {
  return {
    tool: "diagram",
    strategy: null,
    template: null,
    dialect: null,
    domain: null,
    ...overrides,
  };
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
    // The diagram answer is Mermaid: that is the diagram language a model is
    // fluent in, and the prompt has to ask for it or the answer comes back as
    // the node/edge JSON nobody writes from memory.
    expect(requests[0]!.messages[0]!.content).toContain("flowchart TD");
    expect(requests[0]!.messages[0]!.content).toContain("A -->|carries| B");

    expect(requests[0]!.messages[1]).toEqual({
      role: "user",
      content: "the architecture of Shopify",
    });

    expect(result.regions[0]!.role).toBe("checkout");
  });

  /**
   * The worked example in the prompt is a promise: it shows the exact shape the
   * parser wants. A model copies the format it is shown, so an example that
   * cannot be drawn is worse than no example at all.
   */
  test("shows a worked example that the parser accepts", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    await planner.partition({
      prompt: "how a bill becomes law",
      signal: new AbortController().signal,
    });

    const example = (requests[0]!.messages[0]!.content as string)
      .split("\n")
      .find((line) => line.startsWith('{"mode":"diagram"'));
    expect(example).toBeDefined();

    const parsed = parseAgentPlan(JSON.parse(example!));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.plan.kind).toBe("diagram");
  });

  /**
   * The sequence example is the second promise, and the one a model is most
   * likely to copy verbatim: `+`/`-`, `alt`/`else` and a nested close are all
   * easy to get subtly wrong in a way only the reader would notice.
   */
  test("shows a sequence example that the reader accepts", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    await planner.partition({
      prompt: "what happens when a user signs in",
      signal: new AbortController().signal,
    });

    const examples = (requests[0]!.messages[0]!.content as string)
      .split("\n")
      .filter((line) => line.startsWith('{"mode":"diagram"'));
    expect(examples).toHaveLength(5);

    const parsed = parseAgentPlan(JSON.parse(examples[1]!));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.plan.kind !== "diagram") return;

    const region = parsed.plan.regions[0]!;
    expect(region.kind).toBe("sequence");
    if (region.kind === "sequence") {
      expect(region.plan.autonumber).toBe(true);
    }
  });

  /**
   * The ER example is the third promise. It is checked separately because its
   * failure mode is quiet: entity blocks that parse as entities, so the answer
   * looks drawn while the attributes have gone missing.
   */
  test("shows an entity-relationship example that the reader accepts", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    await planner.partition({
      prompt: "the data model behind a shop",
      signal: new AbortController().signal,
    });

    const examples = (requests[0]!.messages[0]!.content as string)
      .split("\n")
      .filter((line) => line.startsWith('{"mode":"diagram"'));

    const parsed = parseAgentPlan(JSON.parse(examples[2]!));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.plan.kind !== "diagram") return;

    const region = parsed.plan.regions[0]!;
    if (region.kind !== "diagram") return;

    const entities = region.plan.nodes;
    expect(entities.map((node) => node.kind)).toEqual([
      "entity",
      "entity",
      "entity",
    ]);
    expect(entities[0]!.label).toContain("string id PK");
    expect(region.plan.edges[0]).toMatchObject({
      label: "places",
      fromCardinality: "1",
      toCardinality: "0..*",
    });
  });

  /**
   * The state example is the fourth promise. Its quiet failure is worst of all:
   * a `[*]` read as a state name would draw a box called "[*]" where a dot was
   * meant, and only the reader would notice.
   */
  test("shows a state example that the reader accepts", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    await planner.partition({
      prompt: "how an order moves through checkout",
      signal: new AbortController().signal,
    });

    const examples = (requests[0]!.messages[0]!.content as string)
      .split("\n")
      .filter((line) => line.startsWith('{"mode":"diagram"'));

    const parsed = parseAgentPlan(JSON.parse(examples[3]!));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.plan.kind !== "diagram") return;

    const region = parsed.plan.regions[0]!;
    if (region.kind !== "diagram") return;

    const kinds = region.plan.nodes.map((node) => node.kind);
    expect(kinds).toContain("start");
    expect(kinds).toContain("end");
    expect(kinds).toContain("state");
    expect(region.plan.nodes.filter((node) => node.kind === "end")).toHaveLength(
      2,
    );
  });

  /**
   * The calculation example is the fifth promise, and the newest way to be wrong:
   * a model that copies Mermaid habits into `math` sends prose where TeX belongs,
   * and only the typesetter would notice.
   */
  test("shows a calculation example that the reader accepts", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    await planner.partition({
      prompt: "solve 2x + 3 = 11",
      signal: new AbortController().signal,
    });

    const examples = (requests[0]!.messages[0]!.content as string)
      .split("\n")
      .filter((line) => line.startsWith('{"mode":"diagram"'));

    const parsed = parseAgentPlan(JSON.parse(examples[4]!));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.plan.kind !== "diagram") return;

    const region = parsed.plan.regions[0]!;
    expect(region.kind).toBe("math");
    if (region.kind === "math") {
      expect(region.plan.steps).toHaveLength(3);
      expect(region.plan.steps[2]!.tex).toBe("x = 4");
    }
  });

  test("asks for a sequence diagram when the request is about order", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    await planner.partition({
      prompt: "what happens when a user signs in",
      signal: new AbortController().signal,
    });

    const system = requests[0]!.messages[0]!.content;
    expect(system).toContain("sequenceDiagram");
    expect(system).toContain("autonumber");
    expect(system).toContain("alt Token valid");
    // And still forbids what the builder cannot draw.
    expect(system).toContain("Never use \"par\"");
  });

  test("passes a dialect hint without replacing the request", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({
      model: "test-model",
      transport,
      brief: async () => BRIEF({ dialect: "sequence" }),
    });

    await planner.partition({
      prompt: "what happens when a user signs in",
      signal: new AbortController().signal,
    });

    const user = requests[0]!.messages[1]!;
    // The words the person wrote come first, exactly as written.
    expect((user.content as string).startsWith("what happens when a user signs in")).toBe(true);
    expect(user.content).toContain("Drawing hint: this reads as a sequence diagram");
  });

  test("leaves the request untouched when no judge is configured", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    await planner.partition({
      prompt: "checkout",
      signal: new AbortController().signal,
    });

    expect(requests[0]!.messages[1]!.content).toBe("checkout");
  });

  test("still draws when the judgement endpoint fails", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({
      model: "test-model",
      transport,
      brief: async () => {
        throw new Error("connection refused");
      },
    });

    const result = asPartition(
      await planner.partition({
        prompt: "checkout",
        signal: new AbortController().signal,
      }),
    );

    expect(result.regions[0]!.role).toBe("checkout");
    // No half-sentence of hint survives the failure.
    expect(requests[0]!.messages[1]!.content).toBe("checkout");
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

  /**
   * What the planner returns is the orchestrator's input, not a finished plan.
   *
   * Returning the compiled plan makes the orchestrator read it as wire JSON a
   * second time, and the wire parser caps a label at one line of 64 characters
   * and refuses an empty one. An entity's attribute list and a state diagram's
   * start mark are exactly what that rule would destroy, so the answer has to
   * come back as it arrived.
   */
  test("returns an ER answer the orchestrator can read without flattening it", async () => {
    const answer = {
      regions: [
        {
          role: "schema",
          title: "A hospital, in tables",
          mermaid:
            "erDiagram\n  HOSPITAL ||--o{ DEPARTMENT : has\n  HOSPITAL {\n    string id PK\n    string name\n  }",
        },
      ],
    };
    const { transport } = scripted([JSON.stringify(answer)]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    const returned = await planner.partition({
      prompt: "draw er diagram of a hospital",
      signal: new AbortController().signal,
    });

    const parsed = parseAgentPlan(returned);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.plan.kind !== "diagram") return;

    const region = parsed.plan.regions[0]!;
    if (region.kind !== "diagram") return;

    const hospital = region.plan.nodes.find((node) => node.id === "HOSPITAL")!;
    // The attribute rows are still rows, not one flattened line.
    expect(hospital.label).toContain("\nstring id PK");
  });

  test("returns a state answer whose marks have no label", async () => {
    const answer = {
      regions: [
        {
          role: "lifecycle",
          title: "An order",
          mermaid:
            "stateDiagram-v2\n  [*] --> Cart\n  Cart --> Paid: pays\n  Paid --> [*]",
        },
      ],
    };
    const { transport } = scripted([JSON.stringify(answer)]);
    const planner = createLlmPlanner({ model: "test-model", transport });

    const returned = await planner.partition({
      prompt: "how an order moves through checkout",
      signal: new AbortController().signal,
    });

    const parsed = parseAgentPlan(returned);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || parsed.plan.kind !== "diagram") return;

    const region = parsed.plan.regions[0]!;
    if (region.kind !== "diagram") return;

    expect(region.plan.nodes.some((node) => node.kind === "start")).toBe(true);
    expect(region.plan.nodes.some((node) => node.kind === "end")).toBe(true);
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

  test("keeps a text-only request and the partition schema as they were", async () => {
    const { calls, doFetch } = fakeFetch(() => answer(DRAWABLE));
    const transport = fetchChatTransport({
      baseUrl: "https://model.example/v1",
      apiKey: "secret",
      fetch: doFetch,
    });

    await transport.complete({
      model: "test-model",
      messages: [{ role: "user", content: "hi" }],
    });

    const body = calls[0]!.body;
    const messages = body.messages as { content: unknown }[];
    expect(messages[0]!.content).toBe("hi");

    const format = body.response_format as {
      json_schema: { name: string; strict: boolean; schema: { type?: string } };
    };
    expect(format.json_schema.name).toBe("partition");
    // The default is the partition contract, not an empty one: a request that
    // says nothing about structure must still ask for the schema the planner
    // has always asked for.
    expect(format.json_schema.strict).toBe(false);
    expect(format.json_schema.schema.type).toBe("object");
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

describe("the judged brief", () => {
  test("adds the cloud section to the system prompt, not to the request", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({
      model: "test-model",
      transport,
      brief: async () => BRIEF({ domain: "cloud" }),
    });

    await planner.partition({
      prompt: "where do the orders run",
      signal: new AbortController().signal,
    });

    const system = requests[0]!.messages[0]!.content;
    expect(system).toContain("deployed infrastructure");
    expect(system).toContain("subgraph");

    // The request is still the request: the section shapes the vocabulary, it
    // does not become part of what was asked. The tool hint rides beside it, and
    // the cloud section does not leak into the user's turn.
    const user = requests[0]!.messages[1]!.content as string;
    expect(user.startsWith("where do the orders run")).toBe(true);
    expect(user).not.toContain("deployed infrastructure");
    expect(user).not.toContain("subgraph");
  });

  test("adds the strategy section to the system prompt", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    await createLlmPlanner({
      model: "test-model",
      transport,
      brief: async () => BRIEF({ tool: "scaffold", strategy: "critique" }),
    }).partition({
      prompt: "a retro for sprint 12",
      signal: new AbortController().signal,
    });

    const system = requests[0]!.messages[0]!.content;
    expect(system).toContain("finding what is wrong");
    expect(system).toContain("Be specific enough to act on");
  });

  test("names a scaffold's template beside the request", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    await createLlmPlanner({
      model: "test-model",
      transport,
      brief: async () =>
        BRIEF({ tool: "scaffold", template: "retro", strategy: "critique" }),
    }).partition({
      prompt: "a retro for sprint 12",
      signal: new AbortController().signal,
    });

    const user = requests[0]!.messages[1]!.content;
    expect(user).toContain('Answer in mode "scaffold"');
    expect(user).toContain('"template": "retro"');
  });

  test("leaves the prompt byte-for-byte alone when nothing is judged", async () => {
    const plain = scripted([JSON.stringify(DRAWABLE)]);
    await createLlmPlanner({ model: "test-model", transport: plain.transport }).partition({
      prompt: "checkout",
      signal: new AbortController().signal,
    });

    const judged = scripted([JSON.stringify(DRAWABLE)]);
    await createLlmPlanner({
      model: "test-model",
      transport: judged.transport,
      brief: async () => null,
    }).partition({
      prompt: "checkout",
      signal: new AbortController().signal,
    });

    expect(judged.requests[0]!.messages).toEqual(plain.requests[0]!.messages);
  });

  test("still draws when the judge fails", async () => {
    const { requests, transport } = scripted([JSON.stringify(DRAWABLE)]);
    const planner = createLlmPlanner({
      model: "test-model",
      transport,
      brief: async () => {
        throw new Error("systemone is down");
      },
    });

    const result = asPartition(
      await planner.partition({
        prompt: "checkout",
        signal: new AbortController().signal,
      }),
    );

    expect(result.regions).toHaveLength(1);
    expect(requests[0]!.messages[0]!.content).not.toContain(
      "deployed infrastructure",
    );
  });

  test("is asked once, before the request goes out", async () => {
    const order: string[] = [];
    const { transport } = scripted([JSON.stringify(DRAWABLE)]);

    await createLlmPlanner({
      model: "test-model",
      transport: {
        async complete(request) {
          order.push("model");
          return transport.complete(request);
        },
      },
      brief: async () => {
        order.push("brief");
        return BRIEF({ domain: "cloud" });
      },
    }).partition({
      prompt: "where do the orders run",
      signal: new AbortController().signal,
    });

    // One judgement, one request, then the model: the brief is on the critical
    // path of a drawing that promises to land inside five seconds.
    expect(order).toEqual(["brief", "model"]);
  });
});
