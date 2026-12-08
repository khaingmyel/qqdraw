import {
  MAX_POLYGON_VERTICES,
  isAxisAlignedQuad,
  outwardNormal,
  parseGeometryArtifact,
  polygonAngles,
  toScenePoints,
  type EquationArtifact,
  type GeometryArtifact,
  type Point,
  type RecognitionMode,
  type SceneBox,
  type SceneElement,
  type SceneFile,
} from "@qqdraw/shared";
import { NODE_STROKE, element, textElement } from "./build.ts";
import { buildEquation } from "./equation-build.ts";
import {
  EQUATION_PROMPT,
  EQUATION_SCHEMA,
  EquationError,
  parseEquationAnswer,
  type EquationDraft,
} from "./equation.ts";
import { extractJson } from "./planner.ts";
import type { Vision } from "./vision.ts";

/**
 * Recognising a crop of ink, and turning what was recognised into elements.
 *
 * This is the half of recognition that never talks to a model directly: the
 * question (prompt and schema), the validation of the answer, and the drawing of
 * the validated answer. `vision.ts` owns the wire; `geometry.ts` owns the maths.
 *
 * The separation is what keeps a bad answer from reaching a board. A model can
 * answer with prose, half a polygon, or a shape over the limits; every one of
 * those is refused here, before a single element exists, and the caller gets a
 * named error rather than a partial drawing.
 */

/** The row of the blackboard's failure section that a caller can act on. */
export class RecognitionError extends Error {
  readonly code: "unreadable" | "too-complex" | "unsupported-mode" | "invalid-expression";

  constructor(
    code: "unreadable" | "too-complex" | "unsupported-mode" | "invalid-expression",
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "RecognitionError";
    this.code = code;
  }
}

/**
 * What one recognition produced: a validated artifact and its elements, or an
 * honest "there was no shape here".
 *
 * `none` is not an error. A scribble beside a triangle is a normal thing to
 * select, and declining it is the correct outcome — so it is modelled as a
 * result, and the route can tell it apart from a model that never answered.
 */
export type RecognitionOutcome =
  | {
      kind: "geometry";
      artifact: GeometryArtifact;
      elements: SceneElement[];
      files: SceneFile[];
    }
  | {
      kind: "equation";
      artifact: EquationArtifact;
      elements: SceneElement[];
      files: SceneFile[];
    }
  | { kind: "none"; reason: string };

/**
 * The brief for a crop of geometry.
 *
 * Written as a designer's instruction, not as OCR: the model is asked to work out
 * the shape the ink is *meant* to be, because a hand-drawn triangle is never a
 * triangle. It is also told, twice, not to invent one — a model allowed to be
 * helpful will turn a stray mark into a quadrilateral.
 */
export const GEOMETRY_PROMPT = `You are cleaning up a hand-drawn sketch, not transcribing it.

The picture is a crop of a whiteboard. Work out the polygon the ink is clearly meant to be and return its corners: a rough triangle becomes a triangle, a wobbly box becomes the rectangle it was drawn as. Do not invent a shape that is not there. If the ink is a scribble, a note, or anything that is not a recognisable polygon, answer {"kind":"none","shape":"polygon","vertices":[],"confidence":0,"reason":"..."} instead.

Return one JSON object:
- kind: "geometry" for a polygon, "none" when there is no shape to draw.
- shape: "polygon".
- vertices: the corners in order around the outline, as { "x": 0..1, "y": 0..1 }. Coordinates are normalised to the crop: x grows to the right and y grows down, with the origin at the crop's top-left, so the answer does not depend on how large the crop is. Include "label" (one or two characters) only when the sketch names that corner; never add a name that is not drawn.
- confidence: 0..1, how sure you are that the shape is what it is drawn as.
- reason: a short phrase, only when kind is "none". In that case still fill the other fields — shape "polygon", an empty vertices list, confidence 0.

Answer only with the JSON object. No prose, no code fence.`;

/**
 * The schema the model answers against.
 *
 * `shape` is an enum with one member because Phase 2 draws polygons only: a
 * model that cannot express "solid" cannot return one by accident. Coordinates
 * are bounded here as well as in the parser, so a value of 1.4 is refused by the
 * provider rather than by us.
 */
export const GEOMETRY_SCHEMA: { name: "geometry"; schema: unknown } = {
  name: "geometry",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["kind", "shape", "vertices", "confidence"],
    properties: {
      kind: { type: "string", enum: ["geometry", "none"] },
      shape: { type: "string", enum: ["polygon"] },
      vertices: {
        type: "array",
        maxItems: MAX_POLYGON_VERTICES,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["x", "y"],
          properties: {
            x: { type: "number", minimum: 0, maximum: 1 },
            y: { type: "number", minimum: 0, maximum: 1 },
            label: { type: "string", maxLength: 8 },
          },
        },
      },
      confidence: { type: "number", minimum: 0, maximum: 1 },
      reason: { type: "string", maxLength: 120 },
    },
  },
};

