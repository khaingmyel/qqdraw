/**
 * Draws one turn without a browser.
 *
 *   bun run --cwd apps/server agent:draw "the architecture of Shopify"
 *
 * Uses `AGENT_PLANNER` to decide whether a model is involved. Prints the stages
 * the room would have broadcast and what each worker would have added, so a
 * prompt can be judged before there is a way to ask for one from the board.
 */
import { describePlanner, plannerFromEnv } from "../src/agent/planner.ts";
import {
  LocalOrchestrator,
  type AgentBoard,
  type RunResult,
  type Point,
} from "../src/agent/run.ts";
import { env } from "../src/env.ts";
import type { AgentTurn, SceneElement } from "@qqdraw/shared";

const prompt = process.argv.slice(2).join(" ").trim() || "the architecture of Shopify";

const batches: { from: string; elements: SceneElement[] }[] = [];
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
  publish(turn) {
    stages.push(turn.state);
  },
};

console.log(`planner  ${describePlanner()}`);
console.log(`pace     delay x${env.agentDelayScale}`);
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
console.log(
  `timing   plan ${planMs} ms · draw ${elapsed - planMs} ms · total ${elapsed} ms`,
);
console.log("");

for (const batch of batches) {
  const frames = batch.elements.filter((element) => element.type === "frame");
  const nodes = batch.elements.filter((element) =>
    ["rectangle", "ellipse", "diamond"].includes(element.type),
  );
  const arrows = batch.elements.filter((element) => element.type === "arrow");

  const name =
    frames.length > 0
      ? `frame "${frames[0]!.name}"`
      : `${nodes.length} nodes, ${arrows.length} edges`;

  console.log(`${batch.from.padEnd(24)} ${name}`);
}

if (result.state !== "done") process.exitCode = 1;
