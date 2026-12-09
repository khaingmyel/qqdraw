import type { SceneElement, SceneFile } from "./scene";
import type { ParseResult } from "./protocol";

/**
 * `ParseResult` already lives in `protocol.ts`; re-exported here so the
 * signature below reads without a second, identical copy of the shape.
 */
export type { ParseResult };

/**
 * The shapes the recognition turn speaks, shared by the route that asks a model
 * and the client that draws the answer.
 *
 * A sketch is handed to the model as a crop plus the selection's bounds, so the
 * answer can come back normalised and be replayed at any zoom. These types and
 * the one parser here are the contract that keeps both ends honest: the server
 * refuses a bad answer before it becomes elements, and the client never has to
 * learn a second shape.
 */

/**
 * A selection large enough to be a page is not a sketch, so it is refused rather
 * than sent. See the limits table in `docs/blackboard.md`.
 */
export const MAX_RECOGNITION_SOURCE_ELEMENTS = 200;

/** A teaching polygon, not a traced bitmap. */
export const MAX_POLYGON_VERTICES = 64;

/** The route's JSON body cap; base64 adds a third, so the image cap is 4 MB. */
export const MAX_RECOGNITION_BODY_BYTES = 6 * 1024 * 1024;

/**
 * A set equation is a line of maths, not a page of it. The cap covers the
 * LaTeX and the plottable expression alike, since both are model output.
 */
export const MAX_EXPRESSION_LENGTH = 240;

/** A function with more parameters than this is not a teaching example. */
export const MAX_EQUATION_VARIABLES = 8;

export const RECOGNITION_MODES = ["auto", "geometry", "math"] as const;
export type RecognitionMode = (typeof RECOGNITION_MODES)[number];

/** A selection's bounds in scene coordinates, not screen pixels. */
export type SceneBox = { x: number; y: number; width: number; height: number };

export type RecognitionRequest = {
  /** The PNG/WebP crop as a base64 data URL. */
  image: string;
  /** The selection's bounds, so normalised vertices can be placed back on it. */
  box: SceneBox;
  mode: RecognitionMode;
  /** Ids of the elements the crop came from; the client tombstones these. */
  source: string[];
};

/** `x` and `y` are normalised to the crop's box, `0..1`, origin top-left. */
export type PolygonVertex = { x: number; y: number; label?: string };

export type GeometryArtifact = {
  kind: "geometry";
  shape: "polygon";
  vertices: PolygonVertex[];
  confidence: number;
};

/**
 * A set equation, with the plottable half kept separate from the typeset one.
 * `expression` is a maths expression language the server validates; it is not
 * the same language as `latex`, which is why there are two fields.
 */
export type EquationArtifact = {
  kind: "equation";
  /** The equation as it should be set, trimmed, 1..MAX_EXPRESSION_LENGTH. */
  latex: string;
  /** The right-hand side in a maths expression language, or null. */
  expression: string | null;
  /** Named parameters, in the order the answer gave them. */
  variables: string[];
  /** Whether this answer can be drawn as a curve. */
  plot: boolean;
  /** Clamped to 0..1; a missing value reads as unclear. */
  confidence: number;
};

/** The two answers the recognition turn can land on the board. */
export type RecognitionArtifact = GeometryArtifact | EquationArtifact;

export type RecognitionResponse = {
  artifact: RecognitionArtifact;
  elements: SceneElement[];
  files: SceneFile[];
};

// A sloppy model lands a vertex a hair outside the crop; a wild one is answering
// a different question. This much slack is corrected, anything past it is
// refused.
const VERTEX_SLACK = 0.05;

// A label names a corner; a sentence is not a label.
const MAX_LABEL_LENGTH = 8;

/**
 * The smallest area a polygon may enclose, in normalised units.
 *
 * Three identical points, or a run of collinear ones, parse as a valid list of
 * vertices and then draw a zero-size element with every label stacked on one
 * spot. The ink was there, so a shape was expected; refusing is more honest than
 * replacing it with nothing.
 */
const MIN_POLYGON_AREA = 1e-6;

/** The shoelace area of a polygon, in the units its points are given in. */
function polygonArea(points: readonly PolygonVertex[]): number {
  let sum = 0;
  for (let index = 0; index < points.length; index++) {
    const current = points[index]!;
    const next = points[(index + 1) % points.length]!;
    sum += current.x * next.y - next.x * current.y;
  }
  return Math.abs(sum) / 2;
}

/**
 * Validates a model's answer. Never throws; a refusal names what was wrong.
 *
 * Every limit lives here rather than in the prompt, because a model that ignores
 * the brief still has to pass this gate. Unknown fields are ignored so a chatty
 * answer is not refused for saying more than it was asked to.
 */
