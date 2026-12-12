import { beforeEach, describe, expect, mock, test } from "bun:test";
import { Elysia } from "elysia";

/**
 * The recognition route, end to end through the real handler.
 *
 * The unit tests around `recognize.ts` pin the questions and the parsing; this
 * file pins the route: the gates, the body shape, the status codes, and the
 * response contract the client renders. It stubs the four things that would
 * otherwise need machinery a route test should not own — a session table, a
 * board row, the platform settings row, and a model key — and leaves the real
 * dispatch, validation and element builders in place.
 *
 * Postgres and a model key are deliberately absent: this must run in `bun test`
 * on a laptop with neither, which is also why the transport is a scripted
 * `Vision` rather than a local HTTP stub.
 */

// --- what the stubs read ------------------------------------------------

type Session = { id: string } | null;

let session: Session = { id: "user-1" };
let boardVisible = true;
let aiEnabled = true;
let aiAllowed = true;
let unlimitedTurns = true;
let visionConfigured = true;

/** What `classify` answers, and what `complete` answers, in order. */
let classifyKind: "geometry" | "equation" | "none" = "geometry";
let answers: string[] = [];

let completeCalls = 0;
let classifyCalls = 0;

/** A transport error the route must translate rather than leak. */
class VisionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "VisionError";
    this.code = code;
  }
}

function nextAnswer(): string {
  const answer = answers.length > 1 ? answers.shift() : answers[0];
  if (answer === undefined) {
    throw new Error("complete() was called more often than the test allowed");
  }
  return answer;
}

// --- the stubs ----------------------------------------------------------

// Bun cannot un-mock a module once it has been mocked, so these stubs would
// otherwise be what every file loaded after this one sees. The package scripts
// run this suite with `--isolate`, which gives each test file its own module
// registry and keeps the stubs where they are written.
mock.module("../auth/session.ts", () => ({
  sessionUser: async () => session,
}));

mock.module("../boards/service.ts", () => ({
  boardForViewer: async (id: string) =>
    boardVisible ? { id, ownerId: "user-1" } : null,
}));

mock.module("../platform/settings.ts", () => ({
  getPlatformSettings: async () => ({
    aiEnabled,
    aiAccess: "everyone",
    defaultBoardVisibility: "private",
    maxBoardsPerAccount: null,
    agentAsksPerHour: null,
    updatedAt: new Date(0).toISOString(),
  }),
  aiCapabilityFor: async () => ({
    enabled: aiEnabled,
    allowed: aiEnabled && aiAllowed,
    reason: aiEnabled ? null : "off",
    unlimitedTurns,
  }),
  askLimitFor: () => 100,
}));

mock.module("../agent/vision.ts", () => ({
  VisionError,
  visionFromEnv: () =>
    visionConfigured
      ? {
          async complete() {
            completeCalls++;
            return nextAnswer();
          },
          async classify() {
            classifyCalls++;
            return {
              reading: { kind: classifyKind, confidence: 0.9 },
              text: "",
              model: "stub",
            };
          },
        }
      : null,
}));

// Imported only after the stubs exist, so the real modules are the ones that
// depend on them, not a cached copy loaded before the mock.
const { recognitionRoutes } = await import("./recognize.ts");

const app = new Elysia().use(recognitionRoutes);

// --- fixtures -----------------------------------------------------------

const IMAGE = "data:image/png;base64,iVBORw0KGgo=";
const BOX = { x: 10, y: 20, width: 100, height: 50 };

const TRIANGLE = JSON.stringify({
  kind: "geometry",
  shape: "polygon",
  vertices: [
    { x: 0.1, y: 0.8 },
    { x: 0.9, y: 0.8 },
    { x: 0.5, y: 0.2 },
  ],
  confidence: 0.91,
});

const LINEAR = JSON.stringify({
  kind: "equation",
  latex: "y = 2x + 3",
  expression: "2*x + 3",
  variables: [],
  plot: true,
  confidence: 0.88,
});

