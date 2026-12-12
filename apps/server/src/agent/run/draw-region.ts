import { revealDurationMs } from "@qqdraw/shared";
import {
  artifactFiles,
  artifactStops,
} from "../build.ts";
import {
  agentUserId,
  countDrawable,
  DIAGRAM_PACE,
  DRAW_BUDGET_MS,
  floorCostMs,
  hopDistances,
  MAX_CURSOR_SPEED,
  MAX_STOP_DWELL_MS,
  MIN_STOP_DWELL_MS,
  mergeStops,
  paceWave,
  PACING_MARGIN_MS,
  routeArrows,
  STOP_DWELL_MS,
} from "../staging.ts";
import { releaseFrame, travel } from "./motion.ts";
import type { DrawRegionArgs, TurnContext } from "./types.ts";

/**
 * One worker: sit down at its frame, draw it a stop at a time, then leave.
 *
 * A region used to land as one batch, which reads as a paste: the cursor moved
 * once to the middle of an empty frame and then sat there while the whole
 * picture appeared between two frames. A diagram is built in the order it is
 * read — heading, box, arrow — so the cursor walks that order and each stop
 * lands under it, the same wave a sketch gets, applied to a graph.
 */
export async function drawRegion(
  ctx: TurnContext,
  args: DrawRegionArgs,
): Promise<"done" | "failed" | "cancelled"> {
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

  await ctx.sleep(ctx.timings.staggerMs * index);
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
      now: ctx.now(),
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
        ctx.timings.settleMs -
        ctx.timings.staggerMs * index,
    );

    // Every stop costs at least one cadence tick to reach and one reveal tick
    // to be seen. When that floor alone is over budget, actions are taken
    // together until it fits: a coarser drawing beats a cursor nobody can
    // follow, and this is the only concession that also makes the wave *faster*
    // without making the motion harder to read.
    const stepMs = ctx.timings.cursorStepMs;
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
      minSpeed: ctx.timings.cursorSpeed * DIAGRAM_PACE,
      maxSpeed: MAX_CURSOR_SPEED,
      minDwellMs: MIN_STOP_DWELL_MS,
    });

    for (const [position, stop] of stops.entries()) {
      if (signal.aborted) break;

      await travel(ctx, board, id, cursor, stop.at, signal, pace.speed);
      if (signal.aborted) break;
      cursor = stop.at;

      board.add(stop.elements, id);
      drawn += stop.elements.length;
      args.onDrawn(stop.elements.length);

      completed += stop.drawables;
      node.progress = { done: Math.min(completed, total), total };
      publish("drawing");

      await ctx.sleep(pace.dwells[position] ?? 0);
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
      releaseFrame(ctx, { board, region, artifact, at, requestId, by, origin });
    }
    publish("drawing");
    return "failed";
  } finally {
    // A cancelled turn takes its cursor with it: the park is a beat of
    // personality, and nobody is watching for it any more.
    if (!signal.aborted) await ctx.sleep(ctx.timings.settleMs);
    board.unseat(id);
    seated.delete(id);
  }

  return "done";
}
