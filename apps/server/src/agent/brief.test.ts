import { describe, expect, test } from "bun:test";
import { env } from "../env.ts";
import {
  DIALECT_PROBABILITY,
  DIALECTS,
  dialectHintText,
} from "./dialect.ts";
import { CLOUD_PROBABILITY, domainGuidance } from "./domain.ts";
import {
  STRATEGY_PROBABILITY,
  TOOL_PROBABILITY,
  briefGuidance,
  briefHintText,
  decideBrief,
  namedScaffold,
} from "./brief.ts";
import { SCAFFOLDS } from "./scaffold.ts";
import { STRATEGIES, strategyGuidance } from "./strategy.ts";
import type { SystemOneTransport, WireResult } from "./system-one.ts";
import { TOOLS } from "./tools.ts";

/** What a reply carries, with every answer this module reads. */
type Answers = {
  tool?: string;
  toolProbability?: number;
  strategy?: string;
  strategyProbability?: number;
  template?: string;
  templateProbability?: number;
  dialect?: string;
  dialectProbability?: number;
  cloud?: number;
};

function choiceAnswer(id: string, probability: number) {
  return { type: "choice", choice: id, confidence: 0.9, probabilities: { [id]: probability } };
}

/** A transport that answers from a table and keeps what it was asked. */
function answering(answers: Answers = {}) {
  const calls: Parameters<SystemOneTransport["systemOne"]>[0][] = [];

  const transport: SystemOneTransport = {
    async systemOne(request) {
      calls.push(request);

      return {
        model: "jev-test",
        answers: {
          tool: choiceAnswer(answers.tool ?? "diagram", answers.toolProbability ?? 0.9),
          strategy: choiceAnswer(
            answers.strategy ?? "explain",
            answers.strategyProbability ?? 0.9,
          ),
          template: choiceAnswer(
            answers.template ?? "retro",
            answers.templateProbability ?? 0.9,
          ),
          dialect: choiceAnswer(
            answers.dialect ?? "flowchart",
            answers.dialectProbability ?? 0.9,
          ),
          cloud: { type: "noul", noul: answers.cloud ?? 0.1 },
        },
        usage: { input_tokens: 40, output_tokens: 0 },
      } as WireResult;
    },
  };

  return { transport, calls };
}

/** A transport that answers with nothing at all. */
const silent: SystemOneTransport = {
  async systemOne() {
    return { model: "jev-test", answers: {}, usage: null } as WireResult;
  },
};

const SIGNAL = new AbortController().signal;

