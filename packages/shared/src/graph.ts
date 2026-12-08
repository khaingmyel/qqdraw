import { compileExpression } from "./expression";
import {
  PLOT_SIZE,
  fitPlot,
  plotSvg,
  sampleCurve,
  splitSeries,
  type PlotView,
} from "./plot";

/**
 * A graph as it is stored on the element and re-drawn in the editor.
 *
 * `values` is the state a slider changes: the parameter names are fixed by the
 * equation, but their numbers are the person's to move. `xMin`/`xMax` are the
 * window; the y-range is fitted from the samples, so a parameter change never
 * needs to guess an axis.
 *
 * Both the server (first draw) and the browser (before commit) call
 * `renderGraph`, so a reopened graph looks exactly like the one that was drawn.
 */

export const GRAPH_VIEW = { xMin: -10, xMax: 10 } as const;

export type GraphSpec = {
  /** The right-hand side in the shared expression language. */
  expression: string;
  /** Parameter names, in the order the answer gave them. */
  variables: string[];
  /** Current value of each parameter. */
  values: Record<string, number>;
  xMin: number;
  xMax: number;
  /**
   * The y window, when the person zoomed to one.
   *
   * Absent means "fit the curve": the first draw fits the samples, and so does
   * every later render until someone pans or zooms the plot. Both ends travel
   * together, because half a window is not a window.
   */
  yMin?: number;
  yMax?: number;
};

export type GraphRender = {
  svg: string;
  width: number;
  height: number;
  view: PlotView;
};

/** A parameter starts at 1: a curve that is visibly a curve, not the x-axis. */
export function defaultGraphValues(
  variables: readonly string[],
): Record<string, number> {
  const values: Record<string, number> = {};
  for (const name of variables) values[name] = 1;
  return values;
}

/**
 * How far a window may be zoomed in.
 *
 * Below this a tick is finer than anything a person can read, and the curve is
 * one sample wide. The limit is on the span, not on a scale factor, so a wheel
 * that keeps turning cannot walk the view somewhere it cannot come back from.
 */
const MIN_GRAPH_SPAN = 1e-4;

/** And how far out: past this the numbers stop being readable. */
const MAX_GRAPH_SPAN = 1e6;

/**
 * The same window moved by a scene distance.
 *
 * Positive `dx`/`dy` move the window — not the picture — so a drag whose finger
 * went right passes a negative `dx`. The centre is kept inside a bound so that
 * a long pan cannot drift into numbers that overflow the ticks.
 */
export function panGraphWindow(
  view: PlotView,
  dx: number,
  dy: number,
): PlotView {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return view;

  const [xMin, xMax] = shiftRange(view.xMin, view.xMax, dx);
  const [yMin, yMax] = shiftRange(view.yMin, view.yMax, dy);
  return { xMin, xMax, yMin, yMax };
}

/**
 * The same window scaled about one scene point, which stays where it was.
 *
 * `factor` above 1 zooms in. Both axes scale together: a curve zoomed on x but
 * not y is a different function, not a closer look at this one.
 */
export function zoomGraphWindow(
  view: PlotView,
  factor: number,
  at: { x: number; y: number },
): PlotView {
  if (!Number.isFinite(factor) || factor <= 0) return view;

  const [xMin, xMax] = scaleRange(view.xMin, view.xMax, factor, at.x);
  const [yMin, yMax] = scaleRange(view.yMin, view.yMax, factor, at.y);
  return { xMin, xMax, yMin, yMax };
}

function shiftRange(min: number, max: number, delta: number): [number, number] {
  const half = (max - min) / 2;
  const limit = Math.max(0, MAX_GRAPH_SPAN - half);
  const centre = clamp((min + max) / 2 + delta, -limit, limit);
  return [centre - half, centre + half];
}

function scaleRange(
  min: number,
  max: number,
  factor: number,
  anchor: number,
): [number, number] {
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) return [min, max];

  const target = clamp(span / factor, MIN_GRAPH_SPAN, MAX_GRAPH_SPAN);
  const ratio = target / span;
  // An anchor outside the window would drag the view toward itself; the window
  // keeps its own edge instead.
  const at = clamp(anchor, min, max);

  return [at - (at - min) * ratio, at + (max - at) * ratio];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The curve's value at one x, for a readout under the pointer.
 *
 * The same compile-and-evaluate path `renderGraph` takes, so a hovered point
 * cannot disagree with the line drawn beneath it. `null` is "no value here",
 * which is also where the curve is undefined.
 */
export function graphValueAt(spec: GraphSpec, x: number): number | null {
  if (!Number.isFinite(x)) return null;

  let compiled: ReturnType<typeof compileExpression>;
  try {
    compiled = compileExpression(spec.expression, spec.variables);
  } catch {
    return null;
  }
  if (compiled === null) return null;

  const values = { ...defaultGraphValues(spec.variables), ...spec.values };
  const y = compiled.evaluate({ ...values, x });
  return typeof y === "number" && Number.isFinite(y) ? y : null;
}

/**
 * Renders one curve from a spec.
 *
 * `null` means there is no curve to draw: the expression is not a function of
 * x, every sample was undefined, or the whole line fell outside the view. The
 * caller sets the equation and skips the image, rather than drawing an empty
 * frame.
 */