export function parseGeometryArtifact(
  value: unknown,
): ParseResult<GeometryArtifact> {
  if (!isRecord(value)) {
    return { ok: false, error: "geometry answer must be an object" };
  }
  if (value.kind !== "geometry") {
    return { ok: false, error: 'kind must be "geometry"' };
  }
  if (value.shape !== "polygon") {
    return { ok: false, error: 'shape must be "polygon"' };
  }
  if (!Array.isArray(value.vertices)) {
    return { ok: false, error: "vertices must be an array of points" };
  }
  if (value.vertices.length < 3 || value.vertices.length > MAX_POLYGON_VERTICES) {
    return {
      ok: false,
      error: `vertices must hold 3 to ${MAX_POLYGON_VERTICES} points`,
    };
  }

  const vertices: PolygonVertex[] = [];
  for (const raw of value.vertices) {
    if (!isRecord(raw)) {
      return { ok: false, error: "each vertex must be a point" };
    }
    if (!isFiniteNumber(raw.x) || !isFiniteNumber(raw.y)) {
      return { ok: false, error: "each vertex needs finite x and y" };
    }
    if (outsideBox(raw.x) || outsideBox(raw.y)) {
      return { ok: false, error: "vertex must sit within the selection box" };
    }

    const vertex: PolygonVertex = {
      x: clampUnit(raw.x),
      y: clampUnit(raw.y),
    };

    const label = parseLabel(raw.label);
    if (label === null) {
      return {
        ok: false,
        error: `label must be at most ${MAX_LABEL_LENGTH} characters`,
      };
    }
    if (label !== undefined) vertex.label = label;

    vertices.push(vertex);
  }

  const confidence = parseConfidence(value.confidence);
  if (confidence === null) {
    return { ok: false, error: "confidence must be a number" };
  }

  // Checked on the clamped points, so a sloppy vertex just outside the crop
  // cannot turn a real shape into a degenerate one.
  if (polygonArea(vertices) < MIN_POLYGON_AREA) {
    return { ok: false, error: "vertices must enclose an area" };
  }

  return {
    ok: true,
    value: { kind: "geometry", shape: "polygon", vertices, confidence },
  };
}

/**
 * `undefined` means "no label", `null` means "this label is not one", so the
 * caller can tell an absent field from a broken one.
 */
function parseLabel(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return null;

  const label = value.trim();
  if (label.length === 0) return undefined;
  if (label.length > MAX_LABEL_LENGTH) return null;
  return label;
}

/**
 * A missing confidence is zero, which reads as "unclear" without making the
 * answer unusable. A present one is clamped, since a model that says `1.2` is
 * enthusiastic rather than wrong.
 */
function parseConfidence(value: unknown): number | null {
  if (value === undefined || value === null) return 0;
  if (!isFiniteNumber(value)) return null;
  return clampUnit(value);
}

/**
 * Validates the equation half of a model's answer, without judging its maths.
 *
 * Parsing and whitelisting the expression belongs to the server, which owns
 * the evaluator; this gate only makes sure the fields are the shape and size
 * the rest of the system expects. A missing `variables` reads as none and a
 * missing `plot` as false, so an answer that says less is still usable.
 */
export function parseEquationArtifact(
  value: unknown,
): ParseResult<EquationArtifact> {
  if (!isRecord(value)) {
    return { ok: false, error: "equation answer must be an object" };
  }
  if (value.kind !== "equation") {
    return { ok: false, error: 'kind must be "equation"' };
  }

  const latex = parseLatex(value.latex);
  if (!latex.ok) return latex;

  const expression = parseExpression(value.expression);
  if (!expression.ok) return expression;

  const variables = parseVariables(value.variables);
  if (!variables.ok) return variables;

  if (value.plot !== undefined && typeof value.plot !== "boolean") {
    return { ok: false, error: "plot must be a boolean" };
  }

  const confidence = parseConfidence(value.confidence);
  if (confidence === null) {
    return { ok: false, error: "confidence must be a number" };
  }

  return {
    ok: true,
    value: {
      kind: "equation",
      latex: latex.value,
      expression: expression.value,
      variables: variables.value,
      plot: value.plot === true,
      confidence,
    },
  };
}

function parseLatex(value: unknown): ParseResult<string> {
  if (typeof value !== "string") {
    return { ok: false, error: "latex must be a string" };
  }

  const latex = value.trim();
  if (latex.length === 0) {
    return { ok: false, error: "latex must not be empty" };
  }
  if (latex.length > MAX_EXPRESSION_LENGTH) {
    return {
      ok: false,
      error: `latex must be at most ${MAX_EXPRESSION_LENGTH} characters`,
    };
  }

  return { ok: true, value: latex };
}

/**
 * Missing or empty means "set it, do not plot it". The expression is only
 * checked for shape and length here; its maths is the server's business.
 */
function parseExpression(value: unknown): ParseResult<string | null> {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, error: "expression must be a string or null" };
  }

  const expression = value.trim();
  if (expression.length === 0) return { ok: true, value: null };
  if (expression.length > MAX_EXPRESSION_LENGTH) {
    return {
      ok: false,
      error: `expression must be at most ${MAX_EXPRESSION_LENGTH} characters`,
    };
  }

  return { ok: true, value: expression };
}

// A variable is a short name starting with a letter, so it can never collide
// with a function name or an operator in the expression language.
const VARIABLE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,23}$/;

/**
 * Whether a name is one the expression language may carry as a parameter.
 *
 * Exported because a parameter can arrive from two places — a recognised
 * equation and a plot the agent was asked for — and the two must accept exactly
 * the same names, or one of them draws a curve the other would refuse.
 */
export function isVariableName(value: string): boolean {
  return VARIABLE_NAME.test(value);
}

function parseVariables(value: unknown): ParseResult<string[]> {
  if (value === undefined || value === null) {
    return { ok: true, value: [] };
  }
  if (!Array.isArray(value)) {
    return { ok: false, error: "variables must be an array" };
  }
  if (value.length > MAX_EQUATION_VARIABLES) {
    return {
      ok: false,
      error: `variables must hold at most ${MAX_EQUATION_VARIABLES} names`,
    };
  }

  const variables: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string" || !isVariableName(raw)) {
      return {
        ok: false,
        error: "each variable must be a name like a or x1",
      };
    }
    variables.push(raw);
  }

  return { ok: true, value: variables };
}

function outsideBox(value: number): boolean {
  return value < -VERTEX_SLACK || value > 1 + VERTEX_SLACK;
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
