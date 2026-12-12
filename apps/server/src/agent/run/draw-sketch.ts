import { revealDurationMs, type AgentNode } from "@qqdraw/shared";
import { resolveSketch, sketchFrame } from "../sketch.ts";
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
import type { DrawSketchArgs, TurnContext } from "./types.ts";

/**
 * Draws a sketch: one worker, one primitive at a time.
 *
 * A diagram is handed over as a region's worth of elements; a drawing is not,
 * because the point of a drawing is that you watch it being made. So the
 * cursor travels to each action and that action's elements land there, in
 * order, at the pace a hand would move — the same wave a diagram gets, applied
 * to a picture instead of a graph.
 */
export async function drawSketch(
  ctx: TurnContext,
  args: DrawSketchArgs,
): Promise<boolean> {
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

  const now = ctx.now();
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
        now: ctx.now(),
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
      Math.min(ctx.timings.settleMs / 2, Math.round(2_000 / total)),
    );

  // A sketch is paced against the same ceiling as a diagram, because it has the
  // same failure: a table is a dozen long hops across the view, and at the hand
  // pace the travel alone is most of five seconds. Under budget the beat above
  // sets the read; over it the cursor first moves faster, then rests less.
  const budget = Math.max(
    1,
    DRAW_BUDGET_MS - PACING_MARGIN_MS - ctx.timings.settleMs,
  );
  const stepMs = ctx.timings.cursorStepMs;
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

    completed += stop.actions;
    worker.progress = { done: Math.min(completed, total), total };
    supervisor.progress = { done: Math.min(completed, total), total };
    publish("drawing");

    // A beat between actions, so a drawing does not land as one blob.
    await ctx.sleep(pace.dwells[index] ?? 0);
  }

  await ctx.sleep(ctx.timings.settleMs);
  board.unseat(worker.id);
  seated.delete(worker.id);
  worker.state = signal.aborted ? "failed" : "done";

  return true;
}
