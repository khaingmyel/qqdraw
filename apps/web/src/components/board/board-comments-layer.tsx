"use client";

import {
  MAX_ANNOTATION_BODY_LENGTH,
  initialsFor,
  presenceColorForId,
  type BoardComment,
} from "@qqdraw/shared";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { StageHandle, StageViewport } from "./excalidraw-stage";

/**
 * Pins drawn over the canvas, and the thread a pin opens.
 *
 * The layer is a consumer of the stage's public viewport subscription: it takes
 * the raw scroll/zoom and projects each pin's scene coordinate into the same
 * pixel space Excalidraw draws in, which is what keeps a pin stuck to the thing
 * it was left on while the board is panned or zoomed. Everything here is
 * presentation; the room owns the comments and decides who may change them.
 *
 * Resolved threads stay on the board, dimmed, so the work is still readable
 * after it is dealt with — hiding them would make a resolved comment look
 * deleted.
 */

/** A single note's maximum rendered height before the thread scrolls. */
const THREAD_MAX_HEIGHT = 320;
const CARD_WIDTH = 300;
/** How far outside the board a pin is still mounted, so an edge pin cannot
 * disappear while half of it is visible. */
const PIN_MARGIN = 48;

function sceneToLayer(
  sceneX: number,
  sceneY: number,
  viewport: StageViewport,
): { left: number; top: number } {
  return {
    left: (sceneX + viewport.scrollX) * viewport.zoom + viewport.offsetLeft,
    top: (sceneY + viewport.scrollY) * viewport.zoom + viewport.offsetTop,
  };
}

function layerToScene(
  left: number,
  top: number,
  viewport: StageViewport,
): { x: number; y: number } {
  return {
    x: (left - viewport.offsetLeft) / viewport.zoom - viewport.scrollX,
    y: (top - viewport.offsetTop) / viewport.zoom - viewport.scrollY,
  };
}

function timeLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** Keep a floating card inside the board instead of hanging off an edge. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function AuthorDot({ id, name }: { id: string; name: string }) {
  const { background, stroke } = presenceColorForId(id);
  return (
    <span
      aria-hidden="true"
      className="presence-avatar grid size-5 shrink-0 place-items-center rounded-full border text-[8px] font-semibold tracking-wide uppercase"
      style={{
        backgroundColor: background,
        color: stroke,
        borderColor: `${stroke}59`,
      }}
    >
      {initialsFor(name)}
    </span>
  );
}

function CommentBody({ comment }: { comment: BoardComment }) {
  return (
    <div className="flex items-start gap-2">
      <AuthorDot id={comment.authorId} name={comment.authorName} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[11px] font-medium text-ink">
            {comment.authorName}
          </span>
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted">
            {timeLabel(comment.createdAt)}
          </span>
        </div>
        <p className="mt-1 text-[12px] leading-relaxed whitespace-pre-wrap text-secondary">
          {comment.body}
        </p>
      </div>
    </div>
  );
}

const ACTION =
  "rounded-control px-1.5 py-0.5 font-mono text-[10px] text-muted transition-colors hover:bg-surface-active hover:text-ink";

function Composer({
  placeholder,
  autoFocus,
  onSend,
  onCancel,
}: {
  placeholder: string;
  autoFocus?: boolean;
  onSend: (body: string) => void;
  onCancel?: () => void;
}) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  const submit = (): void => {
    const body = value.trim();
    if (body.length === 0) return;
    setValue("");
    onSend(body);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // Enter sends, Shift+Enter is a new line — the chat convention people expect.
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape" && onCancel) {
      event.preventDefault();
      onCancel();
    }
  };

  return (
    <div className="flex items-end gap-1.5 border-t border-line p-2">
      <textarea
        ref={ref}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        rows={1}
        maxLength={MAX_ANNOTATION_BODY_LENGTH}
        placeholder={placeholder}
        aria-label={placeholder}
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
  );
}