/** A whole-degree reading is all an angle label ever needs. */
const MIN_ANGLE = 5;
const MAX_ANGLE = 175;

/** The styles are fixed: a recognised shape is a clean drawing, not a doodle. */
const STROKE = NODE_STROKE;
const STROKE_WIDTH = 2;
const VERTEX_FONT_SIZE = 14;
const ANGLE_FONT_SIZE = 11;
/** Clear of the outline, so a letter sits beside the corner rather than on it. */
const VERTEX_OFFSET = 14;
/** Further out than the letter, so the two labels do not overlap. */
const ANGLE_OFFSET = 26;
const TEXT_PER_CHAR = 0.55;
const TEXT_LINE_HEIGHT = 1.25;
const LETTERS = "ABCDEFGH";
const MAX_REASON = 120;

type GeometryAnswer =
  | { kind: "none"; reason: string }
  | { kind: "geometry"; artifact: GeometryArtifact };

type EquationAnswer =
  | { kind: "none"; reason: string }
  | { kind: "equation"; draft: EquationDraft };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates an already-extracted answer, translating the parser's refusal. */
function artifactFrom(value: unknown): GeometryArtifact {
  const result = parseGeometryArtifact(value);
  if (result.ok) return result.value;

  // The parser refuses "3 to 64 points" for both directions, so the count is
  // what tells an over-detailed drawing from an answer that is not a shape at
  // all. Only the first is worth telling the person to simplify.
  if (
    isRecord(value) &&
    Array.isArray(value.vertices) &&
    value.vertices.length > MAX_POLYGON_VERTICES
  ) {
    throw new RecognitionError(
      "too-complex",
      `The shape has more than ${MAX_POLYGON_VERTICES} corners.`,
    );
  }

  throw new RecognitionError(
    "unreadable",
    `The shape answer could not be read: ${result.error}`,
  );
}

/**
 * Reads either "a geometry artifact" or "nothing was there".
 *
 * Kept as one function so the repair retry sees both outcomes. A `none` answer is
 * valid JSON and must never be retried; only an unreadable answer is.
 */
function readAnswer(text: string): GeometryAnswer {
  const value = extractJson(text);

  if (isRecord(value) && value.kind === "none") {
    return { kind: "none", reason: reasonOf(value) };
  }

  return { kind: "geometry", artifact: artifactFrom(value) };
}

function reasonOf(value: Record<string, unknown>): string {
  const reason = value.reason;
  if (typeof reason === "string" && reason.trim() !== "") {
    return reason.trim().slice(0, MAX_REASON);
  }
  return "no recognisable shape";
}

/**
 * The answer as an artifact, or a thrown `RecognitionError`.
 *
 * A `none` answer is not a geometry artifact, so it reads as unreadable here; the
 * caller that wants to distinguish it uses the outcome-shaped path inside
 * `recognizeCrop` instead.
 */
export function parseGeometryAnswer(text: string): GeometryArtifact {
  const answer = readAnswer(text);
  if (answer.kind === "none") {
    throw new RecognitionError(
      "unreadable",
      `The model saw no shape: ${answer.reason}`,
    );
  }
  return answer.artifact;
}

/**
 * The one-repair retry both recognition paths share.
 *
 * One retry, with the image unchanged and the failure quoted: the usual cause is
 * a fenced or chatty reply, and naming what was wrong is cheaper than a second
 * classification. A second failure is returned to the caller — never a partial
 * drawing, because a shape missing a corner is worse than the ink it replaces.
 *
 * `read` may throw either error type; both mark an unreadable answer with the
 * code `"unreadable"`, which is what makes an answer worth asking for again.
 */
function isRetryable(
  error: unknown,
): error is RecognitionError | EquationError {
  if (error instanceof RecognitionError) return error.code === "unreadable";
  if (error instanceof EquationError) return error.code === "unreadable";
  return false;
}

async function readWithRepair<T>(
  vision: Vision,
  image: string,
  prompt: string,
  schema: { name: string; schema: unknown },
  read: (text: string) => T,
): Promise<T> {
  const answer = await vision.complete({ image, prompt, schema });

  try {
    return read(answer);
  } catch (error) {
    if (!isRetryable(error)) throw error;

    const repaired = await vision.complete({
      image,
      prompt: `${prompt}\n\nThe previous answer could not be read: ${error.message}. Answer again with one JSON object in the given schema.`,
      schema,
    });

    return read(repaired);
  }
}

