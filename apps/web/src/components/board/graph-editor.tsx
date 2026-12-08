"use client";

import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import { defaultGraphValues, type GraphSpec } from "@qqdraw/shared";
import { GRAPH_SLIDER, graphPreview } from "@/lib/artifact/graph";
import type { StageGraph } from "./excalidraw-stage";

/**
 * The graph editor: one slider per parameter, a live curve, commit on close.
 *
 * Nothing is written while a slider moves. The curve is re-sampled here on
 * every input so the person sees where it is going, but the board is only
 * touched when they press Apply — a drag must not become sixty element
 * versions and sixty broadcasts.
 */

const BUTTON =
  "pointer-events-auto inline-flex h-7 items-center justify-center rounded-control border border-line bg-glass px-3 text-xs text-secondary shadow-floating backdrop-blur-md transition-colors hover:bg-surface-active hover:text-ink disabled:cursor-not-allowed disabled:text-muted disabled:hover:bg-glass disabled:hover:text-muted";

function startingValues(spec: GraphSpec): Record<string, number> {
  return { ...defaultGraphValues(spec.variables), ...spec.values };
}

function formatValue(value: number): string {
  return Number(value.toFixed(2)).toString();
}

export function GraphEditor({
  graph,
  onClose,
  onCommit,
}: {
  graph: StageGraph;
  onClose: () => void;
  onCommit: (spec: GraphSpec) => void;
}): JSX.Element {
  const [values, setValues] = useState<Record<string, number>>(() =>
    startingValues(graph.spec),
  );

  const spec = useMemo<GraphSpec>(
    () => ({ ...graph.spec, values }),
    [graph.spec, values],
  );
  const preview = useMemo(
    () => graphPreview(spec, graph.latex),
    [spec, graph.latex],
  );

  // Escape is the board's own "put that away" key; leaving without Apply must
  // change nothing, so it only closes.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const setValue = useCallback((name: string, value: number) => {
    setValues((current) => ({ ...current, [name]: value }));
  }, []);

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex justify-center px-3 max-sm:bottom-[11rem] [@media(max-height:34rem)]:bottom-[11rem]">
      <section
        role="dialog"
        aria-label="Graph editor"
        className="pointer-events-none flex w-full max-w-[22rem] flex-col gap-2 rounded-panel border border-line bg-glass px-3 py-2 shadow-floating backdrop-blur-md"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-mono text-[11px] text-secondary">
            {graph.spec.expression}
          </span>
          <span className="font-mono text-[10px] text-muted">graph</span>
        </div>

        <div className="pointer-events-auto flex min-h-[6rem] items-center justify-center rounded-control bg-canvas/60">
          {preview ? (
            <img
              src={preview.dataUrl}
              alt="Graph preview"
              width={preview.width}
              height={preview.height}
              className="h-auto max-h-40 w-auto max-w-full"
            />
          ) : (
            <p className="px-2 text-center font-mono text-[10px] text-muted">
              This expression has no curve at these values.
            </p>
          )}
        </div>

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
                  value={values[name] ?? 0}
                  onChange={(event) =>
                    setValue(name, Number(event.target.value))
                  }
                  className="min-w-0 flex-1"
                  aria-label={`Value of ${name}`}
                />
                <span className="w-10 shrink-0 text-right tabular-nums">
                  {formatValue(values[name] ?? 0)}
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
