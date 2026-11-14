import { choice, noul } from "@typesafe-ai/sdk";
import { env } from "../env.ts";
import {
  DIALECT_PROBABILITY,
  DIALECTS,
  dialectHintText,
  namedDialect,
  type Dialect,
} from "./dialect.ts";
import {
  CLOUD_PROBABILITY,
  domainGuidance,
  namedDomain,
  type DrawingDomain,
} from "./domain.ts";
import {
  SCAFFOLDS,
  isScaffoldTemplate,
  type ScaffoldTemplate,
} from "./scaffold.ts";
import { STRATEGIES, strategyGuidance, type StrategyId } from "./strategy.ts";
import { fetchSystemOne, type SystemOneTransport } from "./system-one.ts";
import { TOOLS, toolHintText, type ToolId } from "./tools.ts";

/**
 * One judgement, before the planner writes anything: what is being asked for,
 * what it is for, and what vocabulary it needs.
 *
 * These used to be separate calls — a dialect and a domain, asked together but
 * over two requests. They are one now for three reasons. The answer is a single
 * act of reading a sentence, and splitting it let a request be judged a sequence
 * by one call and a deployment by another that had not seen the first. The tools
 * a turn can reach for are a set, not a flag, so the shape had to grow anyway. And
 * it is one round trip on the critical path of a drawing that promises to land
 * inside five seconds — the only part of the budget a model sits on.
 *
 * Jev judges; code decides. Every question asks what the request *describes*.
 * This module is the table that turns those answers into text, and nothing else.
 */

/**
 * Where a Choice's probability stops being good enough to hint with.
 *
 * Lower than the dialect's threshold because the option set is larger: five tools
 * and seventeen templates dilute a clear answer, and 0.5 is still several times
 * chance. Both are the probability the answer is right, not the answer's
 * `confidence`.
 */
export const TOOL_PROBABILITY = 0.5;
export const TEMPLATE_PROBABILITY = 0.45;
export const STRATEGY_PROBABILITY = 0.5;

/**
 * What the planner is told, after one question set.
 *
 * Every field but `tool` is optional, and that is the whole design: silence is
 * the better mistake. A wrong tool bends the entire answer; a wrong strategy
 * paragraph bends only its content; a wrong domain section bends the vocabulary.
 * So each answer is gated on its own confidence, and only the tool is required —
 * with no tool, there is no brief at all and the planner chooses as it always did.
 */
export type Brief = {
  tool: ToolId;
  strategy: StrategyId | null;
  /** Only when the tool is a scaffold and a template was settled. */
  template: ScaffoldTemplate | null;
  /** Only when the tool is a diagram. */
  dialect: Dialect | null;
  /** Only when the request reads as deployed infrastructure. */
  domain: DrawingDomain | null;
};

export type BriefDeps = { transport?: SystemOneTransport };

/** A scaffold template a request names outright, settled without the model. */
const NAMED_SCAFFOLDS: readonly { template: ScaffoldTemplate; pattern: RegExp }[] = [
  { template: "retro", pattern: /\b(?:retro|retrospective)\b/i },
  { template: "kanban", pattern: /\bkanban\b/i },
  { template: "roadmap", pattern: /\broad[\s-]?map\b/i },
  { template: "mindmap", pattern: /\bmind[\s-]?map\b/i },
  { template: "fishbone", pattern: /\bfish[\s-]?bone\b/i },
  { template: "why", pattern: /\bfive[\s-]whys?\b/i },
  // SWOT and Eisenhower are 2×2s with corners of their own, so they are named
  // before the generic matrix and the generic words no longer claim them.
  { template: "swot", pattern: /\bswot\b/i },
  {
    template: "priorities",
    pattern: /\b(?:eisenhower|urgent\s*(?:\/|vs\.?|and|&)\s*important)\b/i,
  },
  {
    template: "matrix",
    pattern: /\b(?:2\s*[x×]\s*2|two[\s-]by[\s-]two|quadrant|impact\s*(?:\/|vs\.?|and|&)\s*effort)\b/i,
  },
  {
    template: "startstop",
    pattern: /\bstart[\s,/]+stop[\s,/]+(?:and\s+)?continue\b/i,
  },
  { template: "premortem", pattern: /\bpre[\s-]?mortem\b/i },
  { template: "journey", pattern: /\b(?:journey|story[\s-]map)\b/i },
  { template: "sprint", pattern: /\bdesign[\s-]sprint\b/i },
  { template: "brainstorm", pattern: /\b(?:brainstorm|sticky[\s-]notes?)\b/i },
  { template: "themes", pattern: /\b(?:group|cluster)\s+(?:these|them|the notes)\b/i },
];