describe("decideBrief", () => {
  test("asks one question set, naming the request and every vocabulary", async () => {
    const { transport, calls } = answering();

    await decideBrief("how a bill becomes law", SIGNAL, { transport });

    expect(calls).toHaveLength(1);
    const request = calls[0]!;
    // The pinned model, so a change in judgement can be traced to a version.
    expect(request.model).toBe(env.typesafeModel);

    const state = request.state as {
      request: string;
      tools: { id: string }[];
      strategies: { id: string }[];
      templates: { id: string }[];
      dialects: { id: string }[];
    };
    expect(state.request).toBe("how a bill becomes law");
    expect(state.tools.map((entry) => entry.id)).toEqual(TOOLS.map((e) => e.id));
    expect(state.strategies.map((entry) => entry.id)).toEqual(
      STRATEGIES.map((e) => e.id),
    );
    expect(state.templates.map((entry) => entry.id)).toEqual(
      SCAFFOLDS.map((e) => e.id),
    );
    expect(state.dialects.map((entry) => entry.id)).toEqual(
      DIALECTS.map((e) => e.id),
    );

    // Every question is one a person could answer by reading the sentence.
    expect(Object.keys(request.questions).sort()).toEqual([
      "cloud",
      "dialect",
      "strategy",
      "template",
      "tool",
    ]);
  });

  test("takes a settled answer for every field", async () => {
    const { transport } = answering({ tool: "scaffold", template: "retro" });

    const brief = await decideBrief("a retro for sprint 12", SIGNAL, { transport });

    expect(brief).toEqual({
      tool: "scaffold",
      strategy: "explain",
      template: "retro",
      // A dialect is meaningless for a scaffold, so it is not carried even though
      // the Choice answered one.
      dialect: null,
      domain: null,
    });
  });

  test("carries a dialect only for a diagram", async () => {
    const { transport } = answering({ tool: "diagram", dialect: "sequence" });

    const brief = await decideBrief("what happens when a user signs in", SIGNAL, {
      transport,
    });

    expect(brief?.dialect).toBe("sequence");
    // A template is meaningless for a diagram, for the same reason.
    expect(brief?.template).toBeNull();
  });

  test("carries no dialect when the request is a sketch", async () => {
    const { transport } = answering({ tool: "sketch", dialect: "flowchart" });

    const brief = await decideBrief("draw a cat", SIGNAL, { transport });

    expect(brief?.tool).toBe("sketch");
    expect(brief?.dialect).toBeNull();
  });

  test("carries no dialect for a calculation, which is TeX and not Mermaid", async () => {
    const { transport } = answering({ tool: "math", dialect: "flowchart" });

    const brief = await decideBrief("solve 2x + 3 = 11", SIGNAL, { transport });

    expect(brief?.tool).toBe("math");
    expect(brief?.dialect).toBeNull();
  });

  test("says nothing at all when the tool is not settled", async () => {
    // Silence is the better mistake: a wrong tool bends the entire answer.
    const { transport } = answering({ toolProbability: TOOL_PROBABILITY - 0.01 });

    expect(await decideBrief("something or other", SIGNAL, { transport })).toBeNull();
  });

  test("takes the tool threshold as inclusive", async () => {
    const { transport } = answering({ tool: "diagram", toolProbability: TOOL_PROBABILITY });

    expect(await decideBrief("how a bill becomes law", SIGNAL, { transport })).not.toBeNull();
  });

  test("drops a strategy, a template or a dialect that is not settled", async () => {
    const { transport } = answering({
      tool: "scaffold",
      strategyProbability: STRATEGY_PROBABILITY - 0.01,
      templateProbability: 0.1,
    });

    // A prompt that names no template of its own, so the judged template is the
    // only thing that could settle it.
    const brief = await decideBrief("a board to think about the launch", SIGNAL, {
      transport,
    });

    expect(brief?.tool).toBe("scaffold");
    expect(brief?.strategy).toBeNull();
    expect(brief?.template).toBeNull();

    const diagram = answering({
      tool: "diagram",
      dialectProbability: DIALECT_PROBABILITY - 0.01,
    });
    expect(
      (await decideBrief("something", SIGNAL, { transport: diagram.transport }))?.dialect,
    ).toBeNull();
  });

  test("reads the cloud domain at its threshold", async () => {
    const sure = answering({ cloud: 0.93 });
    expect(
      (await decideBrief("where does the order service run", SIGNAL, {
        transport: sure.transport,
      }))?.domain,
    ).toBe("cloud");

    const unsure = answering({ cloud: CLOUD_PROBABILITY - 0.01 });
    expect(
      (await decideBrief("where does the order service run", SIGNAL, {
        transport: unsure.transport,
      }))?.domain,
    ).toBeNull();

    const exactly = answering({ cloud: CLOUD_PROBABILITY });
    expect(
      (await decideBrief("where does the order service run", SIGNAL, {
        transport: exactly.transport,
      }))?.domain,
    ).toBe("cloud");
  });

  test("settles the tool in code when the request names its own template", async () => {
    // The Choice is asked, and answered "diagram" — and the request still wins,
    // because "an ERD" and "a retro" cannot be anything else.
    const { transport } = answering({ tool: "sketch", template: "brainstorm" });

    const brief = await decideBrief("a retro for the payments team", SIGNAL, {
      transport,
    });

    expect(brief?.tool).toBe("scaffold");
    expect(brief?.template).toBe("retro");
  });

  test("settles the tool and the dialect when the request names a diagram", async () => {
    const { transport } = answering({ tool: "sketch", dialect: "flowchart" });

    const brief = await decideBrief("an ERD for the shop", SIGNAL, { transport });

    expect(brief?.tool).toBe("diagram");
    expect(brief?.dialect).toBe("entity_relationship");
  });

  test("leaves a request that names both to the judge", async () => {
    // "a flowchart for the retro" is a real sentence; guessing which noun was
    // meant would draw half of it.
    const { transport } = answering({ tool: "diagram" });

    const brief = await decideBrief("a flowchart for the retro", SIGNAL, { transport });

    expect(brief?.tool).toBe("diagram");
  });

  test("raises when the reply has no answer of the required kind", async () => {
    // "could not ask" and "not a diagram" must not look the same to the caller.
    await expect(decideBrief("where do the orders run", SIGNAL, { transport: silent }))
      .rejects.toThrow();
  });

  test("raises when the model answers a tool nobody offered", async () => {
    const { transport } = answering({ tool: "gantt" });

    await expect(decideBrief("a plan", SIGNAL, { transport })).rejects.toThrow(
      "nobody offered",
    );
  });

  test("asks nothing once the turn has been cancelled", async () => {
    const { transport, calls } = answering();
    const controller = new AbortController();
    controller.abort();

    expect(
      await decideBrief("where do the orders run", controller.signal, { transport }),
    ).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("namedScaffold", () => {
  test("reads a template the request names outright", () => {
    expect(namedScaffold("a retro for sprint 12")).toBe("retro");
    expect(namedScaffold("our retrospective")).toBe("retro");
    expect(namedScaffold("a kanban board")).toBe("kanban");
    expect(namedScaffold("a roadmap for the quarter")).toBe("roadmap");
    expect(namedScaffold("mind map for the launch")).toBe("mindmap");
    expect(namedScaffold("a fishbone of the outage")).toBe("fishbone");
    expect(namedScaffold("five whys on the deployment")).toBe("why");
    expect(namedScaffold("a 2x2 of the backlog")).toBe("matrix");
    expect(namedScaffold("a journey map for onboarding")).toBe("journey");
    expect(namedScaffold("a SWOT for the new market")).toBe("swot");
    expect(namedScaffold("an eisenhower matrix of my week")).toBe("priorities");
    expect(namedScaffold("sort these by urgent vs important")).toBe("priorities");
    expect(namedScaffold("impact/effort for the backlog")).toBe("matrix");
    expect(namedScaffold("start, stop, continue for the team")).toBe("startstop");
    expect(namedScaffold("a pre-mortem of the launch")).toBe("premortem");
  });

  test("gives a 2×2 with corners of its own to that template, not the generic one", () => {
    // Before SWOT had a template the matrix pattern claimed it, and a SWOT came
    // out as an unnamed impact/effort plot.
    expect(namedScaffold("swot analysis")).toBe("swot");
    expect(namedScaffold("eisenhower")).toBe("priorities");
  });

  test("leaves an ordinary request alone", () => {
    expect(namedScaffold("the architecture of Shopify")).toBeNull();
    expect(namedScaffold("how a bill becomes law")).toBeNull();
  });

  test("refuses to choose when the request names two", () => {
    expect(namedScaffold("a retro using a mind map")).toBeNull();
  });
});

describe("what the brief tells the planner", () => {
  test("puts the domain and the strategy in the system prompt", () => {
    const text = briefGuidance({
      tool: "diagram",
      strategy: "critique",
      template: null,
      dialect: null,
      domain: "cloud",
    });

    expect(text).toContain(domainGuidance("cloud"));
    expect(text).toContain(strategyGuidance("critique"));
  });

  test("adds nothing to the system prompt when nothing was judged", () => {
    expect(
      briefGuidance({
        tool: "sketch",
        strategy: null,
        template: null,
        dialect: null,
        domain: null,
      }),
    ).toBe("");
  });

  test("names the mode, the template and the dialect beside the request", () => {
    const scaffold = briefHintText({
      tool: "scaffold",
      strategy: null,
      template: "retro",
      dialect: null,
      domain: null,
    });

    expect(scaffold).toContain('mode "scaffold"');
    expect(scaffold).toContain('"template": "retro"');
    expect(scaffold).toContain("unless the request plainly says otherwise");

    const diagram = briefHintText({
      tool: "diagram",
      strategy: null,
      template: null,
      dialect: "sequence",
      domain: null,
    });

    expect(diagram).toContain(dialectHintText("sequence"));
    // A scaffold hint on a diagram would be noise, and the other way round.
    expect(diagram).not.toContain("template");
  });

  test("names the math mode as a diagram holding a calculation", () => {
    const text = briefHintText({
      tool: "math",
      strategy: null,
      template: null,
      dialect: null,
      domain: null,
    });

    expect(text).toContain('mode "diagram"');
    expect(text).toContain('"math"');
  });
});
