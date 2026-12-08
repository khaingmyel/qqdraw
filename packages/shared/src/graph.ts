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
  const view = fitPlot([{ points }], { xMin, xMax });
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
  };
}

function recognitionOf(customData: unknown): {
  kind?: unknown;
  role?: unknown;
  expression?: unknown;
  variables?: unknown;
  values?: unknown;
  view?: { xMin?: unknown; xMax?: unknown };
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
    view?: { xMin?: unknown; xMax?: unknown };
  };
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

  return {
    ...base,
    qqdraw: {
      ...qqdraw,
      recognition: {
        ...recognition,
        values: spec.values,
        view: { xMin: spec.xMin, xMax: spec.xMax },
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
