import {
  revealDurationMs,
  type AgentNode,
  type AgentTurn,
  type AgentTurnState,
  type PointerPosition,
  type PointerTool,
  type SceneElement,
  type SceneFile,
} from "@qqdraw/shared";
import {
  artifactFiles,
  artifactStops,
  buildArtifact,
  type ArtifactLayout,
  type ArtifactStop,
} from "./build.ts";
import { briefGuidance, briefHintText, decideBrief, type Brief, type BriefDeps } from "./brief.ts";
import {
  editCandidates,
  inventoryText,
  resolveEdits,
  type EditAction,
  type EditCandidate,
} from "./edit.ts";
import {
  layoutPlan,
  packArtifacts,
} from "./layout.ts";
import { layoutMath } from "./math.ts";
import { parseAgentPlan, type RegionPlan } from "./partition.ts";
import {
  resolveScaffold,
  scaffoldTitle,
  SCAFFOLD_WORKER,
  type ScaffoldPlan,
} from "./scaffold.ts";
import { layoutSequence } from "./sequence.ts";
import {
  resolveSketch,
  sketchFrame,
  type Sketch,
  type SketchViewport,
} from "./sketch.ts";
import type { Room } from "../realtime/rooms.ts";

/**
 * Runs one agent turn: think, split the work, reserve space, then draw.
 *
 * The shape of this file is the answer to "who does what". A supervisor decides
 * the split and draws the frames; workers each fill exactly one frame. A worker
 * is a cursor and a region, and never touches another one: nothing has to be
 * locked, and a failure costs one region rather than the turn.
 *
 * Nothing here talks to a model directly. `Planner` is the seam: today a stub,
 * tomorrow an OpenAI-compatible call, later possibly a graph engine. The
 * orchestrator only knows what it needs from each.
 */

export type Point = { x: number; y: number };

/**
 * The five things an orchestrator needs from the board. Narrow on purpose: a
 * test can implement it in twenty lines, and the real adapter is the only place
 * that knows about rooms, sockets or broadcasts.
 */
export type AgentBoard = {
  /** Seats a cursor. The same id is used as its user id, so one agent is one peer. */
  seat(input: {
    id: string;
    userId: string;
    name: string;
    at: Point;
    /**
     * What the agent is working with: a frame for the supervisor, a rectangle for
     * a worker.
     *
     * It travels with presence like a person's armed tool, but the canvas does not
     * draw a glyph for an agent — at cursor size a glyph is a smudge, and the name
     * on the cursor is the task. So this describes the agent rather than
     * decorating it.
     */
    tool?: PointerTool;
  }): void;
  move(id: string, at: Point | null): void;
  unseat(id: string): void;
  add(elements: SceneElement[], from: string): void;
  /**
   * Registers the bytes behind image elements the agent draws.
   *
   * Optional, and called before the elements that point at them: a canvas can
   * hold a picture of an equation long before it can show one, because there is
   * no maths in a shape. A board that cannot carry files simply cannot carry a
   * calculation, which is a failure it can report rather than a crash.
   */
  addFiles?(files: SceneFile[], from: string): void;
  /** Publishes the whole supervision tree, which is what the rail renders. */
  publish(turn: AgentTurn): void;
  /**
   * What is on the board right now.
   *
   * Editing needs to know what exists. Optional so a board that cannot answer
   * still supports drawing; a turn that asks for an edit then finds nothing to
   * edit, which is a failure it can report rather than a crash.
   */
  elements?(): readonly SceneElement[];
};

export type Planner = {
  /**
   * Untrusted by construction: an LLM answer. The orchestrator validates it with
   * `parsePartition` rather than trusting the type, because a model that returns
   * the wrong shape is a bad day, not a broken build.
   */
  partition(input: {
    prompt: string;
    signal: AbortSignal;
    /**
     * What is already on the board, with a handle per element.
     *
     * Passed to the model so "make the wheel bigger" can name `e6`. Built by the
     * orchestrator, which is the side that knows the board.
     */
    boardInventory?: string;
  }): Promise<unknown>;
};

export type RunInput = {
  board: AgentBoard;
  planner: Planner;
  /** What the person asked, verbatim. */
  prompt: string;
  /** The person who asked, stamped on every element. */
  by: string;
  requestId: string;
  /** Top-left of the whole turn in scene coordinates. */
  origin?: Point;
  /**
   * What the asker can see, in scene coordinates.
   *
   * A sketch is placed against this — "centre", "large" — because a drawing is
   * made where the person is looking, not at an arbitrary anchor. Absent, the
   * sketch falls back to a sensible box past `origin`.
   */
  viewport?: SketchViewport | null;
  /**
   * The asker's current selection.
   *
   * An edit prefers it: "make it bigger" means the thing they are holding, not
   * whatever else the model finds on the board.
   */
  selection?: readonly string[];
  /**
   * Stops the wave. What has already been drawn stays: a half-finished diagram a
   * person can keep editing beats a board that empties itself under them.
   */
  signal?: AbortSignal;
  /**
   * A drawing the client composed itself, used instead of asking the planner.
   *
   * Untrusted like an answer, and parsed the same way — the orchestrator does not
   * care which side wrote it, only that it reads. This is what makes a blank
   * template instant: a retro with three headings is a deterministic picture, so
   * there is nothing for a model to decide.
   */
  plan?: unknown;
};

export type RunResult = {
  state: "done" | "failed" | "cancelled";
  /** Set when the turn drew less than it planned. */
  reason: string | null;
  regions: number;
  elements: number;
};

export interface Orchestrator {
  run(input: RunInput): Promise<RunResult>;
}

/** Breathing room between where the asker is looking and the artifact. */
export const ASK_MARGIN = 40;

/** The right edge of everything already on the board, ignoring tombstones. */
function rightEdgeOf(elements: readonly SceneElement[]): number {
  let right = 0;

  for (const element of elements) {
    if (element.isDeleted === true) continue;

    const { x, width } = element;
    if (typeof x !== "number" || typeof width !== "number") continue;
    right = Math.max(right, x + Math.abs(width));
  }

  return right;
}

/**
 * Where a turn draws.
 *
 * The asker's viewport is the honest answer: an agent drawing at the scene
 * origin draws off-screen for anyone who has panned, and an agent cursor nobody
 * can see is not a collaborator. Their pointer is the fallback for a client that
 * does not send bounds.
 *
 * With neither, the turn goes past the right edge of what is already there, so
 * a second ask cannot land on top of the first the way it would at the origin.
 */
export function askOrigin(input: {
  viewport?: Point | null;
  pointer?: Point | null;
  elements?: readonly SceneElement[];
  margin?: number;
}): Point {
  const margin = input.margin ?? ASK_MARGIN;
  const anchor = input.viewport ?? input.pointer;

  if (anchor) {
    return { x: Math.round(anchor.x + margin), y: Math.round(anchor.y + margin) };
  }

  return { x: Math.round(rightEdgeOf(input.elements ?? []) + margin), y: 0 };
}

/**
 * Breathing room between a new drawing and anything already on the board.
 *
 * The agent works inside a frame, so the distance people see is this plus the
 * frame's own inset.
 */
export const PLACEMENT_GAP = 60;

/** A box on the board, in scene coordinates. */
type Box = { x: number; y: number; width: number; height: number };

