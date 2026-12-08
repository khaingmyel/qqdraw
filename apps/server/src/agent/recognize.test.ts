import { describe, expect, test } from "bun:test";
import {
  MAX_POLYGON_VERTICES,
  PLOT_SIZE,
  type SceneElement,
} from "@qqdraw/shared";
import {
  EQUATION_PROMPT,
  EquationError,
  compilePlot,
  parseEquationAnswer,
} from "./equation";
import {
  GEOMETRY_PROMPT,
  RecognitionError,
  parseGeometryAnswer,
  recognizeCrop,
  type RecognitionOutcome,
} from "./recognize";
import type { CropKind, Vision, VisionRequest } from "./vision";

/** A crop that passes the transport gate; the bytes are never decoded. */
const IMAGE = "data:image/png;base64,iVBORw0KGgo=";

/** The ink's bounds in scene coordinates: 200 wide, 100 tall, offset. */
const BOX = { x: 100, y: 50, width: 200, height: 100 };

const REQUEST = "req-1";
/** Pinned so `updated` is comparable between runs. */
const NOW = 1_700_000_000_000;

const TRIANGLE_SHAPE = {
  kind: "geometry",
  shape: "polygon",
  vertices: [
    { x: 0.1, y: 0.8 },
    { x: 0.9, y: 0.8 },
    { x: 0.5, y: 0.2 },
  ],
  confidence: 0.91,
} as const;

const TRIANGLE = JSON.stringify(TRIANGLE_SHAPE);

const QUAD_SHAPE = {
  kind: "geometry",
  shape: "polygon",
  vertices: [
    { x: 0.1, y: 0.1 },
    { x: 0.9, y: 0.1 },
    { x: 0.9, y: 0.9 },
    { x: 0.1, y: 0.9 },
  ],
  confidence: 0.95,
} as const;

const QUAD = JSON.stringify(QUAD_SHAPE);

const NONE_ANSWER = JSON.stringify({
  kind: "none",
  shape: "polygon",
  vertices: [],
  confidence: 0,
  reason: "a scribble",
});

const LINEAR_SHAPE = {
  kind: "equation",
  latex: "y = 2x + 3",
  expression: "2*x + 3",
  variables: [],
  plot: true,
  confidence: 0.88,
} as const;

const LINEAR = JSON.stringify(LINEAR_SHAPE);

const MATRIX_SHAPE = {
  kind: "equation",
  latex: "\\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}",
  expression: null,
  variables: [],
  plot: false,
  confidence: 0.7,
  reason: "a matrix, not a function",
} as const;

const MATRIX = JSON.stringify(MATRIX_SHAPE);

/** A parabola with two named parameters: sets as a line, waits for sliders. */
const PARAMETERISED_SHAPE = {
  kind: "equation",
  latex: "y = ax^2 + b",
  expression: "a*x^2 + b",
  variables: ["a", "b"],
  plot: true,
  confidence: 0.8,
} as const;

const PARAMETERISED = JSON.stringify(PARAMETERISED_SHAPE);

/** An expression that compiles but never yields a finite sample over the domain. */
const NO_CURVE_SHAPE = {
  kind: "equation",
  latex: "y = \\sqrt{-|x| - 1}",
  expression: "sqrt(-abs(x)-1)",
  variables: [],
  plot: true,
  confidence: 0.6,
} as const;

const NO_CURVE = JSON.stringify(NO_CURVE_SHAPE);

const NO_EQUATION = JSON.stringify({
  kind: "none",
  latex: "",
  expression: null,
  variables: [],
  plot: false,
  confidence: 0,
  reason: "a doodle",
});