export function namedScaffold(prompt: string): ScaffoldTemplate | null {
  const hits = NAMED_SCAFFOLDS.filter((entry) => entry.pattern.test(prompt));
  return hits.length === 1 ? hits[0]!.template : null;
}

/**
 * The judged brief, or nothing when it could not settle on a tool.
 *
 * Never throws for a doubtful answer — only for a *broken* one, where the reply
 * has no answer of the required kind at all. That distinction is deliberate:
 * "the model thinks this is a sketch" and "the model did not answer" must not
 * look the same to the caller, because the second is a bug and the first is a
 * judgement code is entitled to ignore.
 *
 * Whether the endpoint is reachable is the caller's problem: a judge that is down
 * must not stop a drawing the planner can make alone.
 */
export async function decideBrief(
  prompt: string,
  signal?: AbortSignal,
  deps: BriefDeps = {},
): Promise<Brief | null> {
  if (signal?.aborted) return null;

  const transport = deps.transport ?? fetchSystemOne;
  const result = await transport.systemOne({
    model: env.typesafeModel,
    state: {
      request: prompt,
      tools: TOOLS.map(({ id, description }) => ({ id, description })),
      strategies: STRATEGIES.map(({ id, description }) => ({ id, description })),
      templates: SCAFFOLDS.map(({ id, description }) => ({ id, description })),
      dialects: DIALECTS.map(({ id, description }) => ({ id, description })),
    },
    questions: {
      tool: choice(
        "Which of `tools` does `request` ask for?",
        Object.fromEntries(TOOLS.map((entry) => [entry.id, entry.description])),
      ),
      strategy: choice(
        "Which of `strategies` is `request` trying to do?",
        Object.fromEntries(
          STRATEGIES.map((entry) => [entry.id, entry.description]),
        ),
      ),
      // A Choice always picks something, so the template is asked separately from
      // the tool: "retro" only has to be the best template when the tool is a
      // scaffold, and code is the side that knows whether it is.
      template: choice(
        "If `request` asks for a scaffold to fill in, which of `templates` describes it?",
        Object.fromEntries(
          SCAFFOLDS.map((entry) => [entry.id, entry.description]),
        ),
      ),
      dialect: choice(
        "If `request` asks for a diagram, which of `dialects` describes it?",
        Object.fromEntries(
          DIALECTS.map((entry) => [entry.id, entry.description]),
        ),
      ),
      // A Noul rather than a Choice: "not this domain" is an answer, and a Choice
      // would have to pick a domain anyway and let code guess at the confidence.
      cloud: noul(
        "Does `request` describe deployed infrastructure — what runs where, and inside which network, cluster or account — rather than the parts inside one program, a process people follow, or the data a system keeps?",
      ),
    },
  });

  const answers = result.answers;

  const named = namedScaffold(prompt);
  const namedDiagram = namedDialect(prompt);

  // A request that names both — "a flowchart for the retro" — is left to the
  // judge rather than resolved by precedence: two names is a request that means
  // both, and picking one would draw half of it.
  const settled = named && namedDiagram ? null : (named ?? namedDiagram);

  // The tool is the one answer with no fallback. Without it there is no hint at
  // all, which is the same outcome as a request with no judge configured.
  const tool = readTool(answers.tool, settled);
  if (!tool) return null;

  const strategy = readChoice(answers.strategy, STRATEGIES.map((entry) => entry.id));
  const settledStrategy =
    strategy && strategy.probability >= STRATEGY_PROBABILITY
      ? (strategy.id as StrategyId)
      : null;

  let template: ScaffoldTemplate | null = null;
  if (tool === "scaffold") {
    if (named && !namedDiagram) {
      template = named;
    } else {
      const judged = readChoice(
        answers.template,
        SCAFFOLDS.map((entry) => entry.id),
      );
      if (judged && judged.probability >= TEMPLATE_PROBABILITY) {
        if (isScaffoldTemplate(judged.id)) template = judged.id;
      }
    }
  }

  let dialect: Dialect | null = null;
  if (tool === "diagram") {
    // Not for a calculation: its answer is TeX, not Mermaid, so a diagram hint
    // would point it at a shape it cannot use.
    dialect = (namedDiagram && !named) ? namedDiagram : readDialect(answers.dialect);
  }

  const cloud = answers.cloud;
  if (cloud?.type !== "noul") {
    throw new Error("The model did not answer the domain question.");
  }

  const domain =
    namedDomain(prompt) ??
    (cloud.noul >= CLOUD_PROBABILITY ? ("cloud" as const) : null);

  return { tool, strategy: settledStrategy, template, dialect, domain };
}

