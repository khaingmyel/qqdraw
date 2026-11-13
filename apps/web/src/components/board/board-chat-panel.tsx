"use client";

import {
  MAX_ANNOTATION_BODY_LENGTH,
  initialsFor,
  presenceColorForId,
  type ChatMessage,
} from "@qqdraw/shared";
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type UIEvent,
} from "react";

/**
 * The board's chat, as a drawer on the right edge.
 *
 * Board-wide rather than pinned, so it is the place for "look at this area" and
 * "I'll be back in a minute" — the things a comment on a shape is the wrong
 * shape for. Messages are durable: a late join is handed the recent back-log by
 * the welcome, and anything older than that window is paged in on demand, so a
 * board used for days reads as one conversation rather than starting again.
 */

/**
 * The drawer's width, exported so the board's corner chrome can step out of its
 * way. One value, so the offset cannot drift from the panel it is avoiding.
 */
export const CHAT_PANEL_WIDTH = "min(22rem, 100%)";
/** How close to the end counts as "following the conversation". */
const NEAR_BOTTOM_PX = 48;

function timeLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function dayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function BoardChatPanel({
  open,
  messages,
  hasOlder,
  loadingOlder,
  onClose,
  onSend,
  onLoadOlder,
}: {
  open: boolean;
  messages: ChatMessage[];
  /** Whether the server holds lines older than the first one here. */
  hasOlder: boolean;
  /** A history page is in flight, so the control cannot be asked twice. */
  loadingOlder: boolean;
  onClose: () => void;
  onSend: (body: string) => void;
  onLoadOlder: () => void;
}) {
  // The draft lives outside the panel proper so closing the drawer to look at
  // the board does not throw away half a sentence.
  const [value, setValue] = useState("");

  if (!open) return null;

  return (
    <ChatPanel
      messages={messages}
      hasOlder={hasOlder}
      loadingOlder={loadingOlder}
      value={value}
      onValueChange={setValue}
      onClose={onClose}
      onSend={onSend}
      onLoadOlder={onLoadOlder}
    />
  );
}