async function readGeometry(
  vision: Vision,
  image: string,
): Promise<GeometryAnswer> {
  return readWithRepair(
    vision,
    image,
    GEOMETRY_PROMPT,
    GEOMETRY_SCHEMA,
    readAnswer,
  );
}

/**
 * Asks for the equation, translating this module's errors into its own.
 *
 * `equation.ts` deliberately does not import `RecognitionError` (it would be a
 * cycle), so its codes are rethrown here, messages unchanged: the route, not the
 * parser, decides what a token refusal looks like over HTTP.
 */
async function readEquation(
  vision: Vision,
  image: string,
): Promise<EquationAnswer> {
  try {
    return await readWithRepair(
      vision,
      image,
      EQUATION_PROMPT,
      EQUATION_SCHEMA,
      parseEquationAnswer,
    );
  } catch (error) {
    if (error instanceof EquationError) {
      throw new RecognitionError(error.code, error.message, { cause: error });
    }
    throw error;
  }
}

/**
 * The elements a polygon becomes.
 *
 * A rectangle is emitted as a rectangle — the exact fit is the point of cleaning
 * a drawing up — and anything else as one closed line. Labels are plain text, not
 * bound text, because a vertex label has no container to be bound to.
 */
function geometryElements(
  artifact: GeometryArtifact,
  box: SceneBox,
  requestId: string,
  now: number,
): SceneElement[] {
  const points = toScenePoints(artifact.vertices, box);
  const recognition = {
    kind: "geometry" as const,
    shape: "polygon" as const,
    vertices: artifact.vertices,
    confidence: artifact.confidence,
  };
  const customData: Record<string, unknown> = { qqdraw: { recognition } };
  const id = `${requestId}-geo`;
  const elements: SceneElement[] = [];

  if (points.length === 4 && isAxisAlignedQuad(points)) {
    const bounds = boundsOf(points);
    elements.push(
      element({
        id,
        type: "rectangle",
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        strokeColor: STROKE,
        strokeWidth: STROKE_WIDTH,
        backgroundColor: "transparent",
        roundness: { type: 3 },
        frameId: null,
        customData,
        now,
      }),
    );
  } else {
    // The first point is the origin, exactly as the diagram builder writes an
    // edge: the element's x/y is that corner and the rest are offsets from it.
    const start = points[0]!;
    const offsets: [number, number][] = points.map((point) => [
      point.x - start.x,
      point.y - start.y,
    ]);
    // Excalidraw treats a linear element as closed when its last point returns to
    // its first; the repeated point is written here rather than left to the
    // renderer.
    offsets.push([0, 0]);

    elements.push({
      ...element({
        id,
        type: "line",
        x: start.x,
        y: start.y,
        width: extent(offsets, 0),
        height: extent(offsets, 1),
        strokeColor: STROKE,
        strokeWidth: STROKE_WIDTH,
        roundness: null,
        frameId: null,
        customData,
        now,
      }),
      points: offsets,
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: null,
    });
  }

  labelVertices(elements, artifact, points, customData, requestId, now);
  labelAngles(elements, points, customData, requestId, now);

  return elements;
}

/**
 * Names each corner, when there are few enough corners to name.
 *
 * The letter is derived from the vertex's position in the polygon, not from the
 * model's answer: a clean drawing labels A, B, C around the outline, and a model
 * that omits a label should not leave a hole in the sequence. A label the sketch
 * already carries wins, because those are the words the person wrote. Past H the
 * names would be noise, so a many-sided polygon keeps its shape and goes
 * unnamed.
 */
function labelVertices(
  elements: SceneElement[],
  artifact: GeometryArtifact,
  points: readonly Point[],
  customData: Record<string, unknown>,
  requestId: string,
  now: number,
): void {
  if (points.length < 3 || points.length > LETTERS.length) return;

  for (const [index, point] of points.entries()) {
    const drawn = artifact.vertices[index]?.label?.trim();
    const text = drawn && drawn !== "" ? drawn : LETTERS[index]!;
    elements.push(
      labelAt(
        point,
        outwardNormal(points, index),
        VERTEX_OFFSET,
        text,
        VERTEX_FONT_SIZE,
        `${requestId}-v-${index}`,
        customData,
        now,
      ),
    );
  }
}

/**
 * Writes the interior angle at each corner of a triangle or quadrilateral.
 *
 * More corners than that turns into noise, and a nearly-straight or nearly-full
 * angle is not something a reader needs told. Whole degrees only: a sketch
 * covered in `37.4°` is harder to read than the shape it labels.
 */
