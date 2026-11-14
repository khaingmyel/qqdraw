"use client";

import type { OutlineEntry } from "@qqdraw/shared";
import { useEffect, useState } from "react";
import type { StageHandle } from "./excalidraw-stage";

/**
 * The board as a list of its sections.
 *
 * A frame is the only thing on a canvas that already means "a region", and both
 * producers make them: the agent draws one per region of a request and names it
 * after the work, and a person can frame anything with the frame tool. So this is
 * not a second structure to maintain — it is the board's own, read back in
 * reading order.
 *
 * Clicking an entry centres the viewport on it. It does not zoom: a table of
 * contents that changed your scale every time you used it would be a different
 * kind of navigation, and the minimap is already that.
 */
export function BoardOutlinePanel({
  stage,
  open,
  onClose,
}: {
  stage: StageHandle | null;
  open: boolean;
  onClose: () => void;
}) {
  const [frames, setFrames] = useState<OutlineEntry[]>([]);

  // The overview subscription is how the chrome learns the scene changed: it
  // already carries the frames, so the panel does not need a second pipeline.
  useEffect(() => {
    if (!open || !stage) return;

    return stage.subscribeOverview((overview) => setFrames(overview.frames));
  }, [open, stage]);

  // `onClose` is expected to be stable (the board screen memoises it): this
  // screen re-renders on every collaborator's pointer move, and re-binding a
  // document listener per move would be a cost paid for nothing.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label="Board sections"
      className="absolute top-3 left-3 z-30 max-h-[70dvh] w-[240px] overflow-y-auto rounded-panel border border-line bg-glass p-2 shadow-floating backdrop-blur-md"
    >
      <div className="flex items-baseline justify-between px-0.5">
        <p className="text-[11px] font-medium tracking-[0.08em] text-muted uppercase">
          Sections
        </p>
        <span className="font-mono text-[10px] tabular-nums text-muted">
          {frames.length}
        </span>
      </div>

      {frames.length === 0 ? (
        <p className="mt-1.5 px-0.5 text-[11px] leading-relaxed text-secondary">
          This board has no sections yet. A frame is a section — the agent draws
          one per part of a request, and the frame tool makes one anywhere.
        </p>
      ) : (
        <ul className="mt-1.5 space-y-0.5">
          {frames.map((frame) => (
            <li key={frame.id}>
              <button
                type="button"
                onClick={() =>
                  stage?.centerOn(
                    frame.bounds.x + frame.bounds.width / 2,
                    frame.bounds.y + frame.bounds.height / 2,
                  )
                }
                title={`Go to ${frame.name}`}
                className="flex w-full items-baseline justify-between gap-2 rounded-control px-1.5 py-1 text-left transition-colors hover:bg-surface-active"
              >
                <span className="min-w-0 truncate text-[12px]">{frame.name}</span>
                <span className="shrink-0 font-mono text-[9px] tabular-nums text-muted">
                  {frame.elementCount}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