function scripted(options: { answers?: string[]; kinds?: CropKind[] }): {
  vision: Vision;
  requests: VisionRequest[];
  classifications: string[];
} {
  const answers = [...(options.answers ?? [])];
  const kinds = [...(options.kinds ?? [])];
  const requests: VisionRequest[] = [];
  const classifications: string[] = [];

  const vision: Vision = {
    async complete(request) {
      requests.push(request);
      const answer = answers.shift();
      if (answer === undefined) {
        throw new Error("complete() was called more often than the test allowed");
      }
      return answer;
    },

    async classify(image) {
      classifications.push(image);
      const kind = kinds.shift();
      if (kind === undefined) {
        throw new Error("classify() was called more often than the test allowed");
      }
      return { reading: { kind, confidence: 0.9 }, text: "", model: "fake" };
    },
  };

  return { vision, requests, classifications };
}

function recognize(args: {
  vision: Vision;
  mode?: "auto" | "geometry" | "math";
}): Promise<RecognitionOutcome> {
  return recognizeCrop({
    vision: args.vision,
    image: IMAGE,
    box: BOX,
    mode: args.mode ?? "geometry",
    requestId: REQUEST,
    now: NOW,
  });
}

function elementsOf(outcome: RecognitionOutcome): SceneElement[] {
  if (outcome.kind !== "geometry") {
    const reason = outcome.kind === "none" ? outcome.reason : "an equation";
    throw new Error(`expected geometry, got ${reason}`);
  }
  return outcome.elements;
}

function equationOf(
  outcome: RecognitionOutcome,
): Extract<RecognitionOutcome, { kind: "equation" }> {
  if (outcome.kind !== "equation") {
    const reason = outcome.kind === "none" ? outcome.reason : "geometry";
    throw new Error(`expected an equation, got ${reason}`);
  }
  return outcome;
}

function textOf(element: SceneElement): string {
  return String((element as { text?: unknown }).text ?? "");
}

function recognitionOf(element: SceneElement): unknown {
  const customData = element.customData as
    | { qqdraw?: { recognition?: unknown } }
    | undefined;
  return customData?.qqdraw?.recognition;
}

async function failureOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to fail");
}