function readChoice(
  answer: unknown,
  offered: readonly string[],
): { id: string; probability: number } | null {
  if (
    typeof answer !== "object" ||
    answer === null ||
    (answer as { type?: unknown }).type !== "choice"
  ) {
    return null;
  }

  const { choice: id, probabilities } = answer as {
    choice: string;
    probabilities: Record<string, number>;
  };
  if (!offered.includes(id)) {
    throw new Error(`The model chose something nobody offered: ${id}`);
  }

  return { id, probability: probabilities[id] ?? 0 };
}

function readTool(answer: unknown, named: ScaffoldTemplate | Dialect | null): ToolId | null {
  // A request that names its own template or diagram settles the tool in code:
  // "draw an ERD" cannot be a scaffold, and "the retro" cannot be a flowchart.
  if (named) {
    return isScaffoldTemplate(named) ? "scaffold" : "diagram";
  }

  const parsed = readChoice(
    answer,
    TOOLS.map((entry) => entry.id),
  );
  if (!parsed) {
    throw new Error("The model did not answer the tool question.");
  }
  if (parsed.probability < TOOL_PROBABILITY) return null;

  return parsed.id as ToolId;
}

function readDialect(answer: unknown): Dialect | null {
  const parsed = readChoice(
    answer,
    DIALECTS.map((entry) => entry.id),
  );
  if (!parsed || parsed.probability < DIALECT_PROBABILITY) return null;
  return parsed.id as Dialect;
}

/**
 * The sections a brief adds to the planner's **system** prompt.
 *
 * Both go there rather than beside the request because they change the
 * vocabulary the answer is written in — how much detail an entry holds, what a
 * note is allowed to be — and that is a standing instruction rather than
 * something to weigh against the words of one request.
 */
export function briefGuidance(brief: Brief): string {
  const parts: string[] = [];

  if (brief.domain) parts.push(domainGuidance(brief.domain));
  if (brief.strategy) parts.push(strategyGuidance(brief.strategy));

  return parts.filter((part) => part.length > 0).join("\n\n");
}

/**
 * The lines a brief adds beside the request.
 *
 * Kept as hints, in the form the planner is already thinking in, and each one
 * carries its own escape clause. The template is named here rather than in the
 * system prompt because it applies to exactly one mode of the answer.
 */
export function briefHintText(brief: Brief): string {
  const lines = [toolHintText(brief.tool)];

  if (brief.tool === "scaffold" && brief.template) {
    const meta = SCAFFOLDS.find((entry) => entry.id === brief.template);
    lines.push(
      `Scaffold hint: this reads as a ${meta?.name ?? brief.template}. Use "template": "${brief.template}" unless the request plainly says otherwise.`,
    );
  }

  if (brief.dialect) lines.push(dialectHintText(brief.dialect));

  return lines.join("\n");
}
