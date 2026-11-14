"use client";

import { useEffect, useRef, useState } from "react";
import type { ExportFormat } from "./excalidraw-stage";

const CHOICES: { format: ExportFormat; label: string; hint: string }[] = [
  {
    format: "png",
    label: "PNG",
    hint: "A picture of the whole board, whatever is on screen",
  },
  { format: "svg", label: "SVG", hint: "Vector, with the scene embedded" },
  {
    format: "json",
    label: "Scene file",
    hint: "Opens again in this canvas, editable",
  },
];

function DownloadGlyph() {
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
      <path d="M12 4v10m0 0l-3.5-3.5M12 14l3.5-3.5" />
      <path d="M5 17v2.5h14V17" />
    </svg>
  );
}

/**
 * Downloads the board. Client-side, and only client-side.
 *
 * The bytes come from this tab's renderer, not from the server: the room holds
 * elements, not pictures. That is also why export is the one surface here with no
 * agent equivalent — there is nothing for the agent to hand back, and a "the
 * agent exported your board" message would be a lie about where the file went.
 */
export function ExportMenu({
  onExport,
}: {
  onExport: (format: ExportFormat) => void;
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
        aria-haspopup="menu"
        title="Download this board"
        className="inline-flex h-7 items-center gap-1.5 rounded-control border border-line px-2.5 text-xs font-medium transition-colors hover:bg-surface-active"
      >
        <DownloadGlyph />
        <span className="hidden md:inline">Export</span>
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Export"
          className="absolute top-9 right-0 z-30 w-[240px] overflow-hidden rounded-panel border border-line bg-surface p-1 shadow-floating"
        >
          {CHOICES.map((choice) => (
            <button
              key={choice.format}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onExport(choice.format);
              }}
              className="block w-full rounded-control px-2 py-1.5 text-left transition-colors hover:bg-surface-active"
            >
              <span className="block text-[12px] font-medium">
                {choice.label}
              </span>
              <span className="mt-0.5 block text-[11px] leading-snug text-secondary">
                {choice.hint}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
