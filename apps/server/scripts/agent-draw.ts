/**
 * Draws one turn without a browser.
 *
 *   bun run --cwd apps/server agent:draw "the architecture of Shopify"
 *   bun run --cwd apps/server agent:draw "make the car bigger" --board <uuid>
 *
 * Uses `AGENT_PLANNER` to decide whether a model is involved. Prints the stages
 * the room would have broadcast and what each worker would have added, so a
 * prompt can be judged before there is a way to ask for one from the board.
 *
 * `--board` loads that board's elements, which is the only way to try an edit
 * turn: editing needs something to edit.
 */
import { describePlanner, plannerFromEnv } from "../src/agent/planner.ts";
import {
  LocalOrchestrator,
  type AgentBoard,
  type RunResult,
  type Point,
} from "../src/agent/run.ts";
import { loadScene } from "../src/boards/service.ts";
import { sql } from "../src/db/index.ts";
import { env } from "../src/env.ts";
import {
  graphSpecFromCustomData,
  type AgentTurn,
  type GraphSpec,
  type SceneElement,
  type SceneFile,
} from "@qqdraw/shared";

/** Pulls one `--flag value` pair out of the arguments. */
function takeFlag(argv: string[], flag: string): { value?: string; rest: string[] } {
  const index = argv.indexOf(flag);
  if (index < 0) return { rest: argv };
  return {
    value: argv[index + 1],
    rest: argv.filter((_, at) => at !== index && at !== index + 1),
  };
}

const { value: boardId, rest } = takeFlag(process.argv.slice(2), "--board");
const prompt = rest.join(" ").trim() || "the architecture of Shopify";

let elements: SceneElement[] = [];
if (boardId) {
  const scene = await loadScene(boardId);
  if (!scene) {
    console.error(`no board ${boardId}`);
    process.exit(1);
  }
  elements = scene.elements;
}

const batches: { from: string; elements: SceneElement[] }[] = [];
const uploads: { from: string; files: SceneFile[] }[] = [];
const seats: string[] = [];
const stages: AgentTurn["state"][] = [];

const board: AgentBoard = {
  seat({ name }) {
    seats.push(name);
  },
  move(_id: string, _at: Point | null) {
    // A cursor is motion; there is nothing to print per frame.
  },
  unseat() {},
  add(elements, from) {
    batches.push({ from, elements });
  },
  // A calculation's lines are images, so the probe has to count the bytes as
  // well as the elements: an image element with no file behind it is a box.
  addFiles(files, from) {
    uploads.push({ from, files });
  },
  publish(turn) {
    stages.push(turn.state);
  },
  // What an edit turn may address. Empty without `--board`, which is why a
  // drawing probe never sees an inventory.
  elements: () => elements,
};

console.log(`planner  ${describePlanner()}`);
console.log(`pace     delay x${env.agentDelayScale}`);
console.log(
  `board    ${boardId ? `${boardId} · ${elements.filter((element) => !element.isDeleted).length} live elements` : "(none, drawing only)"}`,
);
console.log(`prompt   ${prompt}`);
console.log("");

const started = performance.now();

// Timed separately, because "9 s" is not actionable: the model and the wave
// have different fixes, and only one of them is worth waiting on.
let planMs = 0;
const inner = plannerFromEnv();
const timed = {
  async partition(input: { prompt: string; signal: AbortSignal }) {
    const at = performance.now();
    try {
      return await inner.partition(input);
    } finally {
      planMs = Math.round(performance.now() - at);
    }
  },
};

const result: RunResult = await new LocalOrchestrator({
  delayScale: env.agentDelayScale,
}).run({
  board,
  planner: timed,
  prompt,
  by: "probe",
  requestId: `probe-${Date.now()}`,
});
const elapsed = Math.round(performance.now() - started);

console.log(`stages   ${[...new Set(stages)].join(" → ")}`);
console.log(`result   ${result.state} · ${result.regions} regions · ${result.elements} elements${result.reason ? ` · ${result.reason}` : ""}`);
console.log(`agents   ${seats.join(", ") || "(none)"}`);
const uploaded = uploads.flatMap((upload) => upload.files);
if (uploaded.length > 0) {
  const bytes = uploaded.reduce(
    (total, file) => total + Math.round(file.dataURL.length * 0.75),
    0,
  );
  console.log(
    `files    ${uploaded.length} image${uploaded.length === 1 ? "" : "s"} · ${Math.round(bytes / 1024)} kB · ${uploaded.map((file) => file.mimeType).join(", ")}`,
  );
}
console.log(
  `timing   plan ${planMs} ms · draw ${elapsed - planMs} ms · total ${elapsed} ms`,
);
console.log("");

for (const batch of batches) {
  // An edit batch is newer versions of things that were already there, so the
  // useful line is which ones changed and how, not how many shapes it drew.
  if (batch.from.endsWith(":editing")) {
    const changed = batch.elements.map((element) => {
      const verb = element.isDeleted ? "deleted" : `v${String(element.version)}`;
      return `${String(element.id)} ${verb}`;
    });
    console.log(`${batch.from} ${changed.join(", ")}`);
    continue;
  }

  const frames = batch.elements.filter((element) => element.type === "frame");
  const shapes = batch.elements.filter((element) =>
    ["rectangle", "ellipse", "diamond"].includes(element.type),
  );
  const arrows = batch.elements.filter((element) => element.type === "arrow");
  const texts = batch.elements.filter((element) => element.type === "text");
  // A graph is an image, but not any image: it carries the spec the editor opens.
  // Counting the two as one thing hid exactly the difference worth probing — a
  // picture of a graph and a graph that can be moved both read as "1 image".
  const plots = batch.elements
    .map((element) => graphSpecFromCustomData(element.customData))
    .filter((spec): spec is GraphSpec => spec !== null);
  const images = batch.elements.filter(
    (element) =>
      element.type === "image" && graphSpecFromCustomData(element.customData) === null,
  );
  // Rules and freehand strokes are neither shapes nor text, and a probe that did
  // not count them reported a stop as "0 shapes" when it had drawn a line.
  const strokes = batch.elements.filter(
    (element) => element.type === "line" || element.type === "freedraw",
  );

  // Dimensions, because "it drew a circle" is only true if the box is square and
  // in the middle of the view — a count cannot tell you that.
  const sample = shapes[0] ?? strokes[0];
  const alone = shapes.length === 1 || (shapes.length === 0 && strokes.length === 1);
  const detail =
    alone && sample
      ? ` — ${sample.type} ${Math.round(Number(sample.width))}×${Math.round(Number(sample.height))} at (${Math.round(Number(sample.x))},${Math.round(Number(sample.y))})`
      : "";

  const name =
    frames.length > 0
      ? `frame "${frames[0]!.name}"`
      : `${shapes.length} shapes, ${arrows.length} arrows, ${texts.length} text${images.length > 0 ? `, ${images.length} image${images.length === 1 ? "" : "s"}` : ""}${plots.length > 0 ? `, ${plots.length} graph${plots.length === 1 ? "" : "s"} (${plots[0]!.expression}${plots[0]!.variables.length > 0 ? ` · ${plots[0]!.variables.join(", ")}` : ""})` : ""}${strokes.length > 0 ? `, ${strokes.length} stroke${strokes.length === 1 ? "" : "s"}` : ""}${detail}`;

  console.log(`${batch.from.padEnd(24)} ${name}`);
}

// postgres-js keeps sockets and timers alive, so a script that only read the
// board would never exit. Close the pool the same way the repair scripts do.
await sql.end();

if (result.state !== "done") process.exitCode = 1;
