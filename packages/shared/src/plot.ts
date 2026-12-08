/**
 * Sampling and drawing for recognised graphs.
 *
 * A plot is produced twice from the same code: once on the server when an
 * equation is first recognised, and again in the browser while a variable
 * slider moves. Keeping both on this module is what stops the two from
 * disagreeing about where the curve is.
 *
 * Everything here is pure and deterministic — no DOM, no clock, no random
 * ids — so the SVG for a given input is byte-identical every time. That is
 * also what makes it safe to snapshot and diff in a test.
 */

export type PlotPoint = readonly [number, number];

export type PlotSeries = { points: PlotPoint[]; color?: string };

export type PlotView = {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
};

export type PlotSize = { width: number; height: number };

/** The size an image element lands at; small enough to sit beside the ink. */
export const PLOT_SIZE: PlotSize = { width: 420, height: 320 };

const DEFAULT_SAMPLES = 600;

/** A jump taller than three-quarters of the view is an asymptote, not a slope. */
const SPLIT_FRACTION = 0.75;

/** Anything past this is a model's arithmetic going wrong, not a real value. */
const Y_LIMIT = 1e6;

/**
 * Margin between the plot's edge and its axes, in SVG units.
 *
 * Exported because a pointer has to be read against the same box the curve was
 * drawn in: the graph editor maps a cursor to an (x, y) with it.
 */
export const PLOT_PADDING = 28;
const TICK_DIVISIONS = 6;

const INK = "#1e1e1e";
const AXIS = "#868e96";
const GRID = "#dee2e6";
const TICK_TEXT = "#495057";
const FONT = "Helvetica, Arial, sans-serif";
const CLIP_ID = "plot-clip";

/**
 * Calls `evaluate` at `samples` evenly spaced x values.
 *
 * The first and last x are the range's exact ends rather than an accumulated
 * sum, so a caller can rely on `points[0][0] === xMin`. A throw or a
 * non-finite answer becomes `[x, NaN]` rather than being dropped: the gap is
 * information, and `splitSeries` decides what to do with it.
 */
export function sampleCurve(
  evaluate: (x: number) => number | null,
  xMin: number,
  xMax: number,
  samples: number = DEFAULT_SAMPLES,
): PlotPoint[] {
  const count = Number.isFinite(samples)
    ? Math.max(2, Math.floor(samples))
    : DEFAULT_SAMPLES;
  const span = xMax - xMin;
  const points: PlotPoint[] = [];

  for (let index = 0; index < count; index += 1) {
    let x: number;
    if (index === 0) {
      x = xMin;
    } else if (index === count - 1) {
      x = xMax;
    } else {
      x = xMin + (span * index) / (count - 1);
    }
    points.push([x, evaluateSafely(evaluate, x)]);
  }

  return points;
}

/**
 * Splits a sampled polyline wherever the function is undefined, or — when a
 * view is given — wherever it jumps further than a real line could.
 *
 * The asymptote test is deliberately relative to the view's height: `1/x`
 * sampled across `[-1, 1]` is a pair of branches, but a genuinely steep line
 * in a tall view is still a line. Runs shorter than two points are dropped
 * because a single point is not a path.
 */
export function splitSeries(
  points: readonly PlotPoint[],
  view?: PlotView,
): PlotPoint[][] {
  const threshold = view
    ? Math.abs(view.yMax - view.yMin) * SPLIT_FRACTION
    : Number.POSITIVE_INFINITY;
  const runs: PlotPoint[][] = [];
  let run: PlotPoint[] = [];

  const flush = (): void => {
    if (run.length >= 2) runs.push(run);
    run = [];
  };

  for (const point of points) {
    const y = point[1];
    if (!Number.isFinite(y)) {
      flush();
      continue;
    }

    const previous = run[run.length - 1];
    if (previous !== undefined) {
      const step = Math.abs(y - previous[1]);
      if (step > threshold) flush();
    }

    run.push(point);
  }

  flush();
  return runs;
}

/**
 * A view that contains every finite y in the series, with a little air.
 *
 * The y range comes from sampled data rather than the expression, because the
 * expression is already an array of numbers; x defaults to a readable window
 * and is otherwise the caller's choice. Values past `Y_LIMIT` are ignored so
 * one enormous spike — often a sample landing next to an asymptote — cannot
 * flatten everything else into a straight line at the bottom.
 */