function labelAngles(
  elements: SceneElement[],
  points: readonly Point[],
  customData: Record<string, unknown>,
  requestId: string,
  now: number,
): void {
  if (points.length !== 3 && points.length !== 4) return;

  const angles = polygonAngles(points);

  for (const [index, angle] of angles.entries()) {
    if (!Number.isFinite(angle)) continue;

    const degrees = Math.round(angle);
    if (degrees < MIN_ANGLE || degrees > MAX_ANGLE) continue;

    elements.push(
      labelAt(
        points[index]!,
        outwardNormal(points, index),
        ANGLE_OFFSET,
        `${degrees}°`,
        ANGLE_FONT_SIZE,
        `${requestId}-a-${index}`,
        customData,
        now,
      ),
    );
  }
}

/**
 * A free text label sitting on an anchor, clear of the outline.
 *
 * `textElement` positions by its top-left corner, so the measured box is centred
 * on the anchor; otherwise "14 units outward" would actually mean "14 units
 * outward and a label-height down".
 */
function labelAt(
  point: Point,
  normal: Point,
  distance: number,
  text: string,
  fontSize: number,
  id: string,
  customData: Record<string, unknown>,
  now: number,
): SceneElement {
  // A rough measure, as the builders use: the editor re-measures a free text
  // element when it is edited, and this only has to be close enough to centre it.
  const width = Math.max(1, Math.ceil(text.length * fontSize * TEXT_PER_CHAR));
  const height = Math.ceil(fontSize * TEXT_LINE_HEIGHT);
  const anchor = {
    x: point.x + normal.x * distance,
    y: point.y + normal.y * distance,
  };

  return textElement(
    {
      id,
      x: anchor.x - width / 2,
      y: anchor.y - height / 2,
      width,
      height,
      text,
      fontSize,
      align: "center",
      containerId: null,
      strokeColor: STROKE,
    },
    null,
    customData,
    now,
  );
}

function boundsOf(points: readonly Point[]): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return {
    x,
    y,
    width: Math.max(...xs) - x,
    height: Math.max(...ys) - y,
  };
}

/** A linear element's width or height: the spread of its offsets. */
function extent(points: readonly [number, number][], axis: 0 | 1): number {
  const values = points.map((point) => point[axis]);
  return Math.max(...values) - Math.min(...values);
}

/**
 * Recognises one crop.
 *
 * `auto` asks the cheap question first and only asks the expensive one once it
 * knows which one to ask: an equation gets the maths brief, a shape the geometry
 * brief, and anything else is declined without a second call. `math` and
 * `geometry` skip the classification and ask directly.
 */
export async function recognizeCrop(args: {
  vision: Vision;
  image: string;
  box: SceneBox;
  mode: RecognitionMode;
  requestId: string;
  now?: number;
}): Promise<RecognitionOutcome> {
  const kind = await kindOf(args.vision, args.image, args.mode);
  if (kind === "none") {
    return { kind: "none", reason: `looks like ${kind}` };
  }

  if (kind === "equation") {
    const answer = await readEquation(args.vision, args.image);
    if (answer.kind === "none") {
      return { kind: "none", reason: answer.reason };
    }

    const draft: EquationArtifact = { kind: "equation", ...answer.draft };
    const built = buildEquation({
      artifact: draft,
      box: args.box,
      requestId: args.requestId,
      now: args.now ?? Date.now(),
    });

    // The artifact reports whether a curve was actually drawn, which is what the
    // elements agree to. Compiling is not enough: an expression can compile and
    // still yield no finite sample over the domain.
    const artifact: EquationArtifact = { ...draft, plot: built.plotted };

    return {
      kind: "equation",
      artifact,
      elements: built.elements,
      files: built.files,
    };
  }

  const answer = await readGeometry(args.vision, args.image);
  if (answer.kind === "none") {
    return { kind: "none", reason: answer.reason };
  }

  const { artifact } = answer;

  return {
    kind: "geometry",
    artifact,
    elements: geometryElements(
      artifact,
      args.box,
      args.requestId,
      args.now ?? Date.now(),
    ),
    files: [],
  };
}

/**
 * Which brief this crop gets.
 *
 * `auto` spends one cheap classification; the other modes are the caller saying
 * what it is. The reason for a decline is carried out as `"none"` so the caller
 * can say what the ink looked like instead of guessing.
 */
async function kindOf(
  vision: Vision,
  image: string,
  mode: RecognitionMode,
): Promise<"geometry" | "equation" | "none"> {
  if (mode === "math") return "equation";
  if (mode === "geometry") return "geometry";

  const reading = await vision.classify(image);
  return reading.reading.kind;
}
