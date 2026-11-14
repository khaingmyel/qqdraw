"use client";

import {
  MAX_AGENT_PROMPT_LENGTH,
  isTurnInFlight,
  type AgentNode,
  type AgentTurn,
  type AgentTurnState,
} from "@qqdraw/shared";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The agent's own corner of the board: what it is doing, and the one line you
 * use to ask it for something.
 *
 * Deliberately not part of the members list. A person's chip and an agent's row
 * must not look alike, and a turn has a shape — one supervisor, a few workers,
 * progress per worker — that a roster has no room for.
 *
 * The palette is achromatic by rule, so a failure is said in words rather than
 * shown in red: there is no colour here that is not also load-bearing elsewhere.
 */

/**
 * About six lines, then the composer scrolls. Taller than that and it starts
 * covering the board it is asking about.
 */
const COMPOSER_MAX_HEIGHT = 160;

/** Below this a counter is noise; near the cap it is the only warning there is. */
const COUNTER_VISIBLE_AT = Math.floor(MAX_AGENT_PROMPT_LENGTH * 0.75);

/**
 * The phases before anything is on the canvas.
 *
 * There is nothing to describe yet — the agent is reading and splitting, and
 * neither is a thing a person can watch. A loading indicator says that much
 * without narrating it, and the label stays in the markup for a reader who
 * cannot see the spinner.
 */
function isWorking(state: AgentTurnState): boolean {
  return state === "thinking" || state === "partitioning";
}

const TURN_LABEL: Record<AgentTurnState, string> = {
  thinking: "reading the request",
  partitioning: "splitting the work",
  drawing: "drawing",
  done: "done",
  failed: "could not finish",
  cancelled: "stopped",
  reverted: "undone",
};

const DOT: Record<AgentNode["state"], string> = {
  waiting: "bg-line-strong",
  drawing: "bg-ink",
  done: "bg-ink/25",
  failed: "bg-ink",
};

function nodeDetail(node: AgentNode): string {
  switch (node.state) {
    case "waiting":
      return "waiting";
    case "drawing":
      return `${node.progress.done}/${node.progress.total}`;
    case "done":
      return "done";
    case "failed":
      return "failed";
  }
}

/** A turn is over when nothing is left to watch. */
function isFinished(turn: AgentTurn): boolean {
  return (
    turn.state === "done" ||
    turn.state === "failed" ||
    turn.state === "cancelled" ||
    turn.state === "reverted"
  );
}

/**
 * A duration a person can check at a glance: tenths while it is still short,
 * minutes once it is not. Tabular figures keep the header from twitching.
 */
function elapsedLabel(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 60_000) return `${(clamped / 1000).toFixed(1)}s`;

  const total = Math.floor(clamped / 1000);
  const seconds = total % 60;
  return `${Math.floor(total / 60)}:${String(seconds).padStart(2, "0")}`;
}

/** Shared chrome for the rail's small text buttons. */
const ACTION =
  "rounded-control px-1 font-mono text-[10px] text-muted transition-colors hover:bg-surface-active hover:text-ink";