export function renderGraph(
  spec: GraphSpec,
  options: { grid?: boolean; title?: string } = {},
): GraphRender | null {
  let compiled: ReturnType<typeof compileExpression>;
  try {
    compiled = compileExpression(spec.expression, spec.variables);
  } catch {
    return null;
  }
  if (compiled === null) return null;

  // Declared parameters missing from `values` fall back to the same default the
  // first draw used, so an older element cannot crash the editor.
  const values = { ...defaultGraphValues(spec.variables), ...spec.values };
  const evaluate = (x: number): number | null =>
    compiled === null ? null : compiled.evaluate({ ...values, x });

  const xMin = finiteOr(spec.xMin, GRAPH_VIEW.xMin);
  const xMax = finiteOr(spec.xMax, GRAPH_VIEW.xMax);
  const points = sampleCurve(evaluate, xMin, xMax);
  // A window the person zoomed to is theirs; only a spec that never left the
  // fitter asks for one to be chosen.
  const explicitY = yWindowOf(spec);
  const view: PlotView =
    explicitY === null
      ? fitPlot([{ points }], { xMin, xMax })
      : { xMin, xMax, ...explicitY };
  const runs = splitSeries(points, view);
  if (runs.length === 0) return null;

  const drawn = plotSvg(
    runs.map((run) => ({ points: run })),
    view,
    { size: PLOT_SIZE, grid: options.grid, title: options.title },
  );

  return { ...drawn, view };
}

/**
 * The graph a plot element carries, or `null` when it is not one.
 *
 * Tolerant by design: `customData` is arbitrary JSON from another tab, and a
 * malformed spec should mean "not a graph" rather than an exception inside a
 * double-click handler. A missing value falls back to the default so an element
 * written before sliders existed still opens.
 */
export function graphSpecFromCustomData(customData: unknown): GraphSpec | null {
  const recognition = recognitionOf(customData);
  if (recognition === null) return null;
  if (recognition.kind !== "equation") return null;
  // Only the curve is editable. The set equation shares `kind` but not `role`,
  // and rewriting it with a plot would destroy the line the person asked for.
  if (recognition.role !== "plot") return null;

  const expression = recognition.expression;
  const variables = recognition.variables;
  if (typeof expression !== "string" || expression.trim().length === 0) {
    return null;
  }
  if (!Array.isArray(variables)) return null;

  return {
    expression,
    variables: variables.filter(
      (name): name is string => typeof name === "string",
    ),
    values: numberRecord(recognition.values),
    xMin: finiteOr(recognition.view?.xMin, GRAPH_VIEW.xMin),
    xMax: finiteOr(recognition.view?.xMax, GRAPH_VIEW.xMax),
    ...(yWindowOf(recognition) ?? {}),
  };
}

function recognitionOf(customData: unknown): {
  kind?: unknown;
  role?: unknown;
  expression?: unknown;
  variables?: unknown;
  values?: unknown;
  view?: { xMin?: unknown; xMax?: unknown; yMin?: unknown; yMax?: unknown };
  yMin?: unknown;
  yMax?: unknown;
} | null {
  if (typeof customData !== "object" || customData === null) return null;
  const qqdraw = (customData as { qqdraw?: unknown }).qqdraw;
  if (typeof qqdraw !== "object" || qqdraw === null) return null;
  const recognition = (qqdraw as { recognition?: unknown }).recognition;
  if (typeof recognition !== "object" || recognition === null) return null;
  return recognition as {
    kind?: unknown;
    role?: unknown;
    expression?: unknown;
    variables?: unknown;
    values?: unknown;
    view?: { xMin?: unknown; xMax?: unknown; yMin?: unknown; yMax?: unknown };
    yMin?: unknown;
    yMax?: unknown;
  };
}

/**
 * A usable y window from either place it can travel: beside the x range on the
 * spec, or inside the element's stored `view`.
 *
 * One bound without the other, a non-number, or an empty range is not a window:
 * the curve is better fitted than clipped to a mistake.
 */
function yWindowOf(carrying: {
  yMin?: unknown;
  yMax?: unknown;
  view?: { yMin?: unknown; yMax?: unknown };
}): { yMin: number; yMax: number } | null {
  const yMin = carrying.yMin ?? carrying.view?.yMin;
  const yMax = carrying.yMax ?? carrying.view?.yMax;
  if (typeof yMin !== "number" || typeof yMax !== "number") return null;
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) return null;
  if (yMax <= yMin) return null;
  return { yMin, yMax };
}

function numberRecord(value: unknown): Record<string, number> {
  const values: Record<string, number> = {};
  if (typeof value !== "object" || value === null) return values;

  for (const [name, entry] of Object.entries(value)) {
    if (typeof entry === "number" && Number.isFinite(entry)) {
      values[name] = entry;
    }
  }
  return values;
}

/**
 * The element customData after a slider move, with everything else preserved.
 *
 * The shape of `customData.qqdraw` is the server's to define; this only rewrites
 * the two fields the editor owns, so a future field added beside `recognition`
 * survives a commit.
 */
export function graphCustomData(
  customData: unknown,
  spec: GraphSpec,
): Record<string, unknown> {
  const base = recordOrEmpty(customData);
  const qqdraw = recordOrEmpty(base.qqdraw);
  const recognition = recordOrEmpty(qqdraw.recognition);
  const view: Record<string, number> = {
    xMin: spec.xMin,
    xMax: spec.xMax,
  };
  // Written only when the window is the person's; a missing y is "fit it", and
  // leaving the keys out is how a reset says so.
  const y = yWindowOf(spec);
  if (y !== null) {
    view.yMin = y.yMin;
    view.yMax = y.yMax;
  }

  return {
    ...base,
    qqdraw: {
      ...qqdraw,
      recognition: {
        ...recognition,
        values: spec.values,
        view,
      },
    },
  };
}

function recordOrEmpty(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : fallback;
}
