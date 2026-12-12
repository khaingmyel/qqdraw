"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  GRAPH_VIEW,
  PLOT_PADDING,
  defaultGraphValues,
  graphValueAt,
  panGraphWindow,
  zoomGraphWindow,
  type GraphSpec,
  type PlotView,
} from "@qqdraw/shared";
import {
  GRAPH_SLIDER,
  graphPreview,
  type GraphPreview,
} from "@/lib/artifact/graph";
import type { StageGraph } from "./excalidraw-stage";

/**
 * The graph editor: a slider per parameter and a curve you can move.
 *
 * Nothing is written while a slider moves or the view is panned. The curve is
 * re-sampled here on every input so the person sees where it is going, but the
 * board is only touched when they press Apply — a drag must not become sixty
 * element versions and sixty broadcasts.
 *
 * The window is part of what Apply writes. Pan and zoom change the x range and
 * now also pin the y range; a spec with no y range is one nobody has zoomed, and
 * `renderGraph` fits it, which is how the first draw behaves.
 */

const BUTTON =
  "pointer-events-auto inline-flex h-7 items-center justify-center rounded-control border border-line bg-glass px-3 text-xs text-secondary shadow-floating backdrop-blur-md transition-colors hover:bg-surface-active hover:text-ink disabled:cursor-not-allowed disabled:text-muted disabled:hover:bg-glass disabled:hover:text-muted";

const ZOOM_BUTTON =
  "pointer-events-auto inline-flex h-6 min-w-6 items-center justify-center rounded-control border border-line bg-glass px-1 font-mono text-[10px] leading-none text-secondary shadow-floating backdrop-blur-md transition-colors hover:bg-surface-active hover:text-ink";

/** One press of + or −. Small enough that the view still feels continuous. */
const ZOOM_STEP = 1.4;

function startingValues(spec: GraphSpec): Record<string, number> {
  return { ...defaultGraphValues(spec.variables), ...spec.values };
}

function formatValue(value: number): string {
  return Number(value.toFixed(2)).toString();
}

/** The scene point under a client point, through the picture as it is displayed. */
function sceneAt(
  preview: GraphPreview,
  rect: DOMRect,
  clientX: number,
  clientY: number,
): { x: number; y: number; px: number; py: number } {
  const px = ((clientX - rect.left) / Math.max(1, rect.width)) * preview.width;
  const py = ((clientY - rect.top) / Math.max(1, rect.height)) * preview.height;

  const width = Math.max(1, preview.width - PLOT_PADDING * 2);
  const height = Math.max(1, preview.height - PLOT_PADDING * 2);
  const { view } = preview;

  return {
    px,
    py,
    x: view.xMin + ((px - PLOT_PADDING) / width) * (view.xMax - view.xMin),
    y: view.yMax - ((py - PLOT_PADDING) / height) * (view.yMax - view.yMin),
  };
}

/** Whether a point in SVG units is on the grid rather than in its margin. */
function insidePlot(
  size: { width: number; height: number },
  px: number,
  py: number,
): boolean {
  return (
    px >= PLOT_PADDING &&
    px <= size.width - PLOT_PADDING &&
    py >= PLOT_PADDING &&
    py <= size.height - PLOT_PADDING
  );
}

type Drag = {
  pointerId: number;
  /** The window the gesture started in; panning is measured from it, not the last frame. */
  view: PlotView;
  rect: DOMRect;
  startX: number;
  startY: number;
};

