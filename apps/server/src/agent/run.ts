import {
  revealDurationMs,
  type AgentNode,
  type AgentTurn,
  type AgentTurnState,
  type PointerPosition,
  type PointerTool,
  type SceneElement,
} from "@qqdraw/shared";
import { buildArtifact, type ArtifactLayout } from "./build.ts";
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
import { parseAgentPlan, type RegionPlan } from "./partition.ts";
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
 * is a cursor, a region, and one batch of elements — no worker ever touches
 * another's region, so nothing has to be locked and a failure costs one region
 * rather than the turn.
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

  return artifact.layout.nodes.length + artifact.layout.edges.length;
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
  /** Distance covered by one waypoint, derived from speed and cadence. */
  private readonly stepDistance: number;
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

    this.stepDistance = Math.max(
      1,
      (this.timings.cursorSpeed * this.timings.cursorStepMs) / 1000,
    );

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
      publish("thinking");

      // The board as it stands, with a handle per element. Built before asking
      // so the model can name what is already there; an empty board simply
      // leaves the inventory out, which is how a drawing request stays a
      // drawing request.
      const elements = board.elements?.() ?? [];
      const candidates = editCandidates(elements, input.selection ?? []);
      const boardInventory =
        candidates.length > 0 ? inventoryText(candidates) : undefined;

      const raw = await planner.partition({ prompt, signal, boardInventory });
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

      const { regions } = parsed.plan;
      regionsPlanned = regions.length;

      // One layout per region, carrying its kind. A sequence is packed by size
      // beside a flowchart and drawn by its own builder: packing only ever asks
      // a layout how big it is.
      const artifacts: ArtifactLayout[] = regions.map((region) =>
        region.kind === "sequence"
          ? { kind: "sequence", layout: layoutSequence(region.plan) }
          : { kind: "diagram", layout: layoutPlan(region.plan) },
      );
      const packed = packArtifacts(
        artifacts.map((artifact) => artifact.layout),
        { maxWidth: this.timings.packWidth },
      );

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
        x: origin.x + packed.width / 2,
        y: origin.y + packed.height / 2,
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
            originX: origin.x + placed.x,
            originY: origin.y + placed.y,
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
            origin,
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

    const resolved = resolveSketch(sketch, {
      requestId,
      by,
      origin,
      viewport: viewport ?? null,
      now: this.now(),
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

    for (const [index, stop] of resolved.stops.entries()) {
      if (signal.aborted) break;

      await this.travel(board, worker.id, cursor, stop.at, signal);
      if (signal.aborted) break;
      cursor = stop.at;

      board.add(stop.elements, worker.id);
      onElements(stop.elements.length);

      worker.progress = { done: index + 1, total };
      supervisor.progress = { done: index + 1, total };
      publish("drawing");

      // A beat between actions, so a drawing does not land as one blob.
      await this.sleep(beatFor(stop.elements.length));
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

    for (const [index, stop] of resolved.stops.entries()) {
      if (signal.aborted) break;

      await this.travel(board, worker.id, cursor, stop.at, signal);
      if (signal.aborted) break;
      cursor = stop.at;

      board.add(stop.elements, worker.id);
      applied += stop.elements.length;
      onElements(stop.elements.length);

      worker.progress = { done: index + 1, total };
      supervisor.progress = { done: index + 1, total };
      publish("drawing");

      await this.sleep(Math.max(90, this.timings.settleMs / 2));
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
   * One worker: sit down at its frame, draw it, then leave.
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

    await this.travel(
      board,
      id,
      centre,
      {
        x: topLeft.x + artifact.layout.width / 2,
        y: topLeft.y + artifact.layout.height / 2,
      },
      signal,
    );
    if (signal.aborted) return "cancelled";

    try {
      const elements = buildArtifact(artifact, {
        requestId,
        workerId: region.role,
        regionId: region.role,
        by,
        originX: topLeft.x,
        originY: topLeft.y,
        part: "contents",
        now: this.now(),
      });

      board.add(elements, id);
      args.onDrawn(elements.length);

      node.state = "done";
      node.progress = { done: node.progress.total, total: node.progress.total };
      supervisor.progress = {
        done: supervisor.progress.done + 1,
        total: supervisor.progress.total,
      };
      publish("drawing");
    } catch {
      node.state = "failed";
      this.releaseFrame({ board, region, artifact, at, requestId, by, origin });
      publish("drawing");
      return "failed";
    } finally {
      await this.sleep(this.timings.settleMs);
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
  ): Promise<void> {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const distance = Math.hypot(dx, dy);
    const steps = Math.min(
      MAX_CURSOR_STEPS,
      Math.max(1, Math.ceil(distance / this.stepDistance)),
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
