"use client";

import {
  SCAFFOLDS,
  type ScaffoldFamily,
  type ScaffoldOption,
  type ScaffoldTemplate,
} from "@qqdraw/shared";
import { useEffect, useRef, useState } from "react";

/** What each family is, in a person's words rather than a builder's. */
const FAMILY_LABEL: Record<ScaffoldFamily, string> = {
  columns: "Columns",
  axes: "Two measures",
  radial: "Around a centre",
  spine: "Cause and effect",
};

/**
 * What the board will actually say, in the order it says it: the columns, the
 * branches, the bones — or a 2×2's corners, which is all a matrix has.
 */
function headingsOf(entry: ScaffoldOption): string {
  const corners = entry.corners;
  const words = corners
    ? [corners.tl, corners.tr, corners.bl, corners.br]
    : entry.sections;
  return words.join(" · ");
}

const GLYPH_BUTTON =
  "inline-flex h-7 items-center gap-1.5 rounded-control border border-line px-2.5 text-xs font-medium transition-colors hover:bg-surface-active disabled:opacity-50 disabled:hover:bg-transparent";

function GridGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="7" height="16" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </svg>
  );
}

/**
 * The templates a board can open with.
 *
 * One catalog with two producers: the agent picks from this list when a person
 * describes a workshop, and this panel offers the same list when a person would
 * rather point than describe. Picking one asks the room to draw it — the same
 * turn, the same cursors, the same undo — but the turn carries the plan, so no
 * model is asked to decide a layout that is already decided.
 *
 * The panel is honest about what it is: it draws the frame and the headings, and
 * the notes in them are the person's (or the agent's, if they ask afterwards).
 */
export function TemplateGallery({
  busy,
  onPick,
}: {
  /** A turn is already running: the room refuses a second one. */
  busy: boolean;
  onPick: (template: ScaffoldTemplate) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((on) => !on)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Open a template: a retro, a kanban, a SWOT and more"
        className={GLYPH_BUTTON}
      >
        <GridGlyph />
        <span className="hidden md:inline">Templates</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Templates"
          className="absolute top-9 right-0 z-30 max-h-[calc(100dvh-4rem)] w-[480px] overflow-y-auto rounded-panel border border-line bg-surface p-3 shadow-floating max-lg:fixed max-lg:top-[3.25rem] max-lg:right-3 max-lg:w-[min(480px,calc(100vw-1.5rem))] max-lg:max-h-[calc(100dvh-4.5rem)]"
        >
          <div className="flex items-baseline justify-between">
            <p className="text-[11px] font-medium tracking-[0.08em] text-muted uppercase">
              Start a board
            </p>
            <span className="font-mono text-[10px] tabular-nums text-muted">
              {SCAFFOLDS.length}
            </span>
          </div>

          <p className="mt-1 text-[11px] leading-relaxed text-secondary">
            Drawn where you are looking: the frame, the headings, a prompt under
            each and how to run it. Fill the notes in yourself, or ask the agent to.
          </p>

          {busy ? (
            <p className="mt-2 rounded-control border border-line-strong bg-surface-subtle px-2 py-1.5 text-[11px] text-secondary">
              The agent is still drawing. A template is a turn too, so this waits
              for the current one to finish — the rail above the composer has a
              stop button while the turn is yours.
            </p>
          ) : null}

          <ul className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
            {SCAFFOLDS.map((entry) => (
              <li key={entry.id} className="flex">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setOpen(false);
                    onPick(entry.id);
                  }}
                  title={entry.guide}
                  className="flex h-full w-full flex-col rounded-control border border-line px-2.5 py-2 text-left transition-colors hover:border-line-strong hover:bg-surface-active disabled:opacity-50 disabled:hover:bg-transparent"
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[12px] font-medium text-ink">
                      {entry.title}
                    </span>
                    <span className="shrink-0 font-mono text-[9px] tracking-[0.06em] text-muted uppercase">
                      {FAMILY_LABEL[entry.family]}
                    </span>
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-secondary">
                    {entry.summary}
                  </span>
                  <span className="mt-auto block truncate pt-1.5 font-mono text-[10px] text-muted">
                    {headingsOf(entry)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
