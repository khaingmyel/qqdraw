/**
 * The geometry and pacing of an agent turn: where a drawing may sit on a
 * crowded board, and how a cursor travels across it inside the time budget.
 *
 * Pure and deterministic — no board, no model, no clock it does not take as
 * an argument — so the orchestrator can be reasoned about (and tested)
 * without a WebSocket or a room.
 */
import type { ArtifactLayout, ArtifactStop } from "./build.ts";
import type { SketchViewport } from "./sketch.ts";
import type {
  AgentTurn,
  PointerTool,
  SceneElement,
  SceneFile,
} from "@qqdraw/shared";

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
export function rightEdgeOf(elements: readonly SceneElement[]): number {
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
export type Box = { x: number; y: number; width: number; height: number };

/**
 * Every live element's box.
 *
 * A tombstone holds no space: an undone turn gave that ground back, and the next
 * ask should be free to use it. An element without a real box is skipped rather
 * than treated as a point at the origin, which would push every drawing away
 * from (0, 0) for no visible reason — but an extent is never less than one unit,
 * because a vertical arrow is a thing in the way with a zero-width box.
 */
export function occupiedBoxes(elements: readonly SceneElement[]): Box[] {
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
export function crowds(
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
export const DEFAULT_TIMINGS: Timings = {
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
export const MAX_CURSOR_STEPS = 120;

/**
 * How much faster a diagram's cursor moves than a sketch's, when it has time.
 *
 * A sketch is a handful of stops close together, so the deliberately unhurried
 * pace — about the speed of a hand dragging a pointer across a board — reads as
 * care. A diagram has a stop for every box and every arrow, and that pace spends
 * its time crossing between them.
 */
export const DIAGRAM_PACE = 2.5;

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
export const MAX_CURSOR_SPEED = 2_600;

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
export const PACING_MARGIN_MS = 400;

/** A stop is held long enough to be seen — about two reveal ticks — and no longer. */
export const STOP_DWELL_MS = 90;
/** Past this, the batch is painting for longer than a stop should last. */
export const MAX_STOP_DWELL_MS = 120;
/**
 * The least a stop may be held, at one reveal tick.
 *
 * Below this the browser has not handed over even the first element of a batch
 * when the cursor leaves, which is the "outran its own drawing" problem again.
 */
export const MIN_STOP_DWELL_MS = 45;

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

export function countDrawable(artifact: ArtifactLayout): number {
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
export type Stop = { at: Point };

/**
 * The fewest milliseconds a wave can take.
 *
 * Every stop costs a whole cadence tick to reach and one reveal tick to be seen,
 * even when the hop is a unit long: a wave is paced by waypoints, not distance.
 */
export function floorCostMs(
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
export function hopDistances(stops: readonly Stop[], from: Point): number[] {
  const hops: number[] = [];
  let at = from;

  for (const stop of stops) {
    hops.push(Math.hypot(stop.at.x - at.x, stop.at.y - at.y));
    at = stop.at;
  }

  return hops;
}

/** Pairs neighbouring stops, for a wave with more actions than the budget has ticks. */
export function pairUp<T>(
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
export function mergeStops(stops: readonly ArtifactStop[]): ArtifactStop[] {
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
