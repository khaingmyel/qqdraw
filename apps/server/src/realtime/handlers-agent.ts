import type { ClientMessage } from "@qqdraw/shared";
import { askBudget, type AskVerdict } from "../agent/budget.ts";
import { plannerFromEnv } from "../agent/planner.ts";
import { revertTurn } from "../agent/revert.ts";
import { askOrigin, LocalOrchestrator, roomBoard } from "../agent/run.ts";
import {
  aiCapabilityFor,
  askLimitFor,
  getPlatformSettings,
} from "../platform/settings.ts";
import { env } from "../env.ts";
import { type Room, roomRegistry, TURN_DEADLINE_MS } from "./rooms.ts";
import { type ActiveSession, send, turns } from "./state.ts";

type AskMessage = Extract<ClientMessage, { t: "ask" }>;
type RevertMessage = Extract<ClientMessage, { t: "revert" }>;

export async function handleAsk(
  session: ActiveSession,
  message: AskMessage,
  room: Room,
): Promise<void> {
  // An agent turn costs money and takes seconds, so it belongs to someone
  // accountable rather than to whoever happened to open the link.
  if (!session.accountId) {
    send(session, {
      t: "error",
      code: "sign-in-required",
      message: "Sign in to ask the agent",
    });
    return;
  }

  // The platform switch and the allow-list. A refusal here costs no budget
  // and starts no turn; the dashboard's toggle is the same table the dock
  // read, so the UI and this check cannot drift. The row is read once: the
  // capability and the turn budget both come from it.
  const settings = await getPlatformSettings();
  const capability = await aiCapabilityFor(session.accountId, settings);
  if (!capability.enabled) {
    send(session, {
      t: "error",
      code: "ai-disabled",
      message: "The agent is turned off on this platform",
    });
    return;
  }
  if (!capability.allowed) {
    send(session, {
      t: "error",
      code: "ai-not-allowed",
      message: "The agent is not enabled for this account",
    });
    return;
  }

  if (room.turnInFlight) {
    send(session, {
      t: "error",
      code: "agent-busy",
      message: "The agent is still drawing the last request",
    });
    return;
  }

  // Checked after the busy test so a refusal that cost nothing does not
  // spend a turn of the budget. The limit is read per ask, so a change in
  // the dashboard applies to the next turn rather than at the next deploy.
  //
  // An allow-listed account is the trusted circle and is not throttled, so
  // the budget is not consulted for it — and its asks are not recorded,
  // because a turn that was never capped must not count against a cap the
  // account could be given back the moment an administrator unlists it.
  const verdict: AskVerdict = capability.unlimitedTurns
    ? { allowed: true }
    : askBudget.take(session.accountId, askLimitFor(settings));
  if (!verdict.allowed) {
    const minutes = Math.max(1, Math.ceil(verdict.retryAfterMs / 60_000));
    send(session, {
      t: "error",
      code: "agent-rate-limited",
      message: `That is ${verdict.limit} requests this hour — try again in ${minutes} minute${minutes === 1 ? "" : "s"}`,
    });
    return;
  }

  const requestId = crypto.randomUUID();
  const controller = new AbortController();
  turns.set(session.socketId, controller);

  // A turn that cannot finish must not hold the board's one agent slot.
  // The timer stops the run, and — because a promise wedged somewhere the
  // signal cannot reach would never settle — ends the turn here as well,
  // so the rail and the next ask both move on.
  const deadline = setTimeout(() => {
    console.warn(
      `[room ${room.boardId}] turn ${requestId} passed its deadline`,
    );
    controller.abort();

    const turn = room.agentTurn;
    if (turn && turn.requestId === requestId && room.turnInFlight) {
      room.setAgentTurn({ ...turn, state: "failed" });
    }
  }, TURN_DEADLINE_MS);

  // Draw where the asker is looking, not at the scene origin: a turn that
  // lands off-screen draws without a visible cursor, and one that lands on
  // the previous turn looks like the old work moved.
  const presence = room.presenceSnapshot()[session.socketId];

  // Deliberately not awaited: a turn lasts seconds, and holding the message
  // handler open would stall this socket's presence for the whole of it.
  void new LocalOrchestrator({ delayScale: env.agentDelayScale })
    .run({
      board: roomBoard(room),
      planner: plannerFromEnv(),
      prompt: message.prompt,
      by: session.userId,
      requestId,
      origin: askOrigin({
        viewport: message.viewport,
        pointer: presence?.pointer ?? null,
        elements: room.elementList,
      }),
      // A sketch is placed against the view itself: "centre" and "large"
      // only mean something relative to what the asker can see.
      viewport: message.viewport ?? null,
      // "Make it bigger" means the thing they are holding. Presence already
      // carries their selection, so this needs no wire change.
      selection: presence?.selectedElementIds ?? [],
      // A client that already decided what to draw. Passed through as it
      // arrived: the orchestrator parses it with the same reader it uses
      // for a model's answer, so neither side is trusted more than the
      // other.
      plan: message.plan,
      signal: controller.signal,
    })
    .catch((error) => {
      console.error(`[room ${room.boardId}] agent turn failed`, error);
    })
    .finally(() => {
      clearTimeout(deadline);

      if (turns.get(session.socketId) === controller) {
        turns.delete(session.socketId);
      }

      // Agent seats are members, so the room looks occupied while a turn
      // runs even if every person has gone. The close handler already
      // asked whether the room was empty and was told no; now that the
      // seats are released, ask again or the room never idle out.
      if (room.isEmpty) roomRegistry.markEmpty(room.boardId);
    });
}

export function handleCancel(session: ActiveSession): void {
  // Best effort, and deliberately narrow: it can only stop the turn this
  // connection started, because that is the only one it could have started.
  // Aborting rather than forgetting is what lets the run unwind at its next
  // checkpoint — unseating cursors, reporting `cancelled`, leaving behind
  // whatever it had already drawn.
  //
  // The controller stays in the map: the run's own `finally` removes it, and
  // clearing it here would let a second turn start while the first is still
  // winding down.
  turns.get(session.socketId)?.abort();
}

export function handleRevert(
  session: ActiveSession,
  message: RevertMessage,
  room: Room,
): void {
  // Same rule as asking: a turn costs money and leaves work behind, so
  // taking one back belongs to an account rather than to whoever happens
  // to have the board open.
  if (!session.accountId) {
    send(session, {
      t: "error",
      code: "sign-in-required",
      message: "Sign in to undo the agent's work",
    });
    return;
  }

  // Undoing a turn that is still running would tombstone half of it and
  // then let the other half land. Stop it first, or wait.
  if (room.turnInFlight) {
    send(session, {
      t: "error",
      code: "agent-busy",
      message: "The agent is still drawing; undo when it has finished",
    });
    return;
  }

  const tombstones = revertTurn(room.elementList, message.requestId);

  // Nothing matched: a second tab undoing the same turn, or an old link.
  // Silence is right — there is nothing to report and nothing to repair.
  if (tombstones.length === 0) return;

  const { accepted } = room.applyElements(tombstones);
  if (accepted.length === 0) return;

  // Deliberately not an agent batch: an undo is a withdrawal, not a
  // drawing, so it lands at once instead of being revealed a few elements
  // at a time behind a cursor that has already gone.
  room.broadcast({ t: "elements", elements: accepted, from: session.userId });

  // The rail follows the turn, so it says what happened to it. Without
  // this the last thing on screen is a finished turn that no longer exists.
  const turn = room.agentTurn;
  if (turn && turn.requestId === message.requestId) {
    room.setAgentTurn({ ...turn, state: "reverted" });
  }
}
