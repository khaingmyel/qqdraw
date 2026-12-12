"use client";

import type { ReactNode } from "react";
import { CHAT_PANEL_WIDTH } from "../board-chat-panel";
import { BoardHelpButton } from "../board-help-button";
import { BoardMinimap } from "../board-minimap";
import type { StageHandle } from "../excalidraw-stage";

/** Chrome button on the bottom-right control grid, shared by the two panels. */
export function ClusterButton({
  active,
  label,
  badge,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  /**
   * A count worth drawing on the button: things that happened while this
   * control's panel was closed. `undefined` or zero draws nothing.
   */
  badge?: number;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      title={label}
      className={`relative grid size-7 place-items-center rounded-control border border-line shadow-floating backdrop-blur-md transition-colors ${
        active
          ? "bg-surface-active text-ink"
          : "bg-glass text-secondary hover:bg-surface-active hover:text-ink"
      }`}
    >
      {children}
      {badge !== undefined && badge > 0 ? (
        // Sat on the button's top-left corner, clear of the canvas underneath it
        // and hidden from the accessible tree: the count is already in the
        // button's own label, so announcing it twice would be noise.
        <span
          aria-hidden="true"
          className="absolute -top-1.5 -left-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-ink px-1 font-mono text-[9px] leading-none tabular-nums text-surface ring-2 ring-canvas"
        >
          {badge > 9 ? "9+" : badge}
        </span>
      ) : null}
    </button>
  );
}

/** The bottom-right control cluster: chat, note, comment, minimap, shortcuts. */
export function ControlCluster({
  chatOpen,
  unreadChat,
  onToggleChat,
  commentMode,
  unresolvedComments,
  onToggleComment,
  onAddSticky,
  stage,
  minimapOpen,
  onToggleMinimap,
}: {
  chatOpen: boolean;
  unreadChat: number;
  onToggleChat: () => void;
  commentMode: boolean;
  unresolvedComments: number;
  onToggleComment: () => void;
  onAddSticky: () => void;
  stage: StageHandle | null;
  minimapOpen: boolean;
  onToggleMinimap: () => void;
}) {
  const chatLabel = chatOpen
    ? "Close chat"
    : unreadChat > 0
      ? `Open chat (${unreadChat} new ${unreadChat === 1 ? "message" : "messages"})`
      : "Open chat";

  return (
    <>
      {/*
        One cluster in the bottom-right corner: the minimap (map, then its
        toggle) and the shortcut sheet's button, all on the 28px control
        grid. Excalidraw's own help island is hidden, so this corner is the
        app's.

        The chat drawer owns the right edge while it is open, so the
        cluster steps left of it rather than being painted over: the chat
        toggle stays the way to close it, and the comment and minimap
        buttons stay reachable. On a screen too narrow to hold both, the
        drawer is the whole board and the cluster goes with it.
      */}
      <div
        className={`absolute bottom-3 z-30 flex flex-col items-end gap-2 transition-[right] duration-200 ease-out motion-reduce:transition-none max-sm:bottom-[5.5rem] [@media(max-height:34rem)]:bottom-[5.5rem] [@media(max-height:34rem)]:flex-row [@media(max-height:34rem)]:items-center ${
          chatOpen ? "max-[25rem]:hidden" : ""
        }`}
        style={{
          right: chatOpen ? `calc(${CHAT_PANEL_WIDTH} + 0.75rem)` : "0.75rem",
        }}
      >
        <ClusterButton
          active={chatOpen}
          label={chatLabel}
          badge={unreadChat}
          onClick={onToggleChat}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 5.5h16v10H9l-4 3.5v-3.5H4z" />
          </svg>
        </ClusterButton>

        <ClusterButton active={false} label="Add a note" onClick={onAddSticky}>
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 4h14v10l-5 5H5z" />
            <path d="M14 19v-5h5" />
          </svg>
        </ClusterButton>

        <ClusterButton
          active={commentMode}
          label={
            commentMode
              ? "Cancel comment"
              : `Leave a comment${
                  unresolvedComments > 0 ? ` (${unresolvedComments} open)` : ""
                }`
          }
          onClick={onToggleComment}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z" />
            <circle cx="12" cy="11" r="2" />
          </svg>
        </ClusterButton>

        {/* No minimap on a phone, or on any short viewport: Excalidraw's
            mobile toolbar runs along the bottom edge there, and the
            preview is 174px of canvas that is already scarce. The board
            is its own map at that size. */}
        <div className="hidden sm:block [@media(max-height:34rem)]:hidden">
          <BoardMinimap
            stage={stage}
            open={minimapOpen}
            onToggle={onToggleMinimap}
          />
        </div>
        {/* Off on anything you cannot type on: this opens the
            keyboard-shortcut sheet. It also buys the agent dock the
            height it needs above Excalidraw's own toolbar. */}
        <div className="hidden sm:block [@media(pointer:coarse)]:hidden">
          <BoardHelpButton />
        </div>
      </div>
    </>
  );
}