export function GraphEditor({
  graph,
  onClose,
  onCommit,
}: {
  graph: StageGraph;
  onClose: () => void;
  onCommit: (spec: GraphSpec) => void;
}): JSX.Element {
  const [spec, setSpec] = useState<GraphSpec>(() => ({
    ...graph.spec,
    values: startingValues(graph.spec),
  }));
  const [hover, setHover] = useState<{ x: number; y: number | null } | null>(
    null,
  );

  const preview = useMemo(
    () => graphPreview(spec, graph.latex),
    [spec, graph.latex],
  );

  const plotRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const wheelRef = useRef<((event: WheelEvent) => void) | null>(null);

  // Escape is the board's own "put that away" key; leaving without Apply must
  // change nothing, so it only closes.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const applyWindow = useCallback((next: PlotView) => {
    setSpec((current) => ({
      ...current,
      xMin: next.xMin,
      xMax: next.xMax,
      yMin: next.yMin,
      yMax: next.yMax,
    }));
  }, []);

  const setValue = useCallback((name: string, value: number) => {
    setSpec((current) => ({
      ...current,
      values: { ...current.values, [name]: value },
    }));
  }, []);

  const zoomBy = useCallback(
    (factor: number) => {
      if (preview === null) return;
      const view = preview.view;
      applyWindow(
        zoomGraphWindow(view, factor, {
          x: (view.xMin + view.xMax) / 2,
          y: (view.yMin + view.yMax) / 2,
        }),
      );
    },
    [preview, applyWindow],
  );

  // Dropping the y window is how the fitter is asked to run again; the x window
  // the person chose stays where it is.
  const fit = useCallback(() => {
    setSpec((current) => ({ ...current, yMin: undefined, yMax: undefined }));
  }, []);

  const reset = useCallback(() => {
    const home = {
      xMin: GRAPH_VIEW.xMin,
      xMax: GRAPH_VIEW.xMax,
      yMin: undefined,
      yMax: undefined,
    };
    setSpec((current) => ({ ...current, ...home }));
    setHover(null);
  }, []);

  // The wheel handler needs the current preview, and React's own `onWheel` is
  // passive — so the real listener is attached once below and reads this.
  useEffect(() => {
    wheelRef.current = (event: WheelEvent) => {
      if (preview === null) return;
      const image = imgRef.current;
      if (image === null) return;

      event.preventDefault();
      const at = sceneAt(preview, image.getBoundingClientRect(), event.clientX, event.clientY);
      // Exponential so a trackpad flick and a mouse notch both feel like zoom.
      const factor = Math.exp(-event.deltaY * 0.002);
      applyWindow(zoomGraphWindow(preview.view, factor, at));
    };
  }, [preview, applyWindow]);

  useEffect(() => {
    const element = plotRef.current;
    if (element === null) return;

    const onWheel = (event: WheelEvent) => wheelRef.current?.(event);
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (preview === null || event.button !== 0) return;
      // The zoom buttons float over the plot; a press on one is a click, not the
      // start of a pan (capture would steal the click that follows).
      if (
        event.target instanceof Element &&
        event.target.closest("[data-plot-controls]") !== null
      ) {
        return;
      }

      const image = imgRef.current;
      if (image === null) return;

      dragRef.current = {
        pointerId: event.pointerId,
        view: preview.view,
        rect: image.getBoundingClientRect(),
        startX: event.clientX,
        startY: event.clientY,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
      setHover(null);
    },
    [preview],
  );

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (preview === null) return;
      const image = imgRef.current;
      if (image === null) return;

      const drag = dragRef.current;
      if (drag !== null && drag.pointerId === event.pointerId) {
        // Dragging right moves the picture right, which moves the window left.
        const spanX = drag.view.xMax - drag.view.xMin;
        const spanY = drag.view.yMax - drag.view.yMin;
        const dx =
          -((event.clientX - drag.startX) / Math.max(1, drag.rect.width)) *
          spanX;
        const dy =
          ((event.clientY - drag.startY) / Math.max(1, drag.rect.height)) *
          spanY;
        applyWindow(panGraphWindow(drag.view, dx, dy));
        return;
      }

      const at = sceneAt(
        preview,
        image.getBoundingClientRect(),
        event.clientX,
        event.clientY,
      );
      setHover(
        insidePlot(preview, at.px, at.py)
          ? { x: at.x, y: graphValueAt(spec, at.x) }
          : null,
      );
    },
    [preview, applyWindow, spec],
  );

  const endDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;

    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  /**
   * The dot on the curve and the line down to the axis, in percentages of the
   * image box — the picture is scaled to the panel, so pixel offsets would drift.
   */
  const marker = useMemo(() => {
    if (preview === null || hover === null || hover.y === null) return null;

    const width = Math.max(1, preview.width - PLOT_PADDING * 2);
    const height = Math.max(1, preview.height - PLOT_PADDING * 2);
    const left =
      PLOT_PADDING +
      ((hover.x - preview.view.xMin) / (preview.view.xMax - preview.view.xMin)) *
        width;
    const top =
      PLOT_PADDING +
      height -
      ((hover.y - preview.view.yMin) / (preview.view.yMax - preview.view.yMin)) *
        height;
    if (!insidePlot(preview, left, top)) return null;

    return {
      left: `${(left / preview.width) * 100}%`,
      top: `${(top / preview.height) * 100}%`,
      guideTop: `${(PLOT_PADDING / preview.height) * 100}%`,
      guideHeight: `${((preview.height - PLOT_PADDING * 2) / preview.height) * 100}%`,
    };
  }, [hover, preview]);

  const readout =
    hover === null
      ? null
      : `x ${formatValue(hover.x)}  y ${hover.y === null ? "—" : formatValue(hover.y)}`;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-3 max-sm:bottom-[11rem] [@media(max-height:34rem)]:bottom-[11rem]">
      <section
        role="dialog"
        aria-label="Graph editor"
        className="pointer-events-none flex w-full max-w-[24rem] flex-col gap-2 rounded-panel border border-line bg-glass px-3 py-2 shadow-floating backdrop-blur-md"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-mono text-[11px] text-secondary">
            {graph.spec.expression}
          </span>
          <span className="font-mono text-[10px] text-muted">graph</span>
        </div>

        <div className="pointer-events-auto flex min-h-[6rem] items-center justify-center rounded-control bg-canvas/60 p-1">
          {preview ? (
            <div
              ref={plotRef}
              className="relative inline-block max-w-full cursor-grab touch-none select-none active:cursor-grabbing"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onPointerLeave={() => setHover(null)}
            >
              {/* A canvas-rendered graph as a data URL: next/image cannot
                  optimise a data URL, and this is not a network asset. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                ref={imgRef}
                src={preview.dataUrl}
                alt="Graph preview"
                width={preview.width}
                height={preview.height}
                draggable={false}
                onDoubleClick={reset}
                className="block h-auto max-h-56 w-auto max-w-full"
              />

              {marker !== null ? (
                <>
                  <span
                    aria-hidden
                    className="pointer-events-none absolute w-px bg-ink/20"
                    style={{
                      left: marker.left,
                      top: marker.guideTop,
                      height: marker.guideHeight,
                    }}
                  />
                  <span
                    aria-hidden
                    className="pointer-events-none absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink"
                    style={{ left: marker.left, top: marker.top }}
                  />
                </>
              ) : null}

              {readout !== null ? (
                <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-[3px] bg-canvas/85 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-secondary">
                  {readout}
                </span>
              ) : null}

              <div
                data-plot-controls
                className="absolute bottom-1 right-1 flex items-center gap-1"
              >
                <button
                  type="button"
                  onClick={() => zoomBy(1 / ZOOM_STEP)}
                  aria-label="Zoom out"
                  className={ZOOM_BUTTON}
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => zoomBy(ZOOM_STEP)}
                  aria-label="Zoom in"
                  className={ZOOM_BUTTON}
                >
                  +
                </button>
                <button
                  type="button"
                  onClick={fit}
                  aria-label="Fit the curve to the view"
                  className={ZOOM_BUTTON}
                >
                  fit
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 px-2 py-1">
              <p className="text-center font-mono text-[10px] leading-4 text-muted">
                {spec.yMin === undefined
                  ? "This expression has no curve at these values."
                  : "The curve is outside this window."}
              </p>
              {spec.yMin === undefined ? null : (
                <button
                  type="button"
                  onClick={fit}
                  aria-label="Fit the curve to the view"
                  className={ZOOM_BUTTON}
                >
                  fit
                </button>
              )}
              {/* Always offered: a window panned past the curve's domain needs
                  the x range back, and `fit` alone cannot give it. */}
              <button
                type="button"
                onClick={reset}
                aria-label="Reset the view"
                className={ZOOM_BUTTON}
              >
                reset
              </button>
            </div>
          )}
        </div>

        <p className="font-mono text-[10px] leading-4 text-muted">
          Drag to pan · scroll to zoom · double-click to reset
        </p>

        {graph.spec.variables.length > 0 ? (
          <div className="pointer-events-auto flex flex-col gap-1">
            {graph.spec.variables.map((name) => (
              <label
                key={name}
                className="flex items-center gap-2 font-mono text-[11px] text-secondary"
              >
                <span className="w-4 shrink-0 text-ink">{name}</span>
                <input
                  type="range"
                  min={GRAPH_SLIDER.min}
                  max={GRAPH_SLIDER.max}
                  step={GRAPH_SLIDER.step}
                  value={spec.values[name] ?? 0}
                  onChange={(event) =>
                    setValue(name, Number(event.target.value))
                  }
                  className="min-w-0 flex-1"
                  aria-label={`Value of ${name}`}
                />
                <span className="w-10 shrink-0 text-right tabular-nums">
                  {formatValue(spec.values[name] ?? 0)}
                </span>
              </label>
            ))}
          </div>
        ) : (
          <p className="font-mono text-[10px] text-muted">
            This graph has no variables to move.
          </p>
        )}

        <div className="flex items-center justify-end gap-1.5">
          <button type="button" onClick={onClose} className={BUTTON}>
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onCommit(spec)}
            disabled={preview === null}
            className={BUTTON}
          >
            Apply
          </button>
        </div>
      </section>
    </div>
  );
}
