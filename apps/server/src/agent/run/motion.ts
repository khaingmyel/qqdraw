import { buildArtifact } from "../build.ts";
import {
  agentUserId,
  MAX_CURSOR_STEPS,
  type AgentBoard,
  type Point,
} from "../staging.ts";
import type { ReleaseFrameArgs, TurnContext } from "./types.ts";

/**
 * Moves a cursor from one point to another one cadence step at a time.
 *
 * The step count is derived from the speed and the cadence, so a faster cursor
 * takes bigger hops at the same rate rather than the same hops further apart.
 */
export async function travel(
  ctx: TurnContext,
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
  speed: number = ctx.timings.cursorSpeed,
): Promise<void> {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  const stepDistance = Math.max(
    1,
    (speed * ctx.timings.cursorStepMs) / 1000,
  );
  const steps = Math.min(
    MAX_CURSOR_STEPS,
    Math.max(1, Math.ceil(distance / stepDistance)),
  );

  for (let step = 1; step <= steps; step++) {
    if (signal.aborted) return;
    await ctx.sleep(ctx.timings.cursorStepMs);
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
export function releaseFrame(
  ctx: TurnContext,
  args: ReleaseFrameArgs,
): void {
  try {
    const [frame] = buildArtifact(args.artifact, {
      requestId: args.requestId,
      workerId: args.region.role,
      regionId: args.region.role,
      by: args.by,
      originX: args.origin.x + args.at.x,
      originY: args.origin.y + args.at.y,
      part: "frame",
      now: ctx.now(),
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