export function fitPlot(
  series: readonly PlotSeries[],
  options: {
    xMin?: number;
    xMax?: number;
    yMin?: number;
    yMax?: number;
  } = {},
): PlotView {
  const xMin = finiteOr(options.xMin, -10);
  const xMax = finiteOr(options.xMax, 10);

  let yMin = Number.POSITIVE_INFINITY;
  let yMax = Number.NEGATIVE_INFINITY;

  for (const item of series) {
    for (const point of item.points) {
      const y = point[1];
      if (!Number.isFinite(y) || Math.abs(y) > Y_LIMIT) continue;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
  }

  if (yMin === Number.POSITIVE_INFINITY) {
    return { xMin, xMax, yMin: -1, yMax: 1 };
  }

  // A constant function has a range of zero; opening it by one either side
  // gives its line somewhere to sit instead of dividing by nothing.
  if (yMin === yMax) {
    return { xMin, xMax, yMin: yMin - 1, yMax: yMax + 1 };
  }

  const pad = (yMax - yMin) * 0.1;
  return { xMin, xMax, yMin: yMin - pad, yMax: yMax + pad };
}

/**
 * One self-contained SVG: axes, optional grid, ticks, the clipped curves and
 * a title.
 *
 * Colours are fixed rather than themed because the SVG becomes an image
 * element on a white board; a plot drawn for a dark theme would arrive on
 * someone else's canvas as unreadable ink.
 */
export function plotSvg(
  series: readonly PlotSeries[],
  view: PlotView,
  options: {
    size?: PlotSize;
    grid?: boolean;
    title?: string;
    color?: string;
  } = {},
): { svg: string; width: number; height: number } {
  const size = options.size ?? PLOT_SIZE;
  const width = dimension(size.width, PLOT_SIZE.width);
  const height = dimension(size.height, PLOT_SIZE.height);
  const domain = normaliseView(view);

  const plotLeft = PLOT_PADDING;
  const plotTop = PLOT_PADDING;
  const plotWidth = Math.max(1, width - PLOT_PADDING * 2);
  const plotHeight = Math.max(1, height - PLOT_PADDING * 2);

  const xAt = (x: number): number =>
    plotLeft +
    ((x - domain.xMin) / (domain.xMax - domain.xMin)) * plotWidth;
  const yAt = (y: number): number =>
    plotTop +
    plotHeight -
    ((y - domain.yMin) / (domain.yMax - domain.yMin)) * plotHeight;

  const xStep = niceStep(domain.xMax - domain.xMin);
  const yStep = niceStep(domain.yMax - domain.yMin);
  const xTicks = tickValues(domain.xMin, domain.xMax, xStep);
  const yTicks = tickValues(domain.yMin, domain.yMax, yStep);

  const parts: string[] = [];

  if (options.grid === true) {
    parts.push(`<g stroke="${GRID}" stroke-width="1">`);
    for (const tick of xTicks) {
      const x = formatNumber(xAt(tick));
      parts.push(
        `<line x1="${x}" y1="${formatNumber(plotTop)}"` +
          ` x2="${x}" y2="${formatNumber(plotTop + plotHeight)}"/>`,
      );
    }
    for (const tick of yTicks) {
      const y = formatNumber(yAt(tick));
      parts.push(
        `<line x1="${formatNumber(plotLeft)}" y1="${y}"` +
          ` x2="${formatNumber(plotLeft + plotWidth)}" y2="${y}"/>`,
      );
    }
    parts.push("</g>");
  }

  parts.push(`<g stroke="${AXIS}" stroke-width="1">`);
  if (domain.xMin <= 0 && 0 <= domain.xMax) {
    const x = formatNumber(xAt(0));
    parts.push(
      `<line x1="${x}" y1="${formatNumber(plotTop)}"` +
        ` x2="${x}" y2="${formatNumber(plotTop + plotHeight)}"/>`,
    );
  }
  if (domain.yMin <= 0 && 0 <= domain.yMax) {
    const y = formatNumber(yAt(0));
    parts.push(
      `<line x1="${formatNumber(plotLeft)}" y1="${y}"` +
        ` x2="${formatNumber(plotLeft + plotWidth)}" y2="${y}"/>`,
    );
  }
  parts.push("</g>");

  parts.push(
    `<g fill="${TICK_TEXT}" font-size="11" font-family="${FONT}"` +
      ` text-anchor="middle">`,
  );
  for (const tick of xTicks) {
    const x = formatNumber(xAt(tick));
    const y = formatNumber(plotTop + plotHeight + 14);
    parts.push(`<text x="${x}" y="${y}">${formatTick(tick)}</text>`);
  }
  parts.push("</g>");

  parts.push(
    `<g fill="${TICK_TEXT}" font-size="11" font-family="${FONT}"` +
      ` text-anchor="end">`,
  );
  for (const tick of yTicks) {
    const x = formatNumber(plotLeft - 6);
    const y = formatNumber(yAt(tick) + 4);
    parts.push(`<text x="${x}" y="${y}">${formatTick(tick)}</text>`);
  }
  parts.push("</g>");

  parts.push(
    `<defs><clipPath id="${CLIP_ID}"><rect` +
      ` x="${formatNumber(plotLeft)}" y="${formatNumber(plotTop)}"` +
      ` width="${formatNumber(plotWidth)}"` +
      ` height="${formatNumber(plotHeight)}"/></clipPath></defs>`,
  );
  parts.push(
    `<g clip-path="url(#${CLIP_ID})" fill="none"` +
      ` stroke-linecap="round" stroke-linejoin="round">`,
  );
  for (const item of series) {
    const color = item.color ?? options.color ?? INK;
    for (const run of splitSeries(item.points, domain)) {
      const d = pathData(run, xAt, yAt);
      if (d.length === 0) continue;
      parts.push(
        `<path d="${d}" stroke="${escapeXml(color)}" stroke-width="2"/>`,
      );
    }
  }
  parts.push("</g>");

  if (options.title !== undefined && options.title.length > 0) {
    const x = formatNumber(plotLeft);
    const y = formatNumber(plotTop - 12);
    parts.push(
      `<text x="${x}" y="${y}" fill="${INK}" font-size="13"` +
        ` font-family="${FONT}" font-weight="600">` +
        `${escapeXml(options.title)}</text>`,
    );
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg"` +
      ` viewBox="0 0 ${formatNumber(width)} ${formatNumber(height)}"` +
      ` width="${formatNumber(width)}" height="${formatNumber(height)}"` +
      ` role="img">`,
    ...parts,
    "</svg>",
  ].join("\n");

  return { svg, width, height };
}

function evaluateSafely(
  evaluate: (x: number) => number | null,
  x: number,
): number {
  try {
    const result = evaluate(x);
    return typeof result === "number" && Number.isFinite(result)
      ? result
      : Number.NaN;
  } catch {
    // A user-supplied expression can fail on one sample — a division by zero
    // is the common case — without making the whole curve unplottable.
    return Number.NaN;
  }
}

/**
 * A view with finite, non-empty ranges, so the scale factors below can never
 * divide by zero or emit `NaN` into the SVG.
 */
function normaliseView(view: PlotView): PlotView {
  let xMin = finiteOr(view.xMin, -10);
  let xMax = finiteOr(view.xMax, 10);
  let yMin = finiteOr(view.yMin, -10);
  let yMax = finiteOr(view.yMax, 10);

  if (xMax <= xMin) xMax = xMin + 1;
  if (yMax <= yMin) yMax = yMin + 1;

  return { xMin, xMax, yMin, yMax };
}

/**
 * A tick step from the 1/2/5 family, chosen so the range gets roughly six
 * divisions. Those steps are the ones a person reads without counting.
 */
function niceStep(range: number): number {
  if (!Number.isFinite(range) || range <= 0) return 1;

  const rough = range / TICK_DIVISIONS;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalised = rough / magnitude;

  let factor = 10;
  if (normalised <= 1) factor = 1;
  else if (normalised <= 2) factor = 2;
  else if (normalised <= 5) factor = 5;

  return factor * magnitude;
}

/**
 * Every multiple of `step` inside the range. Computed from an index rather
 * than accumulated, so a long run does not drift off the grid.
 */
function tickValues(min: number, max: number, step: number): number[] {
  if (!Number.isFinite(step) || step <= 0) return [];

  const values: number[] = [];
  const first = Math.ceil(min / step - 1e-9) * step;

  for (let index = 0; index < 1000; index += 1) {
    const value = first + index * step;
    if (value > max + step * 1e-9) break;
    values.push(value);
  }

  return values;
}

/**
 * SVG path data for one uninterrupted run. Rounding to two decimals keeps the
 * output stable and short; every coordinate was finite before it got here.
 */
function pathData(
  points: readonly PlotPoint[],
  xAt: (x: number) => number,
  yAt: (y: number) => number,
): string {
  const segments: string[] = [];
  let started = false;

  for (const point of points) {
    const x = xAt(point[0]);
    const y = yAt(point[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    segments.push(
      `${started ? "L" : "M"}${formatNumber(x)} ${formatNumber(y)}`,
    );
    started = true;
  }

  return segments.join(" ");
}

/**
 * A compact label for a tick. Going through `toPrecision` strips the binary
 * noise a repeated addition leaves behind (`0.30000000000000004`), while a
 * near-zero tick is written plainly as zero.
 */
function formatTick(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (Math.abs(value) < 1e-12) return "0";

  return String(Number(value.toPrecision(12)));
}

function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function dimension(value: number, fallback: number): number {
  return Math.round(finiteOr(value, fallback) * 100) / 100;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : fallback;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