/**
 * Every live element's box.
 *
 * A tombstone holds no space: an undone turn gave that ground back, and the next
 * ask should be free to use it. An element without a real box is skipped rather
 * than treated as a point at the origin, which would push every drawing away
 * from (0, 0) for no visible reason — but an extent is never less than one unit,
 * because a vertical arrow is a thing in the way with a zero-width box.
 */
function occupiedBoxes(elements: readonly SceneElement[]): Box[] {
  const boxes: Box[] = [];

  for (const element of elements) {
    if (element.isDeleted === true) continue;

    const { x, y, width, height } = element;
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height)
    ) {
      continue;
    }

    const w = Math.abs(width);
    const h = Math.abs(height);
    if (w <= 0 && h <= 0) continue;

    boxes.push({
      x: Math.min(x, x + width),
      y: Math.min(y, y + height),
      width: Math.max(1, w),
      height: Math.max(1, h),
    });
  }

  return boxes;
}

/** Whether a drawing of `size` at `at` comes closer than `gap` to `box`. */
function crowds(
  at: Point,
  size: { width: number; height: number },
  box: Box,
  gap: number,
): boolean {
  return !(
    at.x + size.width + gap <= box.x ||
    box.x + box.width + gap <= at.x ||
    at.y + size.height + gap <= box.y ||
    box.y + box.height + gap <= at.y
  );
}

/**
 * Where to put a drawing, clear of everything already there.
 *
 * The asker's view is where a turn wants to land, but not at the cost of drawing
 * over work that is already on the board: an agent that covers someone's
 * diagram with its own is worse than one that puts theirs beside it. So the
 * preferred position is kept when it is free, and otherwise the drawing steps
 * past the nearest thing in the way — the smallest move that clears what it
 * touches — and tries again.
 *
 * That walk is enough for the board this draws on: each step puts the drawing
 * entirely past one edge of everything it was covering, so it cannot settle on
 * the same ground twice. If it ever fails to settle, it goes to the right of
 * everything, which is where a second ask went before frames were placed at all.
 */
export function clearPlacement(input: {
  at: Point;
  size: { width: number; height: number };
  elements: readonly SceneElement[];
  gap?: number;
}): Point {
  const gap = input.gap ?? PLACEMENT_GAP;
  const size = input.size;
  const boxes = occupiedBoxes(input.elements);

  let at = { x: Math.round(input.at.x), y: Math.round(input.at.y) };
  if (boxes.length === 0) return at;

  const seen = new Set<string>();

  for (let step = 0; step < 64; step++) {
    const key = `${at.x}:${at.y}`;
    // Two positions repeating means the cheapest way out led back: take the long
    // way rather than spending the rest of the loop between them.
    if (seen.has(key)) break;
    seen.add(key);

    const hits = boxes.filter((box) => crowds(at, size, box, gap));
    if (hits.length === 0) return at;

    const right = Math.max(...hits.map((box) => box.x + box.width)) + gap;
    const below = Math.max(...hits.map((box) => box.y + box.height)) + gap;
    const left = Math.min(...hits.map((box) => box.x)) - gap - size.width;
    const above = Math.min(...hits.map((box) => box.y)) - gap - size.height;

    // The smallest way out, so one small element in the way does not send the
    // drawing to the far side of the board.
    const next = [
      { x: right, y: at.y },
      { x: at.x, y: below },
      { x: left, y: at.y },
      { x: at.x, y: above },
    ].reduce((best, option) =>
      Math.hypot(option.x - at.x, option.y - at.y) <
      Math.hypot(best.x - at.x, best.y - at.y)
        ? option
        : best,
    );

    at = { x: Math.round(next.x), y: Math.round(next.y) };
  }

  return {
    x: Math.round(Math.max(...boxes.map((box) => box.x + box.width)) + gap),
    y: Math.round(input.at.y),
  };
}

export type Timings = {
  /** Gap between two workers starting, so a wave reads as a wave. */
  staggerMs: number;
  /**
   * How often a waypoint goes out.
   *
   * Kept at the cadence a person's own cursor uses, because that cadence is what
   * makes motion read as motion: the canvas draws whatever it last heard, so a
   * cursor is as smooth as it is chatty. Slowing a cursor means smaller hops at
   * the same rate, never the same hops further apart.
   */
  cursorStepMs: number;
  /**
   * How fast a cursor travels, in scene units per second.
   *
   * This is the number people mean when they say a cursor is too fast, and it is
   * a speed rather than a distance for exactly that reason: 140 units every 40 ms
   * is 3500/s, which crosses a region in a blur.
   */
  cursorSpeed: number;
  /** How long a finished worker's cursor parks before it leaves. */
  settleMs: number;
  /** Packed regions wrap at about this width. */
  packWidth: number;
};

/**
 * Deliberate rather than brisk.
 *
 * The first version moved at 3500 units a second, which read as a teleport with
 * a trail. 650 is about the speed of a hand dragging a pointer across a board:
 * fast enough to be purposeful, slow enough that you can see where it is going.
 */
const DEFAULT_TIMINGS: Timings = {
  staggerMs: 450,
  cursorStepMs: 40,
  cursorSpeed: 650,
  settleMs: 850,
  packWidth: 1_600,
};

/**
 * A far corner is still a couple of seconds away, not a slow tour of the board.
 *
 * Only reached by extreme slowdowns, where the alternative is a cursor that
 * takes ten seconds to arrive.
 */
const MAX_CURSOR_STEPS = 120;

/**
 * How much faster a diagram's cursor moves than a sketch's, when it has time.
 *
 * A sketch is a handful of stops close together, so the deliberately unhurried
 * pace — about the speed of a hand dragging a pointer across a board — reads as
 * care. A diagram has a stop for every box and every arrow, and that pace spends
 * its time crossing between them.
 */
const DIAGRAM_PACE = 2.5;

/**
 * The fastest any cursor may move, in scene units a second.
 *
 * The hand pace is 650 and the old "too fast" setting was 3500, which read as a
 * teleport with a trail. This sits between them: about four cadence ticks to
 * cross a frame, so a hop is still a move you can follow rather than a blink.
 * Anything faster than this is not a concession worth making — coarser stops are
 * more honest than a cursor nobody can track.
 *
 * A diagram reaches it sooner because it has a stop for every box. A sketch
 * reaches it only when its wave would otherwise run past the ceiling: a table is
 * a dozen long hops across the view, which at the hand pace is most of five
 * seconds on its own.
 */
const MAX_CURSOR_SPEED = 2_600;

/**
 * The longest a drawing wave may take, in milliseconds.
 *
 * A person watching an agent draw is deciding, the whole time, whether it
 * understood them — and that decision does not survive a long wait. Five seconds
 * is the ceiling, so the wave is paced against it rather than against a fixed
 * speed: a small diagram keeps the unhurried pace, a large one moves faster, and
 * one too large to fit even at full speed rests less at each stop.
 *
 * The clock covers the whole wave: the region's stagger, every hop and stop, and
 * the park at the end before the cursor leaves.
 */
export const DRAW_BUDGET_MS = 5_000;

/**
 * Held back from the budget, because timers are not exact.
 *
 * A sleep of 40 ms costs about 41, and the reveal work between waypoints costs a
 * little more than that; a wave paced to the exact millisecond lands around 2%
 * over. Measured across a seventy-element region, that was 165 ms, so the margin
 * is set well above it — the ceiling is a promise, not an average.
 */
const PACING_MARGIN_MS = 400;

