"use client";

import type { ComponentProps } from "react";
import { AgentDock } from "../agent-dock";
import { BoardClosed } from "../board-closed";
import { BoardSkeleton } from "../board-skeleton";
import { JoinWaiting } from "../join-waiting";

type AgentDockProps = ComponentProps<typeof AgentDock>;

/** The reconnecting banner, pinned over the canvas while the socket retries. */
export function ReconnectNotice() {
  return (
    <div className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 max-sm:top-[6.5rem] max-sm:bottom-auto [@media(max-height:34rem)]:top-[6.5rem] [@media(max-height:34rem)]:bottom-auto">
      <p className="rounded-panel border border-line bg-glass px-3 py-1.5 font-mono text-[11px] text-secondary shadow-floating backdrop-blur-md">
        Connection lost — reconnecting…
      </p>
    </div>
  );
}

/** The agent dock in its canvas corner, kept clear of an open chat drawer. */
export function AgentDockLayer({
  chatOpen,
  turn,
  notice,
  canStop,
  onAsk,
  onDismissNotice,
  onUndo,
  onStop,
}: {
  chatOpen: boolean;
  turn: AgentDockProps["turn"];
  notice: AgentDockProps["notice"];
  canStop: boolean;
  onAsk: AgentDockProps["onAsk"];
  onDismissNotice: AgentDockProps["onDismissNotice"];
  onUndo: AgentDockProps["onUndo"];
  onStop: AgentDockProps["onStop"];
}) {
  return (
    // The chat drawer is 22rem of the right edge and the dock is up
    // to 30rem from the left, so below about 54rem the two cannot
    // share the canvas — the drawer is the whole board there, and
    // the dock would otherwise float over it (it is painted last at
    // the same z-index, so it would win). The cluster steps aside
    // instead of hiding because it is only 28px wide.
    <div
      className={`absolute bottom-16 left-3 z-30 flex justify-start max-sm:right-12 max-sm:bottom-[5.5rem] [@media(max-height:34rem)]:bottom-[5.5rem] ${
        chatOpen ? "max-[54rem]:hidden" : ""
      }`}
    >
      <AgentDock
        turn={turn}
        notice={notice}
        onAsk={onAsk}
        onDismissNotice={onDismissNotice}
        onUndo={onUndo}
        onStop={onStop}
        canStop={canStop}
      />
    </div>
  );
}

/**
 * What stands in for the board before it can be shown: the door, a closed
 * session, or the first-paint placeholder.
 */
export function BoardFallback({
  waiting,
  closed,
  ready,
  denied,
  onRename,
}: {
  waiting: { host: string | null; self: { name: string } } | null;
  closed: number | null;
  ready: boolean;
  denied: boolean;
  onRename: (name: string) => void;
}) {
  return waiting ? (
    <JoinWaiting host={waiting.host} name={waiting.self.name} onRename={onRename} />
  ) : closed !== null ? (
    <BoardClosed code={closed} denied={denied} />
  ) : (
    // The placeholder owns its own exit: it is here from the first frame,
    // and fades out once the board is on the canvas behind it.
    <BoardSkeleton ready={ready} />
  );
}
