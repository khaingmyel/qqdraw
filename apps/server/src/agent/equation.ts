import {
  MAX_EQUATION_VARIABLES,
  MAX_EXPRESSION_LENGTH,
  ExpressionError,
  compileExpression,
  parseEquationArtifact,
  type CompiledExpression,
  type EquationArtifact,
} from "@qqdraw/shared";
import { renderTex } from "./math.ts";
import { extractJson } from "./planner.ts";

/**
 * Reading an equation off a crop, and deciding whether it can be plotted.
 *
 * Two languages are asked of the model on purpose (docs/blackboard.md §6.1):
 * `latex` is for setting the line as an image, `expression` is a plain maths
 * syntax the shared plotter can sample. Asking one field to be both is how a
 * plot of `\frac{1}{2}` breaks, so they are validated separately here.
 *
 * The expression itself is compiled by `@qqdraw/shared/expression`, because the
 * browser re-evaluates it while a slider moves. This file only translates the
 * shared refusal into the recognition vocabulary.
 */

/**
 * A refusal a caller can act on.
 *
 * Kept local rather than importing `RecognitionError` from `recognize.ts`: that
 * file imports this one, and a cycle is a worse contract than a translated
 * code. `recognize.ts` rethrows these as its own error, messages intact.
 */
export class EquationError extends Error {
  readonly code: "unreadable" | "invalid-expression" | "too-complex";

  constructor(
    code: "unreadable" | "invalid-expression" | "too-complex",
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "EquationError";
    this.code = code;
  }
}

/** The equation as it leaves validation, before an artifact is assembled. */
export type EquationDraft = {
  latex: string;
  expression: string | null;
  variables: string[];
  plot: boolean;
  confidence: number;
};

/**
 * The brief for a crop of handwriting.
 *
 * Written the way the geometry brief is: a designer asking for the equation the
 * ink is meant to be, not an OCR pass. The split between `latex` and
 * `expression` is spelled out because a model will otherwise try to make one
 * field serve both, and a matrix or a derivation must be allowed to set
 * without pretending it can be plotted.
 */
export const EQUATION_PROMPT = `You are setting handwritten maths, not transcribing it.

The picture is a crop of a whiteboard. Work out the equation or expression the ink is clearly meant to be and return it in two forms. Do not invent an expression that was not written. If the ink is not maths at all, answer {"kind":"none","latex":"?","expression":null,"variables":[],"plot":false,"confidence":0,"reason":"..."} instead.

Return one JSON object:
- kind: "equation" for maths, "none" when there is no equation to set.
- latex: the line as TeX, for setting on the board — for example "y = 2x + 3" or "y = \\frac{1}{2} x^2".
- expression: the right-hand side alone, written in plain maths syntax for plotting — for example "2*x + 3", "sin(x)" or "x^2/4". This is a different language from latex: no backslashes and no "y =". A matrix, a derivation, or anything that is not y = f(x) gets expression null and plot false, with a short note in reason. Never put TeX in expression.
- variables: the names of any parameters other than x, such as ["a","b"] for "a*x^2 + b"; an empty list when there are none.
- plot: true only when expression is a single-valued function of x that can be drawn.
- confidence: 0..1, how sure you are that the maths is what it is written as.
- reason: a short note, only when kind is "none" or when something is set but not plotted.

Coordinates are irrelevant here. Answer only with the JSON object. No prose, no code fence.`;

/** A line of TeX is a line, not a derivation. */
const MAX_LATEX = 240;

/** The schema the model answers against. Bounds mirror the parser's limits. */
export const EQUATION_SCHEMA: { name: "equation"; schema: unknown } = {
  name: "equation",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["kind", "latex", "expression", "variables", "plot", "confidence"],
    properties: {
      kind: { type: "string", enum: ["equation", "none"] },
      latex: { type: "string", minLength: 1, maxLength: MAX_LATEX },
      expression: {
        type: ["string", "null"],
        maxLength: MAX_EXPRESSION_LENGTH,
      },
      variables: {
        type: "array",
        maxItems: MAX_EQUATION_VARIABLES,
        items: { type: "string", maxLength: 24 },
      },
      plot: { type: "boolean" },
      confidence: { type: "number", minimum: 0, maximum: 1 },
      reason: { type: "string", maxLength: 120 },
    },
  },
};

// --- compiling -------------------------------------------------------------

/**
 * Compiles against the shared allow-list, translating its refusal.
 *
 * The shared module is the one place the language is defined, so a token the
 * browser will not evaluate is a token this build will not plot. `null` means
 * the expression is not a function of x at all.
 */
function compileForServer(
  expression: string,
  parameters: readonly string[],
): CompiledExpression | null {
  try {
    return compileExpression(expression, parameters);
  } catch (error) {
    if (error instanceof ExpressionError) {
      throw new EquationError("invalid-expression", error.message, {
        cause: error,
      });
    }
    throw error;
  }
}

/**
 * Compiles `expression` into an `x => y` we can sample, or refuses it.
 *
 * A parameterised expression returns `null` here: it is settable, but this
 * helper has no values to give its parameters. `buildEquation` uses the shared
 * compiled expression directly so it can draw one with defaults.
 */
export function compilePlot(
  expression: string,
  parameters: readonly string[] = [],
): ((x: number) => number | null) | null {
  const compiled = compileForServer(expression, parameters);
  if (compiled === null) return null;
  if (compiled.parameters.length > 0) return null;

  const ready = compiled;
  return (x: number) => ready.evaluate({ x });
}

// --- the answer ------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasonOf(value: Record<string, unknown>): string {
  const reason = value.reason;
  if (typeof reason === "string" && reason.trim() !== "") {
    return reason.trim().slice(0, 120);
  }
  return "no recognisable equation";
}

/**
 * Reads either "an equation" or "nothing was there".
 *
 * A `none` answer is valid JSON and must not be retried, so it returns before
 * the artifact parser. A malformed answer throws `EquationError("unreadable")`
 * so the caller's one-repair retry can see it, exactly as the geometry path
 * does. Anything the maths itself refuses is `invalid-expression` and names the
 * token that caused it.
 */
export function parseEquationAnswer(
  text: string,
):
  | { kind: "equation"; draft: EquationDraft }
  | { kind: "none"; reason: string } {
  const value = extractJson(text);

  if (isRecord(value) && value.kind === "none") {
    return { kind: "none", reason: reasonOf(value) };
  }

  const result = parseEquationArtifact(value);
  if (!result.ok) {
    throw new EquationError(
      "unreadable",
      `The equation answer could not be read: ${result.error}`,
    );
  }

  const artifact: EquationArtifact = result.value;

  // A line that MathJax cannot set is not drawn: an image element without
  // pixels is worse than telling the person the ink was not understood.
  if (renderTex(artifact.latex) === null) {
    throw new EquationError(
      "invalid-expression",
      `The equation could not be set: ${artifact.latex}`,
    );
  }

  // Compiling here is what refuses an off-list token before an element exists.
  // A parameterised expression compiles too; whether it is drawn is the
  // builder's call, once it has values to give the parameters.
  const compiled =
    artifact.expression === null
      ? null
      : compileForServer(artifact.expression, artifact.variables);

  return {
    kind: "equation",
    draft: {
      latex: artifact.latex,
      expression: artifact.expression,
      variables: artifact.variables,
      plot: artifact.plot && compiled !== null,
      confidence: artifact.confidence,
    },
  };
}