/** A stop is held long enough to be seen — about two reveal ticks — and no longer. */
const STOP_DWELL_MS = 90;
/** Past this, the batch is painting for longer than a stop should last. */
const MAX_STOP_DWELL_MS = 120;
/**
 * The least a stop may be held, at one reveal tick.
 *
 * Below this the browser has not handed over even the first element of a batch
 * when the cursor leaves, which is the "outran its own drawing" problem again.
 */
const MIN_STOP_DWELL_MS = 45;

/**
 * Paces a wave so that it lands inside its budget.
 *
 * Returns the speed to travel at and how long to rest at each stop. The order of
 * concessions is deliberate: first the cursor moves faster, because a longer hop
 * still shows where it went; only then does it rest less, because the rest is
 * the part a person is watching — the moment the thing they asked for appears.
 *
 * Cost is counted per hop, not as distance over speed, because a hop always
 * costs a whole cadence tick even when it is short, and twenty of those are a
 * second nobody accounted for.
 */
export function paceWave(input: {
  /** Distance of each hop, in scene units, in drawing order. */
  hops: readonly number[];
  /** How long each stop would like to rest, in milliseconds. */
  dwells: readonly number[];
  budgetMs: number;
  /** The cursor's cadence. Never scaled: a faster cursor takes bigger hops. */
  stepMs: number;
  minSpeed: number;
  maxSpeed: number;
  /** The shortest rest a stop may be cut to. */
  minDwellMs?: number;
}): { speed: number; dwells: number[] } {
  const { hops, budgetMs, stepMs, minSpeed, maxSpeed } = input;
  const rests = [...input.dwells];
  const floor = Math.max(0, input.minDwellMs ?? 0);

  const travelMs = (speed: number): number => {
    const perStep = Math.max(1, (speed * stepMs) / 1000);
    let total = 0;
    for (const hop of hops) {
      total += Math.max(1, Math.ceil(hop / perStep)) * stepMs;
    }
    return total;
  };

  const costMs = (speed: number, dwells: readonly number[]): number =>
    travelMs(speed) + dwells.reduce((total, rest) => total + rest, 0);

  if (costMs(minSpeed, rests) <= budgetMs) {
    return { speed: minSpeed, dwells: rests };
  }

  // Speed first: solve for the pace that spends the whole budget travelling, then
  // walk up from there until per-hop rounding fits.
  const rest = rests.reduce((total, dwell) => total + dwell, 0);
  const path = hops.reduce((total, hop) => total + hop, 0);
  const forTravel = Math.max(1, budgetMs - rest);

  let speed = Math.min(
    maxSpeed,
    Math.max(minSpeed, (path / forTravel) * 1000),
  );
  while (speed < maxSpeed && costMs(speed, rests) > budgetMs) {
    speed = Math.min(maxSpeed, speed * 1.15);
  }

  if (costMs(speed, rests) <= budgetMs) {
    return { speed, dwells: rests };
  }

  // Still over: the rests are what is left to give. Shrink them together, so a
  // wave that cannot fit is uniformly brisk rather than lurching between stops.
  const available = Math.max(0, budgetMs - travelMs(speed));
  const factor = rest > 0 ? Math.min(1, available / rest) : 1;

  return {
    speed,
    dwells: rests.map((dwell) =>
      Math.max(floor, Math.floor(dwell * factor)),
    ),
  };
}

export const LEAD_ROLE = "lead";

export function agentUserId(requestId: string, role: string): string {
  return `agent:${requestId}:${role}`;
}

function countDrawable(artifact: ArtifactLayout): number {
  // Counted from the layout rather than the plan, because that is what actually
  // lands on the board: a fragment is one box on screen, whatever it holds.
  if (artifact.kind === "sequence") {
    const { messages, notes, fragments } = artifact.layout;
    return messages.length + notes.length + fragments.length;
  }

  if (artifact.kind === "math") {
    // One line of working is one drawable: a caption explains the line it
    // introduces rather than counting as work of its own.
    return artifact.layout.steps.length;
  }

  // A boundary is work too: it is drawn before the boxes it holds, so a region
  // with subnets makes more stops than it has nodes and edges.
  return (
    artifact.layout.nodes.length +
    artifact.layout.edges.length +
    artifact.layout.groups.length
  );
}

/** Where a stop sits: the only thing a wave needs to pace itself. */
type Stop = { at: Point };

/**
 * The fewest milliseconds a wave can take.
 *
 * Every stop costs a whole cadence tick to reach and one reveal tick to be seen,
 * even when the hop is a unit long: a wave is paced by waypoints, not distance.
 */
function floorCostMs(
  stops: readonly Stop[],
  from: Point,
  stepMs: number,
  perStep: number,
  minDwellMs: number,
): number {
  let ms = 0;
  let at = from;

  for (const stop of stops) {
    const hop = Math.hypot(stop.at.x - at.x, stop.at.y - at.y);
    ms += Math.max(1, Math.ceil(hop / perStep)) * stepMs + minDwellMs;
    at = stop.at;
  }

  return ms;
}

/** How far the cursor travels to each stop, in drawing order. */
function hopDistances(stops: readonly Stop[], from: Point): number[] {
  const hops: number[] = [];
  let at = from;

  for (const stop of stops) {
    hops.push(Math.hypot(stop.at.x - at.x, stop.at.y - at.y));
    at = stop.at;
  }

  return hops;
}

/** Pairs neighbouring stops, for a wave with more actions than the budget has ticks. */
function pairUp<T>(
  stops: readonly T[],
  combine: (first: T, second: T) => T,
): T[] {
  const merged: T[] = [];

  for (let index = 0; index < stops.length; index += 2) {
    const first = stops[index]!;
    const second = stops[index + 1];
    merged.push(second ? combine(first, second) : first);
  }

  return merged;
}

/**
 * Pairs stops up, for a diagram with more actions than the budget has ticks.
 *
 * A block of ninety actions cannot be drawn ninety times inside five seconds
 * however fast the cursor moves. Pairs are merged rather than the tail batched,
 * so what stays granular is spread across the whole drawing instead of
 * collapsing its ending.
 */
function mergeStops(stops: readonly ArtifactStop[]): ArtifactStop[] {
  return pairUp(stops, (first, second) => ({
    // Between the two, so the cursor rests beside both rather than at one end.
    at: {
      x: (first.at.x + second.at.x) / 2,
      y: (first.at.y + second.at.y) / 2,
    },
    elements: [...first.elements, ...second.elements],
    // A merged action is as coarse as its coarser half.
    kind: first.kind === "block" || second.kind === "block" ? "block" : first.kind,
    drawables: first.drawables + second.drawables,
  }));
}

/**
 * Walks the arrows nearest-first, after the boxes are down.
 *
 * Boxes are drawn in reading order because that order is the story. Arrows are
 * not a story, they are connections, and taking the nearest one next is both what
 * a person does and a fraction of the distance: on a grid of tables, plan order
 * crosses the whole block and back for every relationship, which is most of what
 * a wave spends its time on.
 *
 * Order among arrows is free in every other sense: they are only ever drawn
 * after both boxes they join, so no arrangement can bind one to a box that is
 * not there yet.
 */
