"use client";

import {
  MAX_AGENT_PROMPT_LENGTH,
  type AgentNode,
  type AgentTurn,
  type AgentTurnState,
} from "@qqdraw/shared";
import { useLayoutEffect, useRef, useState } from "react";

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

const TURN_LABEL: Record<AgentTurnState, string> = {
  thinking: "reading the request",
  partitioning: "splitting the work",
  drawing: "drawing",
  done: "done",
  failed: "could not finish",
  cancelled: "stopped",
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
  return turn.state === "done" || turn.state === "failed" || turn.state === "cancelled";
}

export function AgentDock({
  turn,
  notice,
  onAsk,
  onDismissNotice,
}: {
  turn: AgentTurn | null;
  notice: { code: string; message: string } | null;
  onAsk: (prompt: string) => void;
  onDismissNotice: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [dismissed, setDismissed] = useState<string | null>(null);
  /**
   * The last ask, kept so a refusal ("still drawing", a budget already spent)
   * does not swallow a long request: the notice row offers it back.
   */
  const [lastSent, setLastSent] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const busy =
    turn !== null &&
    (turn.state === "thinking" ||
      turn.state === "partitioning" ||
      turn.state === "drawing");

  // A finished turn is the diagram itself; a failure is worth dismissing by hand.
  const rail =
    turn && dismissed !== turn.requestId && turn.state !== "done" ? turn : null;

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

  const drawn = turn?.nodes.filter((node) => node.state === "done").length ?? 0;
  const total = turn?.nodes.length ?? 0;

  return (
    <div className="pointer-events-auto flex w-[min(30rem,calc(100%-2rem))] flex-col items-stretch gap-2">
      {rail ? (
        <div className="overflow-hidden rounded-panel border border-line bg-glass shadow-floating backdrop-blur-md">
          <div className="flex items-center gap-2 border-b border-line px-2.5 py-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wide text-muted">
              agent
            </span>
            <span className="font-mono text-[10px] text-secondary">
              {TURN_LABEL[rail.state]}
            </span>
            <span className="ml-auto font-mono text-[10px] tabular-nums text-muted">
              {drawn}/{total}
            </span>
            {rail.state === "failed" && lastSent ? (
              <button
                type="button"
                onClick={() => {
                  setPrompt(lastSent);
                  setLastSent(null);
                }}
                className="rounded-control px-1 font-mono text-[10px] text-muted transition-colors hover:bg-surface-active hover:text-ink"
              >
                restore
              </button>
            ) : null}
            {isFinished(rail) ? (
              <button
                type="button"
                onClick={() => setDismissed(rail.requestId)}
                className="rounded-control px-1 font-mono text-[10px] text-muted transition-colors hover:bg-surface-active hover:text-ink"
              >
                dismiss
              </button>
            ) : null}
          </div>

          <ul className="max-h-40 overflow-y-auto">
            {rail.nodes.map((node) => (
              <li
                key={node.id}
                className="flex items-center gap-2 border-b border-line px-2.5 py-1 last:border-b-0"
              >
                <span
                  aria-hidden="true"
                  className={`size-1.5 shrink-0 rounded-[1px] ${DOT[node.state]}`}
                />
                <span className="truncate font-mono text-[11px] text-secondary">
                  {node.role}
                </span>
                <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-muted">
                  {nodeDetail(node)}
                </span>
              </li>
            ))}
          </ul>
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