function ChatPanel({
  messages,
  hasOlder,
  loadingOlder,
  value,
  onValueChange,
  onClose,
  onSend,
  onLoadOlder,
}: {
  messages: ChatMessage[];
  hasOlder: boolean;
  loadingOlder: boolean;
  value: string;
  onValueChange: (value: string) => void;
  onClose: () => void;
  onSend: (body: string) => void;
  onLoadOlder: () => void;
}) {
  const listRef = useRef<HTMLDivElement | null>(null);
  /** The newest line this panel has already accounted for. */
  const lastIdRef = useRef<string | null>(null);
  /** Whether the reader is near the end, and so should follow new lines. */
  const nearBottomRef = useRef(true);
  /** What to hold steady while a page of older lines is being fetched. */
  const pendingPrependRef = useRef<{
    height: number;
    top: number;
    oldestId: string | null;
  } | null>(null);

  /**
   * Follow the conversation, but never move the reader's place.
   *
   * A new line scrolls into view only when the reader is already at the end. A
   * page of older lines is the opposite case: it is inserted *above*, so the
   * scroll position has to grow by exactly the height that arrived, or the list
   * would jump and the reader would lose the line they were reading. This is a
   * layout effect so neither happens after a painted frame.
   */
  useLayoutEffect(() => {
    const node = listRef.current;
    if (!node) return;

    const lastId = messages.at(-1)?.id ?? null;
    const pending = pendingPrependRef.current;

    if (pending) {
      // Still waiting: the correction belongs to the page, not to anything else
      // that lands meanwhile.
      if (loadingOlder) return;

      pendingPrependRef.current = null;
      const oldestId = messages[0]?.id ?? null;

      // Nothing arrived (an empty page, or a refused request): leave the scroll
      // where the reader put it.
      if (oldestId !== pending.oldestId) {
        node.scrollTop = node.scrollHeight - pending.height + pending.top;
      }
      lastIdRef.current = lastId;
      return;
    }

    if (lastId !== lastIdRef.current) {
      // The first render has no baseline; a freshly opened drawer starts at the
      // newest line, the way every chat does.
      if (lastIdRef.current === null || nearBottomRef.current) {
        node.scrollTop = node.scrollHeight;
      }
      lastIdRef.current = lastId;
    }
  }, [messages, loadingOlder]);

  const submit = (): void => {
    const body = value.trim();
    if (body.length === 0) return;
    onValueChange("");
    onSend(body);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  const loadOlder = (): void => {
    const node = listRef.current;
    if (!node || loadingOlder) return;
    pendingPrependRef.current = {
      height: node.scrollHeight,
      top: node.scrollTop,
      oldestId: messages[0]?.id ?? null,
    };
    onLoadOlder();
  };

  /**
   * Tracks whether the reader is at the end, without a render.
   *
   * This fires per frame while the wheel is spinning, and the only thing anybody
   * needs from it is a boolean for the next line that arrives.
   */
  const onScroll = (event: UIEvent<HTMLDivElement>): void => {
    const node = event.currentTarget;
    nearBottomRef.current =
      node.scrollHeight - (node.scrollTop + node.clientHeight) < NEAR_BOTTOM_PX;
  };

  return (
    <aside
      className="absolute inset-y-0 right-0 z-30 flex flex-col border-l border-line bg-surface shadow-floating"
      style={{ width: CHAT_PANEL_WIDTH }}
      aria-label="Board chat"
    >
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-wide text-muted">
            Chat
          </span>
          <span className="font-mono text-[10px] tabular-nums text-muted">
            {/* A count of what is loaded, not of what exists: the `+` is the
                honest part, and the button below is the way to see the rest. */}
            {messages.length}
            {hasOlder ? "+" : ""}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat"
          className="grid size-6 place-items-center rounded-control text-muted transition-colors hover:bg-surface-active hover:text-ink"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <div
        ref={listRef}
        onScroll={onScroll}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3"
        aria-live="polite"
      >
        {hasOlder ? (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={loadOlder}
              disabled={loadingOlder}
              className="rounded-control border border-line px-2.5 py-1 font-mono text-[10px] text-muted transition-colors hover:bg-surface-active hover:text-ink disabled:opacity-50"
            >
              {loadingOlder ? "Loading…" : "Load older messages"}
            </button>
          </div>
        ) : null}

        {messages.length === 0 ? (
          <p className="mt-6 text-center font-mono text-[10px] leading-relaxed text-muted">
            Nothing said yet.
            <br />
            Say hello to the room.
          </p>
        ) : null}

        {messages.map((message, index) => {
          const day = dayLabel(message.createdAt);
          const previous = index > 0 ? messages[index - 1] : undefined;
          const showDay = !previous || dayLabel(previous.createdAt) !== day;
          const { background, stroke } = presenceColorForId(message.authorId);

          return (
            // Days of talk can be thousands of rows: let the browser skip the
            // layout and paint of what is scrolled out of view, remembering the
            // height each row turned out to be once it has been rendered.
            <div
              key={message.id}
              className="[content-visibility:auto] [contain-intrinsic-size:auto_3rem]"
            >
              {showDay ? (
                <p className="mb-2 border-b border-line pb-1 font-mono text-[9px] uppercase tracking-wide text-muted">
                  {day}
                </p>
              ) : null}

              <div className="flex items-start gap-2">
                <span
                  aria-hidden="true"
                  className="presence-avatar grid size-5 shrink-0 place-items-center rounded-full border text-[8px] font-semibold tracking-wide uppercase"
                  style={{
                    backgroundColor: background,
                    color: stroke,
                    borderColor: `${stroke}59`,
                  }}
                >
                  {initialsFor(message.authorName)}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[11px] font-medium text-ink">
                      {message.authorName}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted">
                      {timeLabel(message.createdAt)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[12px] leading-relaxed whitespace-pre-wrap text-secondary">
                    {message.body}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-end gap-1.5 border-t border-line p-2">
        <textarea
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          maxLength={MAX_ANNOTATION_BODY_LENGTH}
          placeholder="Message the room…"
          aria-label="Chat message"
          className="max-h-28 min-h-7 flex-1 resize-none rounded-control border border-line bg-surface px-2 py-1.5 text-[12px] leading-snug text-ink outline-none transition-colors placeholder:text-muted focus-visible:border-line-strong"
        />
        <button
          type="button"
          onClick={submit}
          disabled={value.trim().length === 0}
          className="h-7 shrink-0 rounded-control bg-ink px-2.5 text-[11px] font-medium text-surface transition-opacity disabled:opacity-40"
        >
          Send
        </button>
      </div>
    </aside>
  );
}
