"use client";

import type { GridStyle } from "@excalidraw/excalidraw/types";

/**
 * The canvas background pattern, remembered per browser.
 *
 * Like the minimap, this is a property of your screen rather than of the
 * drawing: a board should not look different to two people because one of them
 * prefers dots. The choice lives beside the other `qqdraw-` preferences and
 * never travels with the scene — the canvas fork excludes `gridStyle` from the
 * room's appState for exactly that reason.
 *
 * `enabled` is stored separately from `style` so that choosing Plain and later
 * turning the grid back on (via the menu, or Ctrl+') returns to the lattice you
 * had instead of silently reverting to rules.
 */

const CANVAS_GRID_KEY = "qqdraw-canvas-grid-v1";

export type StoredCanvasGrid = {
  enabled: boolean;
  style: GridStyle;
};

const FALLBACK: StoredCanvasGrid = { enabled: false, style: "lines" };

export function readStoredCanvasGrid(): StoredCanvasGrid {
  try {
    const raw = window.localStorage.getItem(CANVAS_GRID_KEY);
    if (!raw) return FALLBACK;

    const parsed = JSON.parse(raw) as Partial<StoredCanvasGrid> | null;
    // Storage is user-writable: anything unexpected means "plain canvas".
    if (!parsed || typeof parsed.enabled !== "boolean") return FALLBACK;

    return {
      enabled: parsed.enabled,
      style: parsed.style === "dots" ? "dots" : "lines",
    };
  } catch {
    // Private mode, storage disabled, or a hand-edited value.
    return FALLBACK;
  }
}

export function writeStoredCanvasGrid(grid: StoredCanvasGrid): void {
  try {
    window.localStorage.setItem(CANVAS_GRID_KEY, JSON.stringify(grid));
  } catch {
    // Same as above: the choice simply doesn't survive the session.
  }
}
