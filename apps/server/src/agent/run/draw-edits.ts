import type { AgentNode } from "@qqdraw/shared";
import { resolveEdits } from "../edit.ts";
import {
  agentUserId,
  DRAW_BUDGET_MS,
  floorCostMs,
  hopDistances,
  MAX_CURSOR_SPEED,
  MIN_STOP_DWELL_MS,
  paceWave,
  PACING_MARGIN_MS,
  pairUp,
} from "../staging.ts";
import { travel } from "./motion.ts";
import type { DrawEditsArgs, TurnContext } from "./types.ts";

/**
 * Changes what is already on the board: one worker, one target at a time.
 *
 * An edit reserves nothing, so the supervisor never appears — there is no frame
 * for it to hold. A single cursor travels to each target and the newer version
 * of that element lands under it, which is what makes a revision readable as a
 * revision rather than as a new drawing appearing on top of the old one.
 */
export async function drawEdits(
  ctx: TurnContext,
  args: DrawEditsArgs,
): Promise<{ applied: number; reason: string | null }> {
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
    now: ctx.now(),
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
    DRAW_BUDGET_MS - PACING_MARGIN_MS - ctx.timings.settleMs,
  );
  const stepMs = ctx.timings.cursorStepMs;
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
    dwells: stops.map(() => Math.max(90, ctx.timings.settleMs / 2)),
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
    applied += stop.elements.length;
    onElements(stop.elements.length);

    completed += stop.actions;
    worker.progress = { done: Math.min(completed, total), total };
    supervisor.progress = { done: Math.min(completed, total), total };
    publish("drawing");

    await ctx.sleep(pace.dwells[index] ?? 0);
  }

  await ctx.sleep(ctx.timings.settleMs);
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
