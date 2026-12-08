/**
 * Asks the vision model what one crop is, and can pin the answer as a fixture.
 *
 *   bun run --cwd apps/server vision:probe ./crop.png
 *   bun run --cwd apps/server vision:probe ./crop.png --record triangle
 *
 * Phase 1 has no route and no UI, so this is the only way to see what the model
 * says about a real crop. It prints the reading and the raw answer separately:
 * a parser that only ever sees the pretty half cannot be fixed when it is wrong.
 *
 * `--record` writes the answer beside the tests, turning a run against the live
 * model into the vector the parser is held to. An existing file is never
 * replaced without `--force`; a fixture that disagreed with the parser is worth
 * more than a fresh one.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { CLASSIFY_PROMPT, visionFromEnv } from "../src/agent/vision.ts";

const MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

const USAGE = `usage: bun run --cwd apps/server vision:probe <image> [--record <name>] [--force]

  <image>          a .png, .jpg, .jpeg or .webp crop
  --record <name>  keep the answer as src/agent/fixtures/vision/<name>.json
  --force          replace that fixture if it already exists`;

/** Exits on a usage or configuration problem; this script never guesses. */
function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const argv = process.argv.slice(2);
let imagePath: string | undefined;
let record: string | undefined;
let force = false;

for (let at = 0; at < argv.length; at++) {
  const arg = argv[at]!;
  if (arg === "--record") {
    record = argv[++at];
    if (!record) fail(`--record needs a name.\n\n${USAGE}`);
  } else if (arg === "--force") {
    force = true;
  } else if (arg.startsWith("-")) {
    fail(`unknown flag ${arg}.\n\n${USAGE}`);
  } else if (imagePath === undefined) {
    imagePath = arg;
  } else {
    fail(`unexpected argument ${arg}.\n\n${USAGE}`);
  }
}

if (!imagePath) fail(USAGE);

const extension = extname(imagePath).toLowerCase();
const mimeType = MIME_BY_EXTENSION[extension];
if (!mimeType) {
  fail(
    `cannot send ${extension ? `${extension} files` : "a file with no extension"}: expected .png, .jpg, .jpeg or .webp.`,
  );
}

// Resolved before the call so a refusal costs no model request.
const fixtureDirectory = join(
  import.meta.dir,
  "..",
  "src",
  "agent",
  "fixtures",
  "vision",
);
let recordPath: string | undefined;
if (record) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(record) || record.includes("..")) {
    fail(`--record ${record} is not a plain fixture name.`);
  }
  recordPath = join(fixtureDirectory, `${record}.json`);
  if (existsSync(recordPath) && !force) {
    fail(`${recordPath} already exists; pass --force to replace it.`);
  }
}

const vision = visionFromEnv();
if (!vision) {
  console.error(
    "AGENT_VISION_ENABLED is off or AGENT_LLM_API_KEY is not set; nothing was sent.",
  );
  process.exit(1);
}

let bytes: Buffer;
try {
  bytes = readFileSync(imagePath);
} catch (error) {
  fail(`cannot read ${imagePath}: ${(error as Error).message}`);
}

const dataUrl = `data:${mimeType};base64,${bytes.toString("base64")}`;

const started = performance.now();
let result: Awaited<ReturnType<typeof vision.classify>>;
try {
  result = await vision.classify(dataUrl);
} catch (error) {
  const failure = error as { code?: unknown; name?: unknown; message?: unknown };
  const label =
    typeof failure.code === "string"
      ? failure.code
      : typeof failure.name === "string"
        ? failure.name
        : "Error";
  const detail =
    typeof failure.message === "string" ? failure.message : String(error);
  console.error(`classify failed (${label}): ${detail}`);
  process.exit(1);
}
const elapsed = Math.round(performance.now() - started);

console.log(
  `image   ${imagePath} · ${mimeType} · ${(bytes.length / 1024).toFixed(1)} kB`,
);
console.log(`model   ${result.model}`);
console.log(
  `reading ${result.reading.kind} · confidence ${result.reading.confidence.toFixed(2)} · ${elapsed} ms`,
);
console.log(`text    ${result.text}`);

if (recordPath) {
  const fixture = {
    name: record!,
    prompt: CLASSIFY_PROMPT,
    model: result.model,
    recordedAt: new Date().toISOString(),
    response: result.text,
    expect: {
      kind: result.reading.kind,
      confidence: result.reading.confidence,
    },
    note: `Recorded from ${basename(imagePath)} with vision:probe.`,
  };
  mkdirSync(fixtureDirectory, { recursive: true });
  writeFileSync(recordPath, `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(`wrote   ${recordPath}`);
}
