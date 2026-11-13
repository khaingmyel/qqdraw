"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  fitBox,
  padBox,
  toMapBox,
  toScenePoint,
  unionBox,
  type BoardBox,
  type BoardOverview,
} from "@/lib/board-overview";
import type { StageHandle } from "./excalidraw-stage";

/** Fixed map size in CSS px, so the map can be laid out without measuring. */
const MAP_WIDTH = 156;
const MAP_HEIGHT = 104;
/** Breathing room around the content, as a fraction of its larger side. */
const WORLD_PAD = 0.08;
/** Arrow keys move the viewport by this fraction of a screen. */
const KEY_STEP = 0.25;

/**
 * What the map is fitted to: everything on the board *plus* wherever the
 * viewport is. Including the viewport means panning off into empty space still
 * shows the viewport rectangle — otherwise it would slide out of its own map.
 */
function fit(overview: BoardOverview) {
  const world = padBox(
    unionBox(overview.content, overview.visible),
    WORLD_PAD,
  );
  return { overview, world, transform: fitBox(world, MAP_WIDTH, MAP_HEIGHT) };
}

type Fitted = ReturnType<typeof fit>;

/**
 * Board overview (minimap) with its on/off toggle.
 *
 * Lives in the app, not the canvas fork: it is built entirely from the public
 * imperative API — scene elements plus scroll and zoom — so it needs nothing from
 * Excalidraw's internals and the fork stays untouched.
 *
 * Draws the panel and its toggle only. The bottom-right cluster that positions
 * them lives in `board-screen.tsx`, next to the shortcut sheet's button.
 *
 * Achromatic by design (see `docs/design-system.md` §5): elements are muted
 * blocks, the viewport is the only thing drawn in ink.
 */
export function BoardMinimap({
  stage,
  open,
  onToggle,
}: {
  stage: StageHandle | null;
  open: boolean;
  onToggle: () => void;
}) {
  const [overview, setOverview] = useState<BoardOverview | null>(null);
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    // Only while it is open: a closed minimap costs the canvas nothing, because
    // `scheduleOverview` returns immediately when nobody is listening.
    if (!stage || !open) return;

    // Pushes the current geometry immediately, then again on every scene or
    // viewport change, so reopening never shows a stale frame.
    return stage.subscribeOverview(setOverview);
  }, [stage, open]);

  const fitted: Fitted | null = overview ? fit(overview) : null;

  const panTo = useCallback(
    (fitted: Fitted, mapX: number, mapY: number) => {
      if (!stage) return;
      const scene = toScenePoint(mapX, mapY, fitted.world, fitted.transform);
      stage.centerOn(scene.x, scene.y);
    },
    [stage],
  );

  const panFromPointer = useCallback(
    (event: ReactPointerEvent<SVGSVGElement>) => {
      const svg = svgRef.current;
      if (!svg || !fitted) return;

      // The element is MAP_WIDTH × MAP_HEIGHT CSS px, but a zoomed page or a
      // fractional device pixel ratio makes that not exactly true, so map from
      // the measured box instead of assuming 1:1.
      const rect = svg.getBoundingClientRect();
      panTo(
        fitted,
        ((event.clientX - rect.left) / rect.width) * MAP_WIDTH,
        ((event.clientY - rect.top) / rect.height) * MAP_HEIGHT,
      );
    },
    [fitted, panTo],
  );

  const panByKeys = useCallback(
    (event: ReactKeyboardEvent<SVGSVGElement>) => {
      if (!fitted) return;

      const step = event.shiftKey ? KEY_STEP * 3 : KEY_STEP;
      const dx =
        event.key === "ArrowLeft"
          ? -step
          : event.key === "ArrowRight"
            ? step
            : 0;
      const dy =
        event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      if (dx === 0 && dy === 0) return;

      event.preventDefault();
      // The canvas has its own arrow-key handling; this control owns the keys
      // while it holds focus.
      event.stopPropagation();

      const { visible } = fitted.overview;
      stage?.centerOn(
        visible.x + visible.width * (0.5 + dx),
        visible.y + visible.height * (0.5 + dy),
      );
    },
    [fitted, stage],
  );

  const viewport: BoardBox | null = fitted
    ? toMapBox(fitted.overview.visible, fitted.world, fitted.transform)
    : null;

  return (
    <>
      {open && fitted && viewport ? (
        <div className="overflow-hidden rounded-panel border border-line bg-glass shadow-floating backdrop-blur-md">
          <div className="flex h-7 items-center justify-between border-b border-line pl-2.5 pr-1">
            <span className="font-mono text-[10px] uppercase tracking-wide text-muted">
              Overview
            </span>
            <button
              type="button"
              onClick={onToggle}
              aria-label="Hide minimap"
              className="grid size-5 place-items-center rounded-control text-muted transition-colors hover:bg-surface-active hover:text-ink"
            >
              <svg
                width="10"
                height="10"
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

          <div className="p-2">
            <svg
              ref={svgRef}
              width={MAP_WIDTH}
              height={MAP_HEIGHT}
              viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
              role="group"
              aria-label="Board overview: drag or use the arrow keys to move the viewport"
              tabIndex={0}
              data-minimap-map=""
              onPointerDown={(event) => {
                event.preventDefault();
                // `preventDefault` also suppresses the implicit focus.
                event.currentTarget.focus();
                event.currentTarget.setPointerCapture(event.pointerId);
                setDragging(true);
                panFromPointer(event);
              }}
              onPointerMove={(event) => {
                if (dragging) panFromPointer(event);
              }}
              onPointerUp={(event) => {
                event.currentTarget.releasePointerCapture(event.pointerId);
                setDragging(false);
              }}
              onPointerCancel={() => setDragging(false)}
              onKeyDown={panByKeys}
              className={`block touch-none rounded-card bg-canvas outline-none focus-visible:ring-1 focus-visible:ring-ink ${
                dragging ? "cursor-grabbing" : "cursor-grab"
              }`}
            >
              {fitted.overview.elements.map((element) => {
                const box = toMapBox(element, fitted.world, fitted.transform);
                // A single sticky note is a hairline at board scale, and a
                // zero-width rect would not paint at all.
                return (
                  <rect
                    key={element.id}
                    data-overview-element=""
                    x={box.x}
                    y={box.y}
                    width={Math.max(1, box.width)}
                    height={Math.max(1, box.height)}
                    className="fill-muted"
                    fillOpacity={0.45}
                  />
                );
              })}

              <rect
                data-overview-viewport=""
                x={viewport.x}
                y={viewport.y}
                width={Math.max(2, viewport.width)}
                height={Math.max(2, viewport.height)}
                className="stroke-ink"
                fill="currentColor"
                fillOpacity={0.04}
                strokeWidth={1.25}
              />
            </svg>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        onClick={onToggle}
        aria-pressed={open}
        aria-label={open ? "Hide minimap" : "Show minimap"}
        title={open ? "Hide minimap" : "Show minimap"}
        data-minimap-toggle=""
        className={`grid size-7 place-items-center rounded-control border border-line shadow-floating backdrop-blur-md transition-colors ${
          open
            ? "bg-surface-active text-ink"
            : "bg-glass text-secondary hover:bg-surface-active hover:text-ink"
        }`}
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
          <rect x="3.75" y="4.25" width="16.5" height="15.5" rx="2.5" />
          <path d="M3.75 12h16.5M12 4.25v15.5" />
        </svg>
      </button>
    </>
  );
}
