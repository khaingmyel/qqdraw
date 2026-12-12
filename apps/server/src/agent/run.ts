import {
  revealDurationMs,
  type AgentNode,
  type AgentTurnState,
  type PointerPosition,
  type PointerTool,
  type SceneElement,
} from "@qqdraw/shared";
import {
  artifactFiles,
  artifactStops,
  buildArtifact,
  type ArtifactLayout,
} from "./build.ts";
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


import {
  agentUserId,
  clearPlacement,
  countDrawable,
  DEFAULT_TIMINGS,
  DIAGRAM_PACE,
  DRAW_BUDGET_MS,
  floorCostMs,
  hopDistances,
  LEAD_ROLE,
  MAX_CURSOR_SPEED,
  MAX_CURSOR_STEPS,
  MAX_STOP_DWELL_MS,
  mergeStops,
  MIN_STOP_DWELL_MS,
  paceWave,
  PACING_MARGIN_MS,
  pairUp,
  routeArrows,
  STOP_DWELL_MS,
  type AgentBoard,
  type LocalOrchestratorOptions,
  type Orchestrator,
  type Point,
  type RunInput,
  type RunResult,
  type Timings,
} from "./staging.ts";
export * from "./staging.ts";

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