describe("a recognised polygon", () => {
  test("a triangle becomes one closed line, three letters and three angles", async () => {
    const { vision } = scripted({ answers: [TRIANGLE] });
    const outcome = await recognize({ vision });
    const elements = elementsOf(outcome);

    const lines = elements.filter((element) => element.type === "line");
    expect(lines).toHaveLength(1);
    expect(elements.filter((element) => element.type === "rectangle")).toHaveLength(0);

    const line = lines[0]!;
    const points = line.points as [number, number][];

    // Closed: the first point is the origin and the last returns to it.
    expect(points).toHaveLength(4);
    expect(points[0]).toEqual([0, 0]);
    expect(points.at(-1)).toEqual([0, 0]);

    expect(line.roundness).toBeNull();
    expect(line.strokeColor).toBe("#1e1e1e");
    expect(line.strokeWidth).toBe(2);
    expect(line.roughness).toBe(0);
    expect(line.lastCommittedPoint).toBeNull();
    expect(line.startBinding).toBeNull();
    expect(line.endBinding).toBeNull();
    expect(line.startArrowhead).toBeNull();
    expect(line.endArrowhead).toBeNull();

    const letters = elements.filter((element) => String(element.id).includes("-v-"));
    expect(letters.map(textOf)).toEqual(["A", "B", "C"]);
    expect(letters.every((element) => element.fontSize === 14)).toBe(true);

    const angles = elements.filter((element) => String(element.id).includes("-a-"));
    expect(angles).toHaveLength(3);
    expect(angles.every((element) => element.fontSize === 11)).toBe(true);
    for (const angle of angles) {
      expect(textOf(angle)).toMatch(/^\d{1,3}°$/);
    }
  });

  test("an axis-aligned quad becomes a rectangle, not a line", async () => {
    const { vision } = scripted({ answers: [QUAD] });
    const outcome = await recognize({ vision });
    const elements = elementsOf(outcome);

    const rectangles = elements.filter(
      (element) => element.type === "rectangle",
    );
    expect(rectangles).toHaveLength(1);
    expect(elements.filter((element) => element.type === "line")).toHaveLength(0);

    const rectangle = rectangles[0]!;
    expect(Number(rectangle.x)).toBeCloseTo(120);
    expect(Number(rectangle.y)).toBeCloseTo(60);
    expect(Number(rectangle.width)).toBeCloseTo(160);
    expect(Number(rectangle.height)).toBeCloseTo(80);
    expect(rectangle.points).toBeUndefined();
    expect(rectangle.roundness).toEqual({ type: 3 });
    expect(rectangle.strokeColor).toBe("#1e1e1e");
  });

  test("every element carries the same recognition and no index", async () => {
    const { vision } = scripted({ answers: [TRIANGLE] });
    const elements = elementsOf(await recognize({ vision }));
    const recognition = recognitionOf(elements[0]!);

    expect(elements).toHaveLength(7);

    for (const element of elements) {
      expect(element.index).toBeNull();
      expect(element.version).toBe(1);
      expect(String(element.id).startsWith(REQUEST)).toBe(true);
      // One object, shared: a later phase reopens the shape from any of them.
      expect(recognitionOf(element)).toBe(recognition);
    }

    expect(elements.map((element) => element.id)).toEqual([
      `${REQUEST}-geo`,
      `${REQUEST}-v-0`,
      `${REQUEST}-v-1`,
      `${REQUEST}-v-2`,
      `${REQUEST}-a-0`,
      `${REQUEST}-a-1`,
      `${REQUEST}-a-2`,
    ]);

    expect(recognition).toEqual({
      kind: "geometry",
      shape: "polygon",
      vertices: TRIANGLE_SHAPE.vertices,
      confidence: TRIANGLE_SHAPE.confidence,
    });

    // Same answer, same request, same elements: seeds and nonces come from ids.
    const { vision: again } = scripted({ answers: [TRIANGLE] });
    expect(elementsOf(await recognize({ vision: again }))).toEqual(elements);
  });
});

describe("declining a crop", () => {
  test("auto leaves a non-shape alone without paying for a second call", async () => {
    const { vision, requests, classifications } = scripted({ kinds: ["none"] });
    const outcome = await recognize({ vision, mode: "auto" });

    expect(outcome).toEqual({ kind: "none", reason: "looks like none" });
    expect(classifications).toHaveLength(1);
    expect(requests).toHaveLength(0);
  });

  test("auto asks the maths question when the crop looks like an equation", async () => {
    const { vision, requests, classifications } = scripted({
      kinds: ["equation"],
      answers: [LINEAR],
    });
    const outcome = await recognize({ vision, mode: "auto" });

    expect(outcome.kind).toBe("equation");
    // One cheap classification, then one content call — never two of either.
    expect(classifications).toHaveLength(1);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.prompt).toBe(EQUATION_PROMPT);
  });

  test("an answer that says there is no shape is not retried", async () => {
    const { vision, requests } = scripted({ answers: [NONE_ANSWER] });
    const outcome = await recognize({ vision });

    expect(outcome).toEqual({ kind: "none", reason: "a scribble" });
    expect(requests).toHaveLength(1);
  });
});

describe("a malformed answer", () => {
  test("is retried once with a repair instruction, then drawn", async () => {
    const { vision, requests } = scripted({
      answers: ["I could not read the image.", TRIANGLE],
    });
    const outcome = await recognize({ vision });

    expect(outcome.kind).toBe("geometry");
    expect(requests).toHaveLength(2);
    expect(requests[0]!.prompt).toBe(GEOMETRY_PROMPT);
    expect(requests[1]!.prompt).toContain(
      "The previous answer could not be read:",
    );
    expect(requests[1]!.prompt).toContain(
      "Answer again with one JSON object in the given schema.",
    );
    // The same image, so the retry is about the answer and not the crop.
    expect(requests[1]!.image).toBe(IMAGE);
  });

  test("twice is unreadable, never a partial shape", async () => {
    const { vision, requests } = scripted({
      answers: ["still no JSON", "and still no JSON"],
    });
    const error = await failureOf(() => recognize({ vision }));

    expect(error).toBeInstanceOf(RecognitionError);
    expect((error as RecognitionError).code).toBe("unreadable");
    expect(requests).toHaveLength(2);
  });
});

