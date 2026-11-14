"use client";

import { useEffect, useRef, useState } from "react";
import type { BoardVisibility } from "@qqdraw/shared";
import { useTheme } from "@/components/theme/theme-provider";
import type { ExportFormat } from "./excalidraw-stage";

/**
 * The header's second row, folded into one control.
 *
 * Nine controls fit a desktop header and do not fit a phone: at 390px the title
 * was down to twelve pixels with everything still in the bar. Below `lg` the
 * three that are about the file and the account rather than the drawing —
 * download, visibility, appearance — move in here, which is what gives the
 * title its width back on a tablet and a phone.
 *
 * A menu rather than a drawer: these are three occasional choices, not a
 * surface, and the panel is anchored where the trigger is so the thumb that
 * opened it can reach every row.
 */
export function BoardHeaderMenu({
  visibility,
  canManage,
  visibilityPending,
  onToggleVisibility,
  onExport,
  outlineOpen,
  onToggleOutline,
}: {
  visibility: BoardVisibility;
  canManage: boolean;
  visibilityPending: boolean;
  onToggleVisibility: () => void;
  onExport: (format: ExportFormat) => void;
  outlineOpen: boolean;
  onToggleOutline: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { mode, toggle } = useTheme();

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

  const isPrivate = visibility === "private";
  const dark = mode === "dark";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((on) => !on)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="More board actions"
        title="More board actions"
        className="grid size-7 place-items-center rounded-control border border-line text-secondary transition-colors hover:bg-surface-active hover:text-ink"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="5" cy="12" r="1" />
          <circle cx="12" cy="12" r="1" />
          <circle cx="19" cy="12" r="1" />
        </svg>
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="More board actions"
          className="absolute top-9 right-0 z-30 w-[240px] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-panel border border-line bg-surface p-1 shadow-floating"
        >
          <p
            role="presentation"
            className="px-2 py-1 font-mono text-[10px] tracking-[0.08em] text-muted uppercase"
          >
            Download
          </p>

          {(
            [
              ["png", "PNG"],
              ["svg", "SVG"],
              ["json", "Scene file"],
            ] as const
          ).map(([format, label]) => (
            <button
              key={format}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onExport(format);
              }}
              className="block w-full rounded-control px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-surface-active"
            >
              {label}
            </button>
          ))}

          <div role="separator" className="my-1 h-px bg-line" />

          {/* The sections panel belongs to the board, not to this menu, so it
              can be reached from here without the panel closing behind it. */}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onToggleOutline();
            }}
            className="block w-full rounded-control px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-surface-active"
          >
            {outlineOpen ? "Hide sections" : "Sections"}
          </button>
<div role="separator" className="my-1 h-px bg-line" />

          {/* The current access rule before the control that changes it: a menu
              that only says "Make public" never states what the board is now. */}
          <p
            role="presentation"
            className="px-2 pt-1 pb-0.5 text-[11px] leading-relaxed text-secondary"
          >
            {isPrivate
              ? canManage
                ? "Private — only you and invited members can open this."
                : "Private — only the owner and invited members can open this."
              : "Public — anyone with the link can open this."}
          </p>

          {canManage ? (
            <button
              type="button"
              role="menuitem"
              disabled={visibilityPending}
              onClick={() => {
                setOpen(false);
                onToggleVisibility();
              }}
              className="block w-full rounded-control px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-surface-active disabled:opacity-50"
            >
              Make {isPrivate ? "public" : "private"}
            </button>
          ) : null}

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              toggle();
            }}
            className="block w-full rounded-control px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-surface-active"
          >
            {dark ? "Light appearance" : "Dark appearance"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