export function AgentDock({
  turn,
  notice,
  canStop,
  onAsk,
  onUndo,
  onStop,
  onDismissNotice,
}: {
  turn: AgentTurn | null;
  notice: { code: string; message: string } | null;
  /**
   * Whether this tab started the turn in flight.
   *
   * A turn belongs to the connection that asked for it — that is the only
   * controller the server holds — so offering stop to anyone else would be a
   * button that does nothing.
   */
  canStop: boolean;
  onAsk: (prompt: string) => void;
  /** Takes back every element of one turn; the server owns what that means. */
  onUndo: (requestId: string) => void;
  /** Stops the turn in flight; what is already drawn stays. */
  onStop: () => void;
  onDismissNotice: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [dismissed, setDismissed] = useState<string | null>(null);
  /**
   * The last ask, kept so a refusal ("still drawing", a budget already spent)
   * does not swallow a long request: the notice row offers it back, and a
   * finished turn can be asked for again in one click.
   */
  const [lastSent, setLastSent] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const busy = isTurnInFlight(turn);

  /** The turn this tab is watching, or null between turns. */
  const runningId = busy && turn ? turn.requestId : null;

  /**
   * How long this tab has been watching the running turn.
   *
   * State, not a ref: the clock is read during render, and a ref read there is
   * both a React rule and a lie to the renderer about when this component
   * changes. The interval is rebuilt only when the turn changes, so a snapshot
   * arriving every few hundred milliseconds does not restart the count.
   */
  const [clock, setClock] = useState<{
    requestId: string;
    elapsedMs: number;
  } | null>(null);

  useEffect(() => {
    if (!runningId) return;

    const started = Date.now();
    const timer = window.setInterval(() => {
      setClock({ requestId: runningId, elapsedMs: Date.now() - started });
    }, 100);

    return () => window.clearInterval(timer);
  }, [runningId]);

  const elapsedMs =
    clock !== null && clock.requestId === runningId ? clock.elapsedMs : 0;

  // The rail now outlives the turn: a finished one is a receipt with one thing
  // left to do on it. It is dismissed by hand, and a new ask replaces it.
  const rail = turn && dismissed !== turn.requestId ? turn : null;

  /**
   * Grows with the text up to the cap, then scrolls. A layout effect, so the box
   * is already the right size when the keystroke is painted rather than growing
   * a frame later.
   */
  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
  }, [prompt]);

  const submit = (): void => {
    const value = prompt.trim();
    if (value.length === 0 || busy) return;
    setLastSent(value);
    setPrompt("");
    onAsk(value);
    onDismissNotice();
  };

  const doneNodes = rail?.nodes.filter((node) => node.state === "done").length ?? 0;
  const totalNodes = rail?.nodes.length ?? 0;

  /**
   * Units of actual work, not agents finished: a sketch walks a cursor to each
   * stop, so the supervisor's own progress is the number that moves.
   */
  const lead = rail?.nodes.find((node) => node.parentId === null);
  const steps = lead?.progress ?? { done: 0, total: 0 };
  const pct =
    steps.total > 0
      ? Math.min(100, Math.round((steps.done / steps.total) * 100))
      : 0;

  // Undoing only makes sense while the work is still there: a drawn turn, or
  // one that was stopped part-way and left something behind.
  const canUndo =
    rail !== null && (rail.state === "done" || rail.state === "cancelled");

  // Retry is for turns that left nothing worth keeping. Re-asking a finished
  // drawing would put a second copy on top of the first — undo is that button.
  const canRetry =
    rail !== null &&
    lastSent !== null &&
    (rail.state === "failed" ||
      rail.state === "cancelled" ||
      rail.state === "reverted");

  return (
    <div className="pointer-events-auto flex w-[min(30rem,calc(100%-2rem))] flex-col items-stretch gap-2 max-sm:w-full">
      {rail ? (
        <div className="agent-rail-in overflow-hidden rounded-panel border border-line bg-glass shadow-floating backdrop-blur-md">
          <div className="flex items-center gap-2 border-b border-line px-2.5 py-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wide text-muted">
              agent
            </span>
            <span
              aria-live="polite"
              className="flex items-center gap-1.5 font-mono text-[10px] text-secondary"
            >
              {isWorking(rail.state) ? (
                <>
                  <span
                    aria-hidden="true"
                    className="size-2.5 shrink-0 rounded-full border border-line border-t-ink motion-safe:animate-spin"
                  />
                  <span className="sr-only">{TURN_LABEL[rail.state]}</span>
                </>
              ) : (
                <>
                  {busy ? (
                    <span
                      aria-hidden="true"
                      className="size-1.5 rounded-full bg-ink motion-safe:animate-pulse"
                    />
                  ) : null}
                  {TURN_LABEL[rail.state]}
                </>
              )}
            </span>
            {busy ? (
              // Seconds are not something a screen reader should announce ten
              // times a second; the stage label above is what says it changes.
              <span
                aria-hidden="true"
                className="font-mono text-[10px] tabular-nums text-muted"
              >
                {elapsedLabel(elapsedMs)}
              </span>
            ) : null}
            <div className="ml-auto flex items-center gap-1">
              {busy ? (
                // Agents finished, not steps: at the end these are all done, and
                // "2/2" beside "undone" would be a contradiction.
                <span className="pr-1 font-mono text-[10px] tabular-nums text-muted">
                  {doneNodes}/{totalNodes}
                </span>
              ) : null}
              {busy && canStop ? (
                // A turn that is taking too long is the person's call to end, not
                // ours: the server stops at its next checkpoint and reports
                // `cancelled`, and what it had already drawn stays and can be
                // undone from the same row.
                <button
                  type="button"
                  onClick={onStop}
                  title="Stop the agent — what it has drawn stays on the board"
                  className={ACTION}
                >
                  stop
                </button>
              ) : null}
              {canUndo ? (
                <button
                  type="button"
                  onClick={() => onUndo(rail.requestId)}
                  className={ACTION}
                >
                  undo
                </button>
              ) : null}
              {canRetry ? (
                <button
                  type="button"
                  onClick={() => {
                    if (lastSent === null) return;
                    onAsk(lastSent);
                    onDismissNotice();
                  }}
                  className={ACTION}
                >
                  retry
                </button>
              ) : null}
              {isFinished(rail) ? (
                <button
                  type="button"
                  onClick={() => setDismissed(rail.requestId)}
                  className={ACTION}
                >
                  dismiss
                </button>
              ) : null}
            </div>
          </div>

          {busy ? (
            <div aria-hidden="true" className="h-0.5 w-full bg-line">
              <div
                className="h-full bg-ink/40 transition-[width] duration-200 ease-out motion-reduce:transition-none"
                style={{ width: `${pct}%` }}
              />
            </div>
          ) : null}

          {isFinished(rail) ? null : (
            <ul className="max-h-40 overflow-y-auto">
              {rail.nodes.map((node) => (
                <li
                  key={node.id}
                  className="flex items-center gap-2 border-b border-line px-2.5 py-1 last:border-b-0"
                >
                  <span
                    aria-hidden="true"
                    className={`size-1.5 shrink-0 rounded-[1px] ${DOT[node.state]} ${
                      node.state === "drawing"
                        ? "motion-safe:animate-pulse"
                        : ""
                    }`}
                  />
                  <span
                    className={`truncate font-mono text-[11px] ${
                      node.state === "drawing" ? "text-ink" : "text-secondary"
                    }`}
                  >
                    {node.role}
                  </span>
                  <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-muted">
                    {nodeDetail(node)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        className="rounded-panel border border-line bg-glass shadow-floating backdrop-blur-md"
      >
        <label className="sr-only" htmlFor="agent-prompt">
          Ask the agent to draw something
        </label>
        <div className="flex items-end gap-2 px-2.5 py-1.5">
          <textarea
            ref={textareaRef}
            id="agent-prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              // Enter asks and Shift+Enter is the newline. Guarded on
              // composition, so an IME candidate is confirmed rather than sent
              // mid-word.
              if (
                event.key !== "Enter" ||
                event.shiftKey ||
                event.nativeEvent.isComposing
              ) {
                return;
              }
              event.preventDefault();
              submit();
            }}
            rows={1}
            maxLength={MAX_AGENT_PROMPT_LENGTH}
            disabled={busy}
            placeholder={busy ? "Drawing…" : "Ask for a diagram…"}
            autoComplete="off"
            aria-describedby="agent-prompt-hint"
            className="min-w-0 flex-1 resize-none overflow-y-auto bg-transparent font-mono text-base leading-6 text-ink outline-none placeholder:text-muted disabled:cursor-not-allowed sm:text-[12px] sm:leading-5"
          />
          <button
            type="submit"
            disabled={busy || prompt.trim().length === 0}
            className="shrink-0 rounded-control px-1.5 py-0.5 font-mono text-[10px] text-muted transition-colors hover:bg-surface-active hover:text-ink disabled:cursor-not-allowed disabled:text-line-strong disabled:hover:bg-transparent"
          >
            ask
          </button>
        </div>

        <div className="flex items-baseline gap-2 border-t border-line px-2.5 py-1">
          <p
            id="agent-prompt-hint"
            className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted"
          >
            {busy
              ? "the agent is drawing"
              : "enter to ask · shift+enter for a new line"}
          </p>
          {prompt.length >= COUNTER_VISIBLE_AT ? (
            <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-muted">
              {prompt.length}/{MAX_AGENT_PROMPT_LENGTH}
            </span>
          ) : null}
        </div>

        {/* Said here, not only in the policy: this is the moment the words are
            about to leave. The sentence is true of the whole turn — text and
            element labels are sent to the model, image bytes are not. */}
        <div className="flex items-baseline gap-1.5 border-t border-line px-2.5 py-1">
          <p className="min-w-0 flex-1 font-mono text-[10px] leading-4 text-muted">
            Reads this board&rsquo;s text. Images stay here.
          </p>
          <Link
            href="/privacy#the-agent"
            className="shrink-0 font-mono text-[10px] text-secondary underline underline-offset-2 transition-colors hover:text-ink"
          >
            what is sent
          </Link>
        </div>

        {notice ? (
          <div className="flex items-baseline gap-2 border-t border-line px-2.5 py-1.5">
            <p className="min-w-0 flex-1 font-mono text-[10px] text-secondary">
              {notice.message}
            </p>
            {lastSent ? (
              <button
                type="button"
                onClick={() => {
                  setPrompt(lastSent);
                  setLastSent(null);
                  onDismissNotice();
                }}
                className="ml-auto shrink-0 rounded-control px-1 font-mono text-[10px] text-muted transition-colors hover:bg-surface-active hover:text-ink"
              >
                restore
              </button>
            ) : null}
          </div>
        ) : null}
      </form>
    </div>
  );
}