export function routeArrows(
  stops: readonly ArtifactStop[],
  from: Point,
): ArtifactStop[] {
  const ordered: ArtifactStop[] = [];
  const arrows: ArtifactStop[] = [];

  for (const stop of stops) {
    if (stop.kind === "edge") arrows.push(stop);
    else ordered.push(stop);
  }

  let at: Point = ordered.at(-1)?.at ?? from;

  while (arrows.length > 0) {
    let nearest = 0;
    let best = Number.POSITIVE_INFINITY;

    for (const [index, candidate] of arrows.entries()) {
      const distance = Math.hypot(candidate.at.x - at.x, candidate.at.y - at.y);
      if (distance < best) {
        best = distance;
        nearest = index;
      }
    }

    const [next] = arrows.splice(nearest, 1);
    ordered.push(next!);
    at = next!.at;
  }

  return ordered;
}

export type LocalOrchestratorOptions = {
  timings?: Partial<Timings>;
  /**
   * Multiplies how long a turn takes. 1 is the default; 2 is twice as slow.
   *
   * Applied to the waits and to the cursor's speed, but not to its cadence: a
   * slower turn should look smoother, not steppier.
   */
  delayScale?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * The in-process orchestrator.
 *
 * Kept behind `Orchestrator` because the next step after a fixed wave is a graph
 * that can re-plan mid-turn — a worker fails, the split was wrong, the person
 * changes their mind. That is a different data structure, not a different idea,
 * so the caller should not have to care which one it is holding.
 */
export class LocalOrchestrator implements Orchestrator {
  private readonly timings: Timings;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: LocalOrchestratorOptions = {}) {
    const scale =
      Number.isFinite(options.delayScale) && (options.delayScale ?? 0) > 0
        ? (options.delayScale as number)
        : 1;

    const merged = { ...DEFAULT_TIMINGS, ...options.timings };

    this.timings = {
      ...merged,
      staggerMs: merged.staggerMs * scale,
      // Cadence is deliberately not scaled: slower means smaller hops.
      settleMs: merged.settleMs * scale,
      cursorSpeed: merged.cursorSpeed / scale,
    };

    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  }

  async run(input: RunInput): Promise<RunResult> {
    const { board, planner, prompt, by, requestId } = input;
    const signal = input.signal ?? new AbortController().signal;
    const origin = input.origin ?? { x: 0, y: 0 };

    const supervisor: AgentNode = {
      id: agentUserId(requestId, LEAD_ROLE),
      parentId: null,
      role: LEAD_ROLE,
      state: "waiting",
      progress: { done: 0, total: 0 },
    };
    const nodes: AgentNode[] = [supervisor];
    const seated = new Set<string>();
    let elementsDrawn = 0;
    let regionsPlanned = 0;

    const publish = (state: AgentTurnState): void => {
      board.publish({
        requestId,
        by,
        state,
        // A copy per publish: the room stores the snapshot it was handed, and a
        // shared array would keep mutating after it had been sent.
        nodes: nodes.map((node) => ({ ...node, progress: { ...node.progress } })),
      });
    };

    const finish = (
      state: "done" | "failed" | "cancelled",
      reason: string | null,
    ): RunResult => {
      for (const id of seated) board.unseat(id);
      seated.clear();

      // The node vocabulary has no "cancelled": a cursor that stopped is, from
      // the board's point of view, one that did not finish.
      supervisor.state = state === "done" ? "done" : "failed";
      publish(state);

      return { state, reason, regions: regionsPlanned, elements: elementsDrawn };
    };

    try {
      // "Thinking" means waiting for a model. A plan arrives already decided, so
      // the turn goes straight to drawing: the state is not a decoration, it is
      // what the rail shows while nothing is happening yet.
      if (input.plan === undefined) publish("thinking");

      // The board as it stands, with a handle per element. Built before asking
      // so the model can name what is already there; an empty board simply
      // leaves the inventory out, which is how a drawing request stays a
      // drawing request.
      const elements = board.elements?.() ?? [];
      const candidates = editCandidates(elements, input.selection ?? []);
      const boardInventory =
        candidates.length > 0 ? inventoryText(candidates) : undefined;

      const raw =
        input.plan !== undefined
          ? input.plan
          : await planner.partition({ prompt, signal, boardInventory });
      if (signal.aborted) return finish("cancelled", "The request was cancelled.");

      const parsed = parseAgentPlan(raw);
      if (!parsed.ok) return finish("failed", parsed.error);

      if (parsed.plan.kind === "edit") {
        regionsPlanned = 1;

        const edited = await this.drawEdits({
          board,
          actions: parsed.plan.edits,
          candidates,
          elements,
          requestId,
          by,
          origin,
          viewport: input.viewport,
          signal,
          publish,
          supervisor,
          nodes,
          seated,
          onElements: (count) => {
            elementsDrawn += count;
          },
        });

        if (signal.aborted) {
          return finish("cancelled", "The request was cancelled.");
        }

        return finish(
          edited.applied > 0 ? "done" : "failed",
          edited.reason ?? (edited.applied > 0 ? null : "Nothing on the board matched that."),
        );
      }

      if (parsed.plan.kind === "sketch") {
        regionsPlanned = 1;

        const drawn = await this.drawSketch({
          board,
          sketch: parsed.plan.sketch,
          requestId,
          by,
          origin,
          viewport: input.viewport,
          signal,
          publish,
          supervisor,
          nodes,
          seated,
          onElements: (count) => {
            elementsDrawn += count;
          },
        });

        if (signal.aborted) {
          return finish("cancelled", "The request was cancelled.");
        }

        return finish(
          drawn ? "done" : "failed",
          drawn ? null : "Nothing could be drawn from that.",
        );
      }

      if (parsed.plan.kind === "scaffold") {
        regionsPlanned = 1;

        const drawn = await this.drawScaffold({
          board,
          scaffold: parsed.plan.scaffold,
          requestId,
          by,
          origin,
          signal,
          publish,
          supervisor,
          nodes,
          seated,
          onElements: (count) => {
            elementsDrawn += count;
          },
        });

        if (signal.aborted) {
          return finish("cancelled", "The request was cancelled.");
        }

        return finish(
          drawn ? "done" : "failed",
          drawn ? null : "Nothing could be drawn from that.",
        );
      }

      const { regions } = parsed.plan;
      regionsPlanned = regions.length;

      // One layout per region, carrying its kind. A calculation is packed by
      // size beside a flowchart and drawn by its own builder: packing only ever
      // asks a layout how big it is.
      const artifacts: ArtifactLayout[] = regions.map((region): ArtifactLayout => {
        if (region.kind === "sequence") {
          return { kind: "sequence", layout: layoutSequence(region.plan) };
        }
        if (region.kind === "math") {
          return { kind: "math", layout: layoutMath(region.plan) };
        }
        return { kind: "diagram", layout: layoutPlan(region.plan) };
      });
      const packed = packArtifacts(
        artifacts.map((artifact) => artifact.layout),
        { maxWidth: this.timings.packWidth },
      );

      // The frames go where the asker is looking unless something is already
      // there. Read the board again rather than the inventory above: people keep
      // drawing while a model thinks, and the reservation must clear what is on
      // the board now.
      const placement = clearPlacement({
        at: origin,
        size: { width: packed.width, height: packed.height },
        elements: board.elements?.() ?? elements,
      });

      for (const [index, region] of regions.entries()) {
        nodes.push({
          id: agentUserId(requestId, region.role),
          parentId: supervisor.id,
          role: region.role,
          state: "waiting",
          progress: { done: 0, total: countDrawable(artifacts[index]!) },
        });
      }
      supervisor.progress = { done: 0, total: regions.length };
      publish("partitioning");

      const centre = {
        x: placement.x + packed.width / 2,
        y: placement.y + packed.height / 2,
      };

      const lead = agentUserId(requestId, LEAD_ROLE);
      board.seat({
        id: lead,
        userId: lead,
        name: LEAD_ROLE,
        at: centre,
        // A supervisor holds the frame it is carving regions with.
        tool: "frame",
      });
      seated.add(lead);

      // Frames first, in one batch. The frame is the reservation: it tells a
      // person where the agents are about to work before anything lands there.
      const frames: SceneElement[] = [];
      for (const [index, placed] of packed.artifacts.entries()) {
        const region = regions[index]!;
        frames.push(
          ...buildArtifact(artifacts[index]!, {
            requestId,
            workerId: region.role,
            regionId: region.role,
            by,
            originX: placement.x + placed.x,
            originY: placement.y + placed.y,
            part: "frame",
            now: this.now(),
          }),
        );
      }
      board.add(frames, lead);

      publish("drawing");

      const outcomes = await Promise.all(
        regions.map((region, index) => {
          const placed = packed.artifacts[index]!;

          return this.drawRegion({
            board,
            region,
            artifact: artifacts[index]!,
            at: { x: placed.x, y: placed.y },
            index,
            requestId,
            by,
            origin: placement,
            centre,
            signal,
            seated,
            nodes,
            supervisor,
            publish,
            onDrawn: (count) => {
              elementsDrawn += count;
            },
          });
        }),
      );

      if (signal.aborted) return finish("cancelled", "The request was cancelled.");

      const failed = outcomes.filter((outcome) => outcome === "failed").length;
      if (failed === outcomes.length) {
        return finish("failed", "None of the regions could be drawn.");
      }

      return finish(
        "done",
        failed > 0 ? `${failed} of ${outcomes.length} regions could not be drawn.` : null,
      );
    } catch (error) {
      return finish("failed", error instanceof Error ? error.message : String(error));
    }
  }

  /**
   * Draws a sketch: one worker, one primitive at a time.
   *
   * A diagram is handed over as a region's worth of elements; a drawing is not,
   * because the point of a drawing is that you watch it being made. So the
   * cursor travels to each action and that action's elements land there, in
   * order, at the pace a hand would move — the same wave a diagram gets, applied
   * to a picture instead of a graph.
   */
  private async drawSketch(args: {
    board: AgentBoard;
    sketch: Sketch;
    requestId: string;
    by: string;
    origin: Point;
    viewport?: SketchViewport | null;
    signal: AbortSignal;
    publish: (state: AgentTurnState) => void;
    supervisor: AgentNode;
    nodes: AgentNode[];
    seated: Set<string>;
    onElements: (count: number) => void;
  }): Promise<boolean> {
    const {
      board,
      sketch,
      requestId,
      by,
      origin,
      viewport,
      signal,
      publish,
      supervisor,
      nodes,
      seated,
      onElements,
    } = args;

    const now = this.now();
    const asked = resolveSketch(sketch, {
      requestId,
      by,
      origin,
      viewport: viewport ?? null,
      now,
    });

    // A sketch is anchored to the asker's view, not to the origin: "centre" and
    // "large" are fractions of what they can see. So it is placed by moving the
    // view as much as the drawing — shifting only the origin would leave every
    // anchor where it was. Re-resolving at the moved view keeps the drawing
    // identical, just somewhere it does not cover anything.
    const spot = clearPlacement({
      at: asked.bounds,
      size: asked.bounds,
      elements: board.elements?.() ?? [],
    });
    const dx = spot.x - asked.bounds.x;
    const dy = spot.y - asked.bounds.y;

    const resolved =
      dx === 0 && dy === 0
        ? asked
        : resolveSketch(sketch, {
            requestId,
            by,
            origin: { x: origin.x + dx, y: origin.y + dy },
            viewport: viewport
              ? { ...viewport, x: viewport.x + dx, y: viewport.y + dy }
              : null,
            now,
          });

    if (resolved.stops.length === 0) return false;

    const total = resolved.stops.length;
    supervisor.progress = { done: 0, total };

    // `sketch` is the worker's id and provenance key; `drawing` is what the
    // cursor is called, because a label should say what the agent is doing.
    const worker: AgentNode = {
      id: agentUserId(requestId, "sketch"),
      parentId: supervisor.id,
      role: "sketch",
      state: "drawing",
      progress: { done: 0, total },
    };
    nodes.push(worker);

    const centre = {
      x: resolved.bounds.x + resolved.bounds.width / 2,
      y: resolved.bounds.y + resolved.bounds.height / 2,
    };

    // The supervisor holds the frame's corner, never its middle. Parked on the
    // centre it sits exactly where the worker starts — and on top of a table's
    // middle rows — so the two cursors read as one cursor that is not moving.
    const corner = {
      x: resolved.bounds.x - 16,
      y: resolved.bounds.y - 16,
    };

    const lead = agentUserId(requestId, LEAD_ROLE);
    board.seat({
      id: lead,
      userId: lead,
      name: LEAD_ROLE,
      at: corner,
      tool: "frame",
    });
    seated.add(lead);

    board.add(
      [
        sketchFrame(resolved.bounds, {
          requestId,
          by,
          title: sketch.title,
          now: this.now(),
        }),
      ],
      lead,
    );
    publish("drawing");

    board.seat({
      id: worker.id,
      userId: worker.id,
      name: "drawing",
      at: centre,
      tool: "rectangle",
    });
    seated.add(worker.id);

    // A plot is an image, so its curve goes in before anything that points at
    // it: an element that arrives ahead of its file is a box until the bytes
    // catch up, and on a slow room that can be a visible one.
    if (resolved.files.length > 0) board.addFiles?.(resolved.files, worker.id);

    let cursor = centre;

    // The beat between actions is what stops a drawing landing as one blob — and
    // it is never shorter than the batch takes to appear. The browser spreads a
    // batch over a shared window, so a cursor that leaves sooner is a cursor
    // that outran its own drawing.
    const beatFor = (count: number): number =>
      Math.max(
        revealDurationMs(count),
        Math.min(this.timings.settleMs / 2, Math.round(2_000 / total)),
      );

    // A sketch is paced against the same ceiling as a diagram, because it has the
    // same failure: a table is a dozen long hops across the view, and at the hand
    // pace the travel alone is most of five seconds. Under budget the beat above
    // sets the read; over it the cursor first moves faster, then rests less.
    const budget = Math.max(
      1,
      DRAW_BUDGET_MS - PACING_MARGIN_MS - this.timings.settleMs,
    );
    const stepMs = this.timings.cursorStepMs;
    const perStep = Math.max(1, (MAX_CURSOR_SPEED * stepMs) / 1000);

    // Each stop carries how many actions it completes, so a merged batch still
    // counts as the actions it took. Coarsening is the last concession: a table's
    // row halves are worth walking while there is time for them.
    let stops = resolved.stops.map((stop) => ({ ...stop, actions: 1 }));

    while (
      stops.length > 1 &&
      floorCostMs(stops, centre, stepMs, perStep, MIN_STOP_DWELL_MS) > budget
    ) {
      stops = pairUp(stops, (first, second) => ({
        at: {
          x: (first.at.x + second.at.x) / 2,
          y: (first.at.y + second.at.y) / 2,
        },
        elements: [...first.elements, ...second.elements],
        actions: first.actions + second.actions,
      }));
    }

    const pace = paceWave({
      hops: hopDistances(stops, centre),
      dwells: stops.map((stop) => beatFor(stop.elements.length)),
      budgetMs: budget,
      stepMs,
      minSpeed: this.timings.cursorSpeed,
      maxSpeed: MAX_CURSOR_SPEED,
      minDwellMs: MIN_STOP_DWELL_MS,
    });

    let completed = 0;

    for (const [index, stop] of stops.entries()) {
      if (signal.aborted) break;

      await this.travel(board, worker.id, cursor, stop.at, signal, pace.speed);
      if (signal.aborted) break;
      cursor = stop.at;

      board.add(stop.elements, worker.id);
      onElements(stop.elements.length);

      completed += stop.actions;
      worker.progress = { done: Math.min(completed, total), total };
      supervisor.progress = { done: Math.min(completed, total), total };
      publish("drawing");

      // A beat between actions, so a drawing does not land as one blob.
      await this.sleep(pace.dwells[index] ?? 0);
    }

    await this.sleep(this.timings.settleMs);
    board.unseat(worker.id);
    seated.delete(worker.id);
    worker.state = signal.aborted ? "failed" : "done";

    return true;
  }

  /**
   * Draws a planning scaffold: a frame, then the boxes to think in.
   *
   * Deterministic, and that is the point. Nothing here waits for a model, so an
   * empty retro is a few hundred milliseconds of drawing rather than a round
   * trip — which is what makes a template usable at all. The content, when there
   * is any, arrives through the same stops a sketch uses: a column lands, then
   * its notes one at a time, so a person watches their board being built.
   *
   * Placement works the way a sketch's does, and for the same reason: the picture
   * is drawn where the person is looking, and moved off anything already there.
   * Scaffold geometry depends only on its own content, so re-resolving at the
   * moved origin reproduces the same picture somewhere else.
   */
  private async drawScaffold(args: {
    board: AgentBoard;
    scaffold: ScaffoldPlan;
    requestId: string;
    by: string;
    origin: Point;
    signal: AbortSignal;
    publish: (state: AgentTurnState) => void;
    supervisor: AgentNode;
    nodes: AgentNode[];
    seated: Set<string>;
    onElements: (count: number) => void;
  }): Promise<boolean> {
    const {
      board,
      scaffold,
      requestId,
      by,
      origin,
      signal,
      publish,
      supervisor,
      nodes,
      seated,
      onElements,
    } = args;

    const now = this.now();
    const options = { requestId, by, workerId: SCAFFOLD_WORKER, now };

    const asked = resolveScaffold(scaffold, { ...options, origin });
    if (asked.stops.length === 0) return false;

    const spot = clearPlacement({
      at: asked.bounds,
      size: asked.bounds,
      elements: board.elements?.() ?? [],
    });
    const dx = spot.x - asked.bounds.x;
    const dy = spot.y - asked.bounds.y;

    const resolved =
      dx === 0 && dy === 0
        ? asked
        : resolveScaffold(scaffold, {
            ...options,
            origin: { x: origin.x + dx, y: origin.y + dy },
          });

    const total = resolved.stops.reduce((sum, stop) => sum + stop.drawables, 0);
    supervisor.progress = { done: 0, total };

    const worker: AgentNode = {
      id: agentUserId(requestId, SCAFFOLD_WORKER),
      parentId: supervisor.id,
      role: SCAFFOLD_WORKER,
      state: "drawing",
      progress: { done: 0, total },
    };
    nodes.push(worker);

    const centre = {
      x: resolved.bounds.x + resolved.bounds.width / 2,
      y: resolved.bounds.y + resolved.bounds.height / 2,
    };

    // The supervisor holds a corner rather than the middle, so the two cursors do
    // not read as one cursor that is not moving.
    const corner = {
      x: resolved.bounds.x - 16,
      y: resolved.bounds.y - 16,
    };

    const lead = agentUserId(requestId, LEAD_ROLE);
    board.seat({
      id: lead,
      userId: lead,
      name: LEAD_ROLE,
      at: corner,
      tool: "frame",
    });
    seated.add(lead);

    board.add(
      [
        sketchFrame(resolved.bounds, {
          requestId,
          by,
          title: scaffoldTitle(scaffold),
          workerId: SCAFFOLD_WORKER,
          now: this.now(),
        }),
      ],
      lead,
    );
    publish("drawing");

    board.seat({
      id: worker.id,
      userId: worker.id,
      name: "laying out",
      at: centre,
      tool: "rectangle",
    });
    seated.add(worker.id);

    let cursor = centre;

    // Same beat as a sketch: a column and the notes in it must not land as one
    // blob, and the cursor must not leave before its batch has appeared.
    const beatFor = (count: number): number =>
      Math.max(
        revealDurationMs(count),
        Math.min(this.timings.settleMs / 2, Math.round(2_000 / resolved.stops.length)),
      );

    const budget = Math.max(
      1,
      DRAW_BUDGET_MS - PACING_MARGIN_MS - this.timings.settleMs,
    );
    const stepMs = this.timings.cursorStepMs;
    const perStep = Math.max(1, (MAX_CURSOR_SPEED * stepMs) / 1000);

    // A full board has a stop for every note, which can outrun the budget on
    // waypoints alone. Notes are paired until the wave fits: a coarser walk beats
    // a cursor nobody can follow, and it is the only concession that also makes
    // the wave faster.
    let stops = resolved.stops.map((stop) => ({ ...stop }));

    while (
      stops.length > 1 &&
      floorCostMs(stops, centre, stepMs, perStep, MIN_STOP_DWELL_MS) > budget
    ) {
      stops = pairUp(stops, (first, second) => ({
        at: {
          x: (first.at.x + second.at.x) / 2,
          y: (first.at.y + second.at.y) / 2,
        },
        elements: [...first.elements, ...second.elements],
        drawables: first.drawables + second.drawables,
      }));
    }

    const pace = paceWave({
      hops: hopDistances(stops, centre),
      dwells: stops.map((stop) => beatFor(stop.elements.length)),
      budgetMs: budget,
      stepMs,
      minSpeed: this.timings.cursorSpeed,
      maxSpeed: MAX_CURSOR_SPEED,
      minDwellMs: MIN_STOP_DWELL_MS,
    });

    let completed = 0;

    for (const [index, stop] of stops.entries()) {
      if (signal.aborted) break;

      await this.travel(board, worker.id, cursor, stop.at, signal, pace.speed);
      if (signal.aborted) break;
      cursor = stop.at;

      board.add(stop.elements, worker.id);
      onElements(stop.elements.length);

      completed += stop.drawables;
      worker.progress = { done: Math.min(completed, total), total };
      supervisor.progress = { done: Math.min(completed, total), total };
      publish("drawing");

      await this.sleep(pace.dwells[index] ?? 0);
    }

    await this.sleep(this.timings.settleMs);
    board.unseat(worker.id);
    seated.delete(worker.id);
    worker.state = signal.aborted ? "failed" : "done";

    return true;
  }

  /**
   * Changes what is already on the board: one worker, one target at a time.
   *
   * An edit reserves nothing, so the supervisor never appears — there is no frame
   * for it to hold. A single cursor travels to each target and the newer version
   * of that element lands under it, which is what makes a revision readable as a
   * revision rather than as a new drawing appearing on top of the old one.
   */
  private async drawEdits(args: {
    board: AgentBoard;
    actions: readonly EditAction[];
    candidates: readonly EditCandidate[];
    elements: readonly SceneElement[];
    requestId: string;
    by: string;
    origin: Point;
    viewport?: SketchViewport | null;
    signal: AbortSignal;
    publish: (state: AgentTurnState) => void;
    supervisor: AgentNode;
    nodes: AgentNode[];
    seated: Set<string>;
    onElements: (count: number) => void;
  }): Promise<{ applied: number; reason: string | null }> {
    const {
      board,
      actions,
      candidates,
      elements,
      requestId,
      by,
      origin,
      viewport,
      signal,
      publish,
      supervisor,
      nodes,
      seated,
      onElements,
    } = args;

    const resolved = resolveEdits(actions, {
      candidates,
      elements,
      requestId,
      by,
      origin,
      viewport: viewport ?? null,
      now: this.now(),
    });

    // Nothing could be found to change. Say which handles failed: "e7: no such
    // element" tells the person the model misread the board, which is a
    // different problem from the agent being broken.
    if (resolved.stops.length === 0) {
      return {
        applied: 0,
        reason:
          resolved.skipped.length > 0
            ? resolved.skipped.join("; ")
            : "Nothing on the board matched that.",
      };
    }

    const total = resolved.stops.length;
    supervisor.progress = { done: 0, total };

    const worker: AgentNode = {
      id: agentUserId(requestId, "editing"),
      parentId: supervisor.id,
      role: "editing",
      state: "drawing",
      progress: { done: 0, total },
    };
    nodes.push(worker);

    const first = resolved.stops[0]!.at;

    // Plain pointer, not a shape tool: an edit is a hand reaching for something
    // that is already there, not a hand about to draw something new.
    board.seat({
      id: worker.id,
      userId: worker.id,
      name: "editing",
      at: first,
      tool: "selection",
    });
    seated.add(worker.id);
    publish("drawing");

    let cursor = first;
    let applied = 0;

    // An edit is a wave too: up to thirty targets, each resting half a settle, is
    // a quarter of a minute. The same ceiling applies, and the same order of
    // concessions — faster, then a shorter rest, then two changes in one batch.
    const budget = Math.max(
      1,
      DRAW_BUDGET_MS - PACING_MARGIN_MS - this.timings.settleMs,
    );
    const stepMs = this.timings.cursorStepMs;
    const perStep = Math.max(1, (MAX_CURSOR_SPEED * stepMs) / 1000);

    let stops = resolved.stops.map((stop) => ({ ...stop, actions: 1 }));

    while (
      stops.length > 1 &&
      floorCostMs(stops, first, stepMs, perStep, MIN_STOP_DWELL_MS) > budget
    ) {
      stops = pairUp(stops, (one, two) => ({
        at: { x: (one.at.x + two.at.x) / 2, y: (one.at.y + two.at.y) / 2 },
        elements: [...one.elements, ...two.elements],
        actions: one.actions + two.actions,
      }));
    }

    const pace = paceWave({
      hops: hopDistances(stops, first),
      dwells: stops.map(() => Math.max(90, this.timings.settleMs / 2)),
      budgetMs: budget,
      stepMs,
      minSpeed: this.timings.cursorSpeed,
      maxSpeed: MAX_CURSOR_SPEED,
      minDwellMs: MIN_STOP_DWELL_MS,
    });

    let completed = 0;

    for (const [index, stop] of stops.entries()) {
      if (signal.aborted) break;

      await this.travel(board, worker.id, cursor, stop.at, signal, pace.speed);
      if (signal.aborted) break;
      cursor = stop.at;

      board.add(stop.elements, worker.id);
      applied += stop.elements.length;
      onElements(stop.elements.length);

      completed += stop.actions;
      worker.progress = { done: Math.min(completed, total), total };
      supervisor.progress = { done: Math.min(completed, total), total };
      publish("drawing");

      await this.sleep(pace.dwells[index] ?? 0);
    }

    await this.sleep(this.timings.settleMs);
    board.unseat(worker.id);
    seated.delete(worker.id);
    worker.state = signal.aborted ? "failed" : "done";

    return {
      applied,
      // A partial edit is still a success, but the person should know that not
      // everything they asked for landed.
      reason:
        resolved.skipped.length > 0 ? resolved.skipped.join("; ") : null,
    };
  }

  /**
   * One worker: sit down at its frame, draw it a stop at a time, then leave.
   *
   * A region used to land as one batch, which reads as a paste: the cursor moved
   * once to the middle of an empty frame and then sat there while the whole
   * picture appeared between two frames. A diagram is built in the order it is
   * read — heading, box, arrow — so the cursor walks that order and each stop
   * lands under it, the same wave a sketch gets, applied to a graph.
   */
  private async drawRegion(args: {
    board: AgentBoard;
    region: RegionPlan;
    artifact: ArtifactLayout;
    /**
     * Where the artifact sits inside the packed area.
     *
     * Kept beside the artifact rather than inside it: the builder needs the
     * layout, the cursor needs the position, and only the supervisor's pack
     * knows both.
     */
    at: Point;
    index: number;
    requestId: string;
    by: string;
    origin: Point;
    centre: Point;
    signal: AbortSignal;
    seated: Set<string>;
    nodes: AgentNode[];
    supervisor: AgentNode;
    publish: (state: AgentTurnState) => void;
    onDrawn: (count: number) => void;
  }): Promise<"done" | "failed" | "cancelled"> {
    const {
      board,
      region,
      artifact,
      at,
      index,
      requestId,
      by,
      origin,
      centre,
      signal,
      seated,
      nodes,
      supervisor,
      publish,
    } = args;

    await this.sleep(this.timings.staggerMs * index);
    if (signal.aborted) return "cancelled";

    const node = nodes.find((entry) => entry.role === region.role);
    if (!node) return "failed";

    node.state = "drawing";
    publish("drawing");

    const id = agentUserId(requestId, region.role);
    const topLeft = { x: origin.x + at.x, y: origin.y + at.y };

    // Workers emerge from the supervisor rather than materialising at their
    // frame, which is what makes the turn read as one agent directing others.
    board.seat({
      id,
      userId: id,
      name: region.role,
      at: centre,
      tool: "rectangle",
    });
    seated.add(id);

    const total = countDrawable(artifact);

    let cursor = centre;
    let drawn = 0;
    let completed = 0;

    try {
      const build = {
        requestId,
        workerId: region.role,
        regionId: region.role,
        by,
        originX: topLeft.x,
        originY: topLeft.y,
        part: "contents" as const,
        now: this.now(),
      };

      // A calculation's lines are images, so their bytes go in first: an element
      // that points at a file the room does not hold is a box with nothing in it
      // until the file catches up.
      const files = artifactFiles(artifact, build);
      if (files.length > 0) board.addFiles?.(files, id);

      let stops = routeArrows(artifactStops(artifact, build), centre);

      node.progress = { done: 0, total };

      // What is left of the turn's budget once the region's stagger has already
      // been spent and the park at the end is accounted for.
      const budget = Math.max(
        1,
        DRAW_BUDGET_MS -
          PACING_MARGIN_MS -
          this.timings.settleMs -
          this.timings.staggerMs * index,
      );

      // Every stop costs at least one cadence tick to reach and one reveal tick
      // to be seen. When that floor alone is over budget, actions are taken
      // together until it fits: a coarser drawing beats a cursor nobody can
      // follow, and this is the only concession that also makes the wave *faster*
      // without making the motion harder to read.
      const stepMs = this.timings.cursorStepMs;
      const perStep = Math.max(1, (MAX_CURSOR_SPEED * stepMs) / 1000);

      while (
        stops.length > 1 &&
        floorCostMs(stops, centre, stepMs, perStep, MIN_STOP_DWELL_MS) > budget
      ) {
        stops = mergeStops(stops);
      }

      const hops = hopDistances(stops, centre);

      // A stop rests long enough for its batch to start appearing, and no longer
      // than a reader can wait at each one; `paceWave` then speeds the walk up
      // and shortens the rests if the wave would otherwise run past the budget.
      const pace = paceWave({
        hops,
        dwells: stops.map((stop) =>
          Math.min(
            MAX_STOP_DWELL_MS,
            Math.max(STOP_DWELL_MS, revealDurationMs(stop.elements.length)),
          ),
        ),
        budgetMs: budget,
        stepMs,
        minSpeed: this.timings.cursorSpeed * DIAGRAM_PACE,
        maxSpeed: MAX_CURSOR_SPEED,
        minDwellMs: MIN_STOP_DWELL_MS,
      });

      for (const [position, stop] of stops.entries()) {
        if (signal.aborted) break;

        await this.travel(board, id, cursor, stop.at, signal, pace.speed);
        if (signal.aborted) break;
        cursor = stop.at;

        board.add(stop.elements, id);
        drawn += stop.elements.length;
        args.onDrawn(stop.elements.length);

        completed += stop.drawables;
        node.progress = { done: Math.min(completed, total), total };
        publish("drawing");

        await this.sleep(pace.dwells[position] ?? 0);
      }

      node.state = signal.aborted ? "failed" : "done";
      if (signal.aborted) return "cancelled";

      supervisor.progress = {
        done: supervisor.progress.done + 1,
        total: supervisor.progress.total,
      };
      publish("drawing");
    } catch {
      node.state = "failed";
      // Whatever landed before the failure stays: a half-drawn region is still
      // work the person can use, and the worker that failed is still identified.
      if (drawn === 0) {
        this.releaseFrame({ board, region, artifact, at, requestId, by, origin });
      }
      publish("drawing");
      return "failed";
    } finally {
      // A cancelled turn takes its cursor with it: the park is a beat of
      // personality, and nobody is watching for it any more.
      if (!signal.aborted) await this.sleep(this.timings.settleMs);
      board.unseat(id);
      seated.delete(id);
    }

    return "done";
  }

  private async travel(
    board: AgentBoard,
    id: string,
    from: Point,
    to: Point,
    signal: AbortSignal,
    /**
     * Units per second, when this journey is not the usual one.
     *
     * Only the cadence is a constant: a cursor that moves faster takes bigger
     * hops at the same rate, never the same hops further apart, because the
     * canvas draws whatever it last heard.
     */
    speed: number = this.timings.cursorSpeed,
  ): Promise<void> {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const distance = Math.hypot(dx, dy);
    const stepDistance = Math.max(
      1,
      (speed * this.timings.cursorStepMs) / 1000,
    );
    const steps = Math.min(
      MAX_CURSOR_STEPS,
      Math.max(1, Math.ceil(distance / stepDistance)),
    );

    for (let step = 1; step <= steps; step++) {
      if (signal.aborted) return;
      await this.sleep(this.timings.cursorStepMs);
      if (signal.aborted) return;

      const ratio = step / steps;
      board.move(id, { x: from.x + dx * ratio, y: from.y + dy * ratio });
    }
  }

  /**
   * Takes back the frame of a region that could not be drawn.
   *
   * The tombstone is the frame rebuilt with the same deterministic id, so there
   * is no lookup and no chance of deleting someone else's element.
   */
  private releaseFrame(args: {
    board: AgentBoard;
    region: RegionPlan;
    artifact: ArtifactLayout;
    at: Point;
    requestId: string;
    by: string;
    origin: Point;
  }): void {
    try {
      const [frame] = buildArtifact(args.artifact, {
        requestId: args.requestId,
        workerId: args.region.role,
        regionId: args.region.role,
        by: args.by,
        originX: args.origin.x + args.at.x,
        originY: args.origin.y + args.at.y,
        part: "frame",
        now: this.now(),
      });
      if (!frame) return;

      args.board.add(
        [
          {
            ...frame,
            isDeleted: true,
            version: (frame.version as number) + 1,
            versionNonce: (frame.versionNonce as number) + 1,
          },
        ],
        agentUserId(args.requestId, args.region.role),
      );
    } catch {
      // Releasing is best-effort: a frame left behind is untidy, not unsafe, and
      // must not mask the failure that caused it.
    }
  }
}