const PARAMETERISED = JSON.stringify({
  kind: "equation",
  latex: "y = ax^2 + b",
  expression: "a*x^2 + b",
  variables: ["a", "b"],
  plot: true,
  confidence: 0.8,
});

const NO_EQUATION = JSON.stringify({
  kind: "none",
  latex: "",
  expression: null,
  variables: [],
  plot: false,
  confidence: 0,
  reason: "a doodle",
});

const UNPLOTTABLE = JSON.stringify({
  kind: "equation",
  latex: "y = x",
  expression: 'import("x")',
  variables: [],
  plot: true,
  confidence: 0.5,
});

// --- the call -----------------------------------------------------------

type Body = Record<string, unknown>;

async function recognize(
  input: Body,
  options: { signedIn?: boolean } = {},
): Promise<{ status: number; body: Body }> {
  const response = await app.handle(
    new Request("http://localhost/api/boards/board-1/recognize", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(options.signedIn === false ? {} : { cookie: "qqdraw_session=test" }),
      },
      body: JSON.stringify(input),
    }),
  );

  return { status: response.status, body: (await response.json()) as Body };
}

function request(mode: "auto" | "geometry" | "math"): Body {
  return { image: IMAGE, box: BOX, mode, source: ["stroke-1"] };
}

type Element = {
  id: string;
  type: string;
  fileId: string | null;
  customData?: unknown;
};

type File = { id: string; mimeType: string; dataURL: string };

function roleOf(element: Element): unknown {
  const custom = element.customData;
  if (typeof custom !== "object" || custom === null) return undefined;
  const qqdraw = (custom as { qqdraw?: unknown }).qqdraw;
  if (typeof qqdraw !== "object" || qqdraw === null) return undefined;
  const recognition = (qqdraw as { recognition?: unknown }).recognition;
  if (typeof recognition !== "object" || recognition === null) return undefined;
  return (recognition as { role?: unknown }).role;
}

beforeEach(() => {
  session = { id: "user-1" };
  boardVisible = true;
  aiEnabled = true;
  aiAllowed = true;
  unlimitedTurns = true;
  visionConfigured = true;
  classifyKind = "geometry";
  answers = [];
  completeCalls = 0;
  classifyCalls = 0;
});

// --- the gates ----------------------------------------------------------

describe("the recognition route's gates", () => {
  test("refuses a signed-out request", async () => {
    session = null;
    const { status, body } = await recognize(request("geometry"), {
      signedIn: false,
    });

    expect(status).toBe(401);
    expect(body.code).toBe("sign-in-required");
  });

  test("a board the viewer cannot see is not found", async () => {
    boardVisible = false;
    const { status } = await recognize(request("geometry"));

    expect(status).toBe(404);
  });

  test("a platform switch that is off refuses before any model call", async () => {
    aiEnabled = false;
    const { status, body } = await recognize(request("math"));

    expect(status).toBe(403);
    expect(body.code).toBe("ai-disabled");
    expect(completeCalls).toBe(0);
  });

  test("an account not on the allow-list is refused", async () => {
    aiAllowed = false;
    const { status, body } = await recognize(request("math"));

    expect(status).toBe(403);
    expect(body.code).toBe("ai-not-allowed");
    expect(completeCalls).toBe(0);
  });

  test("a deployment with no model key says so", async () => {
    visionConfigured = false;
    const { status, body } = await recognize(request("math"));

    expect(status).toBe(503);
    expect(body.code).toBe("model-unavailable");
  });

  test("the body schema refuses a zero-area box", async () => {
    const { status } = await recognize({
      ...request("math"),
      box: { x: 0, y: 0, width: 0, height: 10 },
    });

    expect(status).toBe(422);
    expect(completeCalls).toBe(0);
  });
});

// --- what comes back ----------------------------------------------------