export function BoardCommentsLayer({
  stage,
  comments,
  placing,
  draft,
  activeId,
  onActiveChange,
  onDraftChange,
  onCancelPlace,
  onCreate,
  onReply,
  onResolve,
  onDelete,
}: {
  stage: StageHandle | null;
  comments: BoardComment[];
  placing: boolean;
  /** The unsent pin's scene position, owned by the screen so cancelling is one
   * decision rather than a race between a prop and an effect. */
  draft: { x: number; y: number } | null;
  activeId: string | null;
  onActiveChange: (id: string | null) => void;
  onDraftChange: (point: { x: number; y: number } | null) => void;
  onCancelPlace: () => void;
  onCreate: (x: number, y: number, body: string) => void;
  onReply: (root: BoardComment, body: string) => void;
  onResolve: (id: string, resolved: boolean) => void;
  onDelete: (id: string) => void;
}) {
  const [viewport, setViewport] = useState<StageViewport | null>(null);
  const catcherRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!stage) return;
    return stage.subscribeViewport(setViewport);
  }, [stage]);

  // Escape closes whatever this layer has open.
  useEffect(() => {
    if (!placing && activeId === null) return;

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (draft) {
        onDraftChange(null);
      } else if (activeId !== null) {
        onActiveChange(null);
      } else {
        onCancelPlace();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [activeId, draft, onActiveChange, onCancelPlace, onDraftChange, placing]);

  const roots = comments.filter((comment) => comment.parentId === null);
  const numbering = new Map(roots.map((root, index) => [root.id, index + 1]));
  const activeRoot =
    activeId === null
      ? null
      : (roots.find((root) => root.id === activeId) ?? null);
  const replies = activeRoot
    ? comments.filter((comment) => comment.parentId === activeRoot.id)
    : [];

  const placeAt = (event: { clientX: number; clientY: number }): void => {
    if (!viewport) return;
    const rect = catcherRef.current?.getBoundingClientRect();
    if (!rect) return;

    const scene = layerToScene(
      event.clientX - rect.left,
      event.clientY - rect.top,
      viewport,
    );
    onDraftChange(scene);
    onActiveChange(null);
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      {/* In comment mode the whole canvas is the target; outside it the canvas
          keeps its pointer, and only the pins are interactive. */}
      {placing ? (
        <button
          ref={catcherRef}
          type="button"
          aria-label="Place a comment"
          onClick={placeAt}
          className="pointer-events-auto absolute inset-0 cursor-crosshair"
        />
      ) : null}

      {viewport
        ? roots.map((root) => {
            const { left, top } = sceneToLayer(root.x, root.y, viewport);
            const number = numbering.get(root.id) ?? 0;

            // Only the pins someone can see are mounted. A board may hold
            // thousands of comments, and a DOM node apiece — restyled on every
            // pan and zoom — is work nobody asked for. The margin is a pin's own
            // size, so one straddling an edge is still drawn.
            if (
              left < -PIN_MARGIN ||
              top < -PIN_MARGIN ||
              left > viewport.width + PIN_MARGIN ||
              top > viewport.height + PIN_MARGIN
            ) {
              return null;
            }

            return (
              <button
                key={root.id}
                type="button"
                onClick={() => onActiveChange(activeId === root.id ? null : root.id)}
                aria-label={`Comment ${number} by ${root.authorName}${
                  root.resolved ? " (resolved)" : ""
                }`}
                aria-pressed={activeId === root.id}
                className={`pointer-events-auto absolute grid size-6 -translate-y-full place-items-center rounded-full rounded-bl-[3px] border text-[10px] font-semibold shadow-floating transition-transform hover:scale-105 ${
                  root.resolved
                    ? "border-line-strong bg-surface text-muted"
                    : "border-ink bg-ink text-surface"
                } ${activeId === root.id ? "scale-105 ring-2 ring-ink/20" : ""}`}
                style={{ left, top }}
              >
                {root.resolved ? "✓" : number}
              </button>
            );
          })
        : null}

      {viewport && activeRoot ? (
        <ThreadCard
          key={activeRoot.id}
          root={activeRoot}
          replies={replies}
          viewport={viewport}
          onClose={() => onActiveChange(null)}
          onReply={onReply}
          onResolve={onResolve}
          onDelete={onDelete}
        />
      ) : null}

      {viewport && draft && placing ? (
        <DraftCard
          key={`${draft.x}:${draft.y}`}
          viewport={viewport}
          point={draft}
          onCancel={() => {
            onDraftChange(null);
            onCancelPlace();
          }}
          onSubmit={(body) => {
            onCreate(draft.x, draft.y, body);
            onDraftChange(null);
            onCancelPlace();
          }}
        />
      ) : null}
    </div>
  );
}

function cardPosition(
  x: number,
  y: number,
  viewport: StageViewport,
): { left: number; top: number } {
  const point = sceneToLayer(x, y, viewport);
  return {
    left: clamp(point.left + 14, 8, viewport.width - CARD_WIDTH - 8),
    top: clamp(point.top - 8, 8, viewport.height - THREAD_MAX_HEIGHT - 8),
  };
}

function DraftCard({
  viewport,
  point,
  onCancel,
  onSubmit,
}: {
  viewport: StageViewport;
  point: { x: number; y: number };
  onCancel: () => void;
  onSubmit: (body: string) => void;
}) {
  const { left, top } = cardPosition(point.x, point.y, viewport);
  return (
    <div
      className="pointer-events-auto absolute overflow-hidden rounded-panel border border-line bg-surface shadow-floating"
      style={{ left, top, width: CARD_WIDTH }}
    >
      <div className="flex items-center justify-between border-b border-line px-2.5 py-1.5">
        <span className="font-mono text-[10px] uppercase tracking-wide text-muted">
          New comment
        </span>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel comment"
          className={ACTION}
        >
          Cancel
        </button>
      </div>
      <Composer placeholder="Leave a note…" autoFocus onSend={onSubmit} onCancel={onCancel} />
    </div>
  );
}

function ThreadCard({
  root,
  replies,
  viewport,
  onClose,
  onReply,
  onResolve,
  onDelete,
}: {
  root: BoardComment;
  replies: BoardComment[];
  viewport: StageViewport;
  onClose: () => void;
  onReply: (root: BoardComment, body: string) => void;
  onResolve: (id: string, resolved: boolean) => void;
  onDelete: (id: string) => void;
}) {
  const { left, top } = cardPosition(root.x, root.y, viewport);

  return (
    <div
      className="pointer-events-auto absolute overflow-hidden rounded-panel border border-line bg-surface shadow-floating"
      style={{ left, top, width: CARD_WIDTH }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-2.5 py-1.5">
        <span className="font-mono text-[10px] uppercase tracking-wide text-muted">
          {root.resolved ? "Resolved thread" : "Comment"}
        </span>
        <span className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => onResolve(root.id, !root.resolved)}
            className={ACTION}
          >
            {root.resolved ? "Reopen" : "Resolve"}
          </button>
          <button
            type="button"
            onClick={() => {
              onDelete(root.id);
              onClose();
            }}
            className={ACTION}
          >
            Delete
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comment"
            className={ACTION}
          >
            ✕
          </button>
        </span>
      </div>

      <div
        className="space-y-3 overflow-y-auto p-3"
        style={{ maxHeight: THREAD_MAX_HEIGHT }}
      >
        <CommentBody comment={root} />

        {replies.map((reply) => (
          <div key={reply.id} className="border-t border-line pt-3">
            <CommentBody comment={reply} />
            <div className="mt-1 flex justify-end">
              <button
                type="button"
                onClick={() => onDelete(reply.id)}
                className={ACTION}
              >
                Delete reply
              </button>
            </div>
          </div>
        ))}
      </div>

      <Composer
        placeholder="Reply…"
        autoFocus
        onSend={(body) => onReply(root, body)}
      />
    </div>
  );
}
