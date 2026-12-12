import { revealDurationMs, type AgentNode } from "@qqdraw/shared";
import {
  resolveScaffold,
  scaffoldTitle,
  SCAFFOLD_WORKER,
} from "../scaffold.ts";
import { sketchFrame } from "../sketch.ts";
import {
  agentUserId,
  clearPlacement,
  DRAW_BUDGET_MS,
  floorCostMs,
  hopDistances,
  LEAD_ROLE,
  MAX_CURSOR_SPEED,
  MIN_STOP_DWELL_MS,
  paceWave,
  PACING_MARGIN_MS,
  pairUp,
} from "../staging.ts";
import { travel } from "./motion.ts";
import type { DrawScaffoldArgs, TurnContext } from "./types.ts";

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
export async function drawScaffold(
  ctx: TurnContext,
  args: DrawScaffoldArgs,
): Promise<boolean> {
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

  const now = ctx.now();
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
        now: ctx.now(),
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
      Math.min(ctx.timings.settleMs / 2, Math.round(2_000 / resolved.stops.length)),
    );

  const budget = Math.max(
    1,
    DRAW_BUDGET_MS - PACING_MARGIN_MS - ctx.timings.settleMs,
  );
  const stepMs = ctx.timings.cursorStepMs;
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
    minSpeed: ctx.timings.cursorSpeed,
    maxSpeed: MAX_CURSOR_SPEED,
    minDwellMs: MIN_STOP_DWELL_MS,
  });

  let completed = 0;

  for (const [index, stop] of stops.entries()) {
    if (signal.aborted) break;

    await travel(ctx, board, worker.id, cursor, stop.at, signal, pace.speed);
    if (signal.aborted) break;
    cursor = stop.at;

    board.add(stop.elements, worker.id);
    onElements(stop.elements.length);

    completed += stop.drawables;
    worker.progress = { done: Math.min(completed, total), total };
    supervisor.progress = { done: Math.min(completed, total), total };
    publish("drawing");

    await ctx.sleep(pace.dwells[index] ?? 0);
  }

  await ctx.sleep(ctx.timings.settleMs);
  board.unseat(worker.id);
  seated.delete(worker.id);
  worker.state = signal.aborted ? "failed" : "done";

  return true;
}