describe("a geometry answer over HTTP", () => {
  test("comes back as elements at the crop's box", async () => {
    answers = [TRIANGLE];
    const { status, body } = await recognize(request("geometry"));

    expect(status).toBe(200);
    expect(body.artifact).toMatchObject({ kind: "geometry", shape: "polygon" });

    const elements = body.elements as Element[];
    const files = body.files as File[];

    expect(elements.length).toBeGreaterThan(0);
    expect(files).toEqual([]);

    // The line is the first element, and every label shares its request prefix
    // so the whole answer can be traced back to one call.
    const first = elements[0]!;
    expect(first.id.endsWith("-geo")).toBe(true);
    const prefix = first.id.slice(0, -"-geo".length);
    for (const element of elements) {
      expect(element.id.startsWith(prefix)).toBe(true);
      expect(["line", "text"]).toContain(element.type);
    }
    expect(new Set(elements.map((element) => element.id)).size).toBe(
      elements.length,
    );
    expect(first.type).toBe("line");
    // Geometry never classifies: the mode already said what to ask.
    expect(classifyCalls).toBe(0);
  });
});

describe("an equation answer over HTTP", () => {
  test("comes back as a set line and a plot, with their files", async () => {
    answers = [LINEAR];
    const { status, body } = await recognize(request("math"));

    expect(status).toBe(200);
    expect(body.artifact).toMatchObject({
      kind: "equation",
      expression: "2*x + 3",
      plot: true,
    });

    const elements = body.elements as Element[];
    const files = body.files as File[];

    expect(elements.map((element) => element.type)).toEqual([
      "image",
      "image",
    ]);
    expect(files.map((file) => file.mimeType)).toEqual([
      "image/svg+xml",
      "image/svg+xml",
    ]);
    // Files arrive in the order of the elements that point at them.
    expect(elements.map((element) => element.fileId)).toEqual(
      files.map((file) => file.id),
    );
    expect(elements.map(roleOf)).toEqual(["equation", "plot"]);
    expect(files.every((file) => file.dataURL.startsWith("data:image/svg"))).toBe(
      true,
    );
    expect(classifyCalls).toBe(0);
  });

  test("a parameterised line plots and carries its values", async () => {
    answers = [PARAMETERISED];
    const { status, body } = await recognize(request("math"));

    expect(status).toBe(200);
    expect(body.artifact).toMatchObject({
      kind: "equation",
      variables: ["a", "b"],
      plot: true,
    });

    const elements = body.elements as Element[];
    expect(elements).toHaveLength(2);
    expect(elements.map(roleOf)).toEqual(["equation", "plot"]);
  });

  test("an expression outside the whitelist is a 422 naming the token", async () => {
    answers = [UNPLOTTABLE];
    const { status, body } = await recognize(request("math"));

    expect(status).toBe(422);
    expect(body.code).toBe("invalid-expression");
    expect(String(body.error)).toContain("import");
    // A refusal is not a malformed answer, so it is not asked for again.
    expect(completeCalls).toBe(1);
  });

  test("a none answer is 422 not-recognised, with the equation's wording", async () => {
    answers = [NO_EQUATION];
    const { status, body } = await recognize(request("math"));

    expect(status).toBe(422);
    expect(body.code).toBe("not-recognised");
    expect(body.error).toBe("No equation was recognised in that sketch");
  });

  test("a malformed answer is retried once with the repair instruction", async () => {
    answers = ["not json", LINEAR];
    const { status } = await recognize(request("math"));

    expect(status).toBe(200);
    expect(completeCalls).toBe(2);
  });
});

describe("auto mode over HTTP", () => {
  test("classifies, then asks the maths question the classifier named", async () => {
    classifyKind = "equation";
    answers = [LINEAR];
    const { status, body } = await recognize(request("auto"));

    expect(status).toBe(200);
    expect(body.artifact).toMatchObject({ kind: "equation" });
    expect(classifyCalls).toBe(1);
    expect(completeCalls).toBe(1);
  });

  test("a crop the classifier does not recognise costs no second call", async () => {
    classifyKind = "none";
    const { status, body } = await recognize(request("auto"));

    expect(status).toBe(422);
    expect(body.code).toBe("not-recognised");
    expect(completeCalls).toBe(0);
  });
});