/**
 * Wires an orchestrator to a live room.
 *
 * The only place that knows an agent is a `Member` with a no-op socket. That is
 * deliberate: an agent is not a client, and giving it a socket would mean
 * inventing a connection that does not exist.
 */
export function roomBoard(room: Room): AgentBoard {
  // The tool a cursor wears for the whole turn, so a move does not have to
  // repeat it: `AgentBoard.move` is called dozens of times per agent.
  const tools = new Map<string, PointerTool>();

  return {
    seat({ id, userId, name, at, tool }) {
      const joinedAt = Date.now();
      if (tool) tools.set(id, tool);

      const pointer: PointerPosition = {
        x: at.x,
        y: at.y,
        ...(tool ? { tool } : {}),
      };

      room.addMember({
        socketId: id,
        userId,
        name,
        joinedAt,
        kind: "agent",
        presence: { pointer, button: "up", selectedElementIds: [] },
        send: () => {},
        close: () => {},
      });
      room.broadcast({
        t: "peer-joined",
        peer: { userId, name, joinedAt, kind: "agent" },
        socketId: id,
      });

      // A seat is also a first waypoint. `addMember` writes the snapshot for a
      // late joiner but tells nobody already here, so without this the room
      // learns that a peer arrived and nothing about where it is — and a
      // supervisor, which never travels, would stay invisible for the whole turn.
      // Peer first, then position, so no client holds a pointer from somebody it
      // has not been told about.
      room.moveCursor(id, pointer);
    },

    move(id, at) {
      const tool = tools.get(id);
      room.moveCursor(id, at ? { ...at, ...(tool ? { tool } : {}) } : null);
    },

    unseat(id) {
      tools.delete(id);
      const left = room.removeMember(id);
      if (!left) return;
      room.broadcast({
        t: "peer-left",
        userId: left.userId,
        socketId: left.socketId,
      });
    },

    add(elements, from) {
      const { accepted } = room.applyElements(elements);
      if (accepted.length === 0) return;
      // `agent` is what lets a client draw the batch in rather than paste it;
      // the id alone cannot say so, because guests choose their own ids.
      room.broadcast({ t: "elements", elements: accepted, from, agent: true });
    },

    addFiles(files, from) {
      // `registerFiles` drops a file that does not fit the board's ceiling and
      // returns what it kept. Refusing to broadcast an empty list matters: a
      // client sent an empty batch would re-read a file list that has not
      // changed. The room persists what it takes, and only then does the element
      // that points at it go out, so no client ever paints a box it cannot fill.
      const { accepted } = room.registerFiles(files);
      if (accepted.length === 0) return;
      room.broadcast({ t: "files", files: accepted, from });
    },

    publish(turn) {
      room.setAgentTurn(turn);
    },

    elements() {
      // Live, not a snapshot: an edit turn must see what the people in the room
      // have drawn since it was asked, not what was there when the room loaded.
      return room.elementList;
    },
  };
}
