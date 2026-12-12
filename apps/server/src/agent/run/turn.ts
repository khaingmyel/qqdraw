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
  type AgentNode,
  type AgentTurnState,
  type SceneElement,
} from "@qqdraw/shared";
import { buildArtifact } from "../build.ts";
import { parseAgentPlan } from "../partition.ts";
import {
  agentUserId,
  clearPlacement,
  countDrawable,
  LEAD_ROLE,
  type RunInput,
  type RunResult,
} from "../staging.ts";
import { layoutTurn } from "./artifacts.ts";
import { drawEdits } from "./draw-edits.ts";
import { drawRegion } from "./draw-region.ts";
import { drawScaffold } from "./draw-scaffold.ts";
import { drawSketch } from "./draw-sketch.ts";
import { readBoardContext } from "./prompt.ts";
import type { TurnContext } from "./types.ts";

export async function runTurn(
  ctx: TurnContext,
  input: RunInput,
): Promise<RunResult> {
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

    const { elements, candidates, boardInventory } = readBoardContext(
      board,
      input.selection,
    );

    const raw =
      input.plan !== undefined
        ? input.plan
        : await planner.partition({ prompt, signal, boardInventory });
    if (signal.aborted) return finish("cancelled", "The request was cancelled.");

    const parsed = parseAgentPlan(raw);
    if (!parsed.ok) return finish("failed", parsed.error);

    if (parsed.plan.kind === "edit") {
      regionsPlanned = 1;

      const edited = await drawEdits(ctx, {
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

      const drawn = await drawSketch(ctx, {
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

      const drawn = await drawScaffold(ctx, {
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

    const { artifacts, packed } = layoutTurn(regions, ctx.timings.packWidth);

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
          now: ctx.now(),
        }),
      );
    }
    board.add(frames, lead);

    publish("drawing");

    const outcomes = await Promise.all(
      regions.map((region, index) => {
        const placed = packed.artifacts[index]!;

        return drawRegion(ctx, {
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
