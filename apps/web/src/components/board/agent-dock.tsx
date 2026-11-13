"use client";

import {
  MAX_AGENT_PROMPT_LENGTH,
  type AgentNode,
  type AgentTurn,
  type AgentTurnState,
} from "@qqdraw/shared";
import { useState } from "react";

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

  const busy =
    turn !== null &&
    (turn.state === "thinking" ||
      turn.state === "partitioning" ||
      turn.state === "drawing");

  // A finished turn is the diagram itself; a failure is worth dismissing by hand.
  const rail =
    turn && dismissed !== turn.requestId && turn.state !== "done" ? turn : null;

  const submit = (): void => {
    const value = prompt.trim();
    if (value.length === 0 || busy) return;
    onAsk(value);
    setPrompt("");
    onDismissNotice();
  };

  const drawn = turn?.nodes.filter((node) => node.state === "done").length ?? 0;
  const total = turn?.nodes.length ?? 0;

  return (
    <div className="pointer-events-auto flex w-[min(26rem,calc(100%-2rem))] flex-col items-stretch gap-2">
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
        <div className="flex items-center gap-2 px-2.5 py-1.5">
          <input
            id="agent-prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            maxLength={MAX_AGENT_PROMPT_LENGTH}
            disabled={busy}
            placeholder={busy ? "Drawing…" : "Ask for a diagram…"}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-ink outline-none placeholder:text-muted disabled:cursor-not-allowed"
          />
          <button
            type="submit"
            disabled={busy || prompt.trim().length === 0}
            className="shrink-0 rounded-control px-1.5 py-0.5 font-mono text-[10px] text-muted transition-colors hover:bg-surface-active hover:text-ink disabled:cursor-not-allowed disabled:text-line-strong disabled:hover:bg-transparent"
          >
            ask
          </button>
        </div>

        {notice ? (
          <p className="border-t border-line px-2.5 py-1.5 font-mono text-[10px] text-secondary">
            {notice.message}
          </p>
        ) : null}
      </form>
    </div>
  );
}