describe("parseGeometryAnswer", () => {
  test("reads an artifact out of a chatty answer", () => {
    const artifact = parseGeometryAnswer(`Here it is: ${TRIANGLE}`);
    expect(artifact.kind).toBe("geometry");
    expect(artifact.vertices).toHaveLength(3);
    expect(artifact.confidence).toBe(TRIANGLE_SHAPE.confidence);
  });

  test("names an over-detailed shape as too complex", () => {
    const vertices = Array.from(
      { length: MAX_POLYGON_VERTICES + 1 },
      (_, index) => ({ x: (index % 10) / 10, y: Math.floor(index / 10) / 10 }),
    );
    const text = JSON.stringify({
      kind: "geometry",
      shape: "polygon",
      vertices,
      confidence: 0.5,
    });

    let error: unknown;
    try {
      parseGeometryAnswer(text);
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(RecognitionError);
    expect((error as RecognitionError).code).toBe("too-complex");
  });
});

describe("a recognised equation", () => {
  test("becomes a set line and a plot beneath it", async () => {
    const { vision } = scripted({ answers: [LINEAR] });
    const outcome = equationOf(await recognize({ vision, mode: "math" }));

    expect(outcome.elements.map((element) => element.id)).toEqual([
      `${REQUEST}-equation`,
      `${REQUEST}-plot`,
    ]);
    // Files come back in the order of the elements that point at them.
    expect(outcome.files.map((file) => file.id)).toEqual([
      `${REQUEST}-equation-svg`,
      `${REQUEST}-plot-svg`,
    ]);

    const [equation, plot] = outcome.elements as [SceneElement, SceneElement];

    expect(equation.type).toBe("image");
    expect(equation.fileId).toBe(`${REQUEST}-equation-svg`);
    expect(equation.x).toBe(BOX.x);
    expect(equation.y).toBe(BOX.y);
    expect(equation.status).toBe("saved");

    expect(plot.type).toBe("image");
    expect(plot.fileId).toBe(`${REQUEST}-plot-svg`);
    // The curve sits below the equation's own height, with a gutter.
    expect(plot.y).toBe(BOX.y + Number(equation.height) + 24);
    expect(plot.width).toBe(PLOT_SIZE.width);
    expect(plot.height).toBe(PLOT_SIZE.height);

    for (const element of outcome.elements) {
      expect(element.index).toBeNull();
      expect(element.version).toBe(1);
      expect(element.frameId).toBeNull();
      expect(element.status).toBe("saved");
    }

    for (const file of outcome.files) {
      expect(file.mimeType).toBe("image/svg+xml");
      expect(file.dataURL.startsWith("data:image/svg+xml;base64,")).toBe(true);
    }

    expect(recognitionOf(equation)).toMatchObject({
      kind: "equation",
      role: "equation",
      latex: LINEAR_SHAPE.latex,
      expression: LINEAR_SHAPE.expression,
      plot: true,
      confidence: LINEAR_SHAPE.confidence,
    });
    expect(recognitionOf(plot)).toMatchObject({
      kind: "equation",
      role: "plot",
      plot: true,
    });
  });

  test("a matrix sets but is not plotted, and says so", async () => {
    const { vision } = scripted({ answers: [MATRIX] });
    const outcome = equationOf(await recognize({ vision, mode: "math" }));

    expect(outcome.elements.map((element) => element.id)).toEqual([
      `${REQUEST}-equation`,
    ]);
    expect(outcome.files.map((file) => file.id)).toEqual([
      `${REQUEST}-equation-svg`,
    ]);

    expect(recognitionOf(outcome.elements[0]!)).toMatchObject({
      kind: "equation",
      role: "equation",
      expression: null,
      plot: false,
    });
  });

  test("an expression outside the whitelist is refused by token, not drawn", async () => {
    const bad = JSON.stringify({
      kind: "equation",
      latex: "y = x",
      expression: 'import("x")',
      variables: [],
      plot: true,
      confidence: 0.5,
    });
    const { vision, requests } = scripted({ answers: [bad] });
    const error = await failureOf(() => recognize({ vision, mode: "math" }));

    expect(error).toBeInstanceOf(RecognitionError);
    expect((error as RecognitionError).code).toBe("invalid-expression");
    expect((error as RecognitionError).message).toContain("import");
    // A refusal is not a malformed answer, so it is not asked for again.
    expect(requests).toHaveLength(1);
  });

  test("a line MathJax cannot set is refused", async () => {
    const bad = JSON.stringify({
      kind: "equation",
      latex: "\\left( x",
      expression: null,
      variables: [],
      plot: false,
      confidence: 0.4,
    });
    const { vision } = scripted({ answers: [bad] });
    const error = await failureOf(() => recognize({ vision, mode: "math" }));

    expect(error).toBeInstanceOf(RecognitionError);
    expect((error as RecognitionError).code).toBe("invalid-expression");
    expect((error as RecognitionError).message).toContain("could not be set");
  });

  test("a parameterised line plots with default values and carries its sliders", async () => {
    const { vision } = scripted({ answers: [PARAMETERISED] });
    const outcome = equationOf(await recognize({ vision, mode: "math" }));

    // Phase 4 gives each parameter a visible starting value, so the parabola is
    // drawn immediately and the editor has state to move.
    expect(outcome.elements.map((element) => element.id)).toEqual([
      `${REQUEST}-equation`,
      `${REQUEST}-plot`,
    ]);
    expect(outcome.artifact.plot).toBe(true);
    expect(recognitionOf(outcome.elements[1]!)).toMatchObject({
      kind: "equation",
      role: "plot",
      expression: PARAMETERISED_SHAPE.expression,
      variables: ["a", "b"],
      plot: true,
      values: { a: 1, b: 1 },
      view: { xMin: -10, xMax: 10 },
    });
  });

  test("a line that compiles but draws nothing reports no plot", async () => {
    const { vision } = scripted({ answers: [NO_CURVE] });
    const outcome = equationOf(await recognize({ vision, mode: "math" }));

    // The model asked to plot, and the expression is allowed, but every sample
    // is outside the reals. The artifact must agree with the elements: no curve.
    expect(outcome.elements.map((element) => element.id)).toEqual([
      `${REQUEST}-equation`,
    ]);
    expect(outcome.artifact.plot).toBe(false);
    expect(recognitionOf(outcome.elements[0]!)).toMatchObject({ plot: false });
  });

  test("math mode never classifies", async () => {
    const { vision, classifications } = scripted({ answers: [LINEAR] });
    await recognize({ vision, mode: "math" });
    expect(classifications).toHaveLength(0);
  });

  test("none is a result, not an error, and is not retried", async () => {
    const { vision, requests } = scripted({ answers: [NO_EQUATION] });
    const outcome = await recognize({ vision, mode: "math" });

    expect(outcome).toEqual({ kind: "none", reason: "a doodle" });
    expect(requests).toHaveLength(1);
  });

  test("a malformed answer is retried once with the maths prompt", async () => {
    const { vision, requests } = scripted({
      answers: ["I cannot read that.", LINEAR],
    });
    const outcome = await recognize({ vision, mode: "math" });

    expect(outcome.kind).toBe("equation");
    expect(requests).toHaveLength(2);
    expect(requests[0]!.prompt).toBe(EQUATION_PROMPT);
    expect(requests[1]!.prompt).toContain(
      "The previous answer could not be read:",
    );
    expect(requests[1]!.image).toBe(IMAGE);
  });

  test("twice unreadable is a RecognitionError, never a partial equation", async () => {
    const { vision, requests } = scripted({
      answers: ["still no JSON", "and still no JSON"],
    });
    const error = await failureOf(() => recognize({ vision, mode: "math" }));

    expect(error).toBeInstanceOf(RecognitionError);
    expect((error as RecognitionError).code).toBe("unreadable");
    expect(requests).toHaveLength(2);
  });
});

describe("compilePlot", () => {
  test("compiles the arithmetic the brief asks for", () => {
    const linear = compilePlot("2*x + 3");
    expect(linear?.(2)).toBe(7);

    const trig = compilePlot("sin(x)");
    expect(trig?.(0)).toBe(0);

    const quarter = compilePlot("x^2/4");
    expect(quarter?.(2)).toBe(1);

    // mathjs names the natural log `log`; `ln` is supplied as an alias.
    const natural = compilePlot("ln(x)");
    expect(natural?.(Math.E)).toBeCloseTo(1);
  });

  test("returns null when the expression is not a function of x", () => {
    expect(compilePlot("2 + 3")).toBeNull();
  });

  test("returns null for a declared parameter, which has no value yet", () => {
    expect(compilePlot("a*x^2 + b", ["a", "b"])).toBeNull();
  });

  test("still refuses a parameter the answer did not declare", () => {
    // Declaring only `a` leaves `b` undefined, so the expression is refused
    // rather than plotted against a name nobody supplied.
    expect(() => compilePlot("a*x + b", ["a"])).toThrow(EquationError);
  });

  test("refuses each token it will not plot, naming it", () => {
    const cases: [string, string][] = [
      ['import("x")', "import"],
      ['evaluate("x")', "evaluate"],
      ["x.constructor", "x.constructor"],
      ["f(x) = x", "f(x) = x"],
      ["foo(x)", "foo"],
      ["a*x + 1", "a"],
      // A string or boolean literal parses as a ConstantNode, but it is not a
      // number, so it is refused rather than coerced.
      ['"5" * x', '"5"'],
      ["true * x", "true"],
    ];

    for (const [expression, token] of cases) {
      let error: unknown;
      try {
        compilePlot(expression);
      } catch (caught) {
        error = caught;
      }

      expect(error).toBeInstanceOf(EquationError);
      expect((error as EquationError).code).toBe("invalid-expression");
      expect((error as EquationError).message).toContain(token);
    }
  });
});

describe("parseEquationAnswer", () => {
  test("reads a draft out of a chatty answer", () => {
    const answer = parseEquationAnswer(`Here it is: ${LINEAR}`);

    expect(answer.kind).toBe("equation");
    if (answer.kind !== "equation") return;
    expect(answer.draft).toEqual({
      latex: LINEAR_SHAPE.latex,
      expression: LINEAR_SHAPE.expression,
      variables: [],
      plot: true,
      confidence: LINEAR_SHAPE.confidence,
    });
  });

  test("a parameterised answer keeps its variables and is plottable", () => {
    const answer = parseEquationAnswer(PARAMETERISED);

    expect(answer.kind).toBe("equation");
    if (answer.kind !== "equation") return;
    expect(answer.draft).toEqual({
      latex: PARAMETERISED_SHAPE.latex,
      expression: PARAMETERISED_SHAPE.expression,
      variables: ["a", "b"],
      plot: true,
      confidence: PARAMETERISED_SHAPE.confidence,
    });
  });

  test("a none answer carries its reason instead of throwing", () => {
    expect(parseEquationAnswer(NO_EQUATION)).toEqual({
      kind: "none",
      reason: "a doodle",
    });
  });
});
