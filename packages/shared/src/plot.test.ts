import { describe, expect, test } from "bun:test";
import {
  PLOT_SIZE,
  fitPlot,
  plotSvg,
  sampleCurve,
  splitSeries,
  type PlotPoint,
  type PlotView,
} from "./plot";

/**
 * These tests pin the properties the server and the browser both rely on:
 * endpoints that land exactly on the view's edges, gaps that survive sampling,
 * a fit that cannot divide by zero, and an SVG that is the same bytes twice.
 */

describe("sampleCurve", () => {
  test("samples 600 points by default, with exact endpoints", () => {
    const points = sampleCurve((x) => x * x, -2, 2);

    expect(points).toHaveLength(600);
    expect(points[0]).toEqual([-2, 4]);
    expect(points[599]).toEqual([2, 4]);
  });

  test("keeps endpoints exact on an uneven range", () => {
    const points = sampleCurve((x) => x, -3, 7, 5);

    expect(points[0]).toEqual([-3, -3]);
    expect(points[4]).toEqual([7, 7]);
    expect(points.map((point) => point[0])).toEqual([-3, -0.5, 2, 4.5, 7]);
  });

  test("turns a throw into a gap rather than letting it escape", () => {
    const points = sampleCurve(
      (x) => {
        if (x === 0) throw new Error("division by zero");
        return x;
      },
      -1,
      1,
      3,
    );

    expect(points).toHaveLength(3);
    expect(points[1]![1]).toBeNaN();
    expect(Number.isFinite(points[0]![1])).toBe(true);
    expect(Number.isFinite(points[2]![1])).toBe(true);
  });

  test("turns a non-finite result into a gap", () => {
    const points = sampleCurve((x) => (x === 0 ? Infinity : x), -1, 1, 3);

    expect(points[1]![1]).toBeNaN();
  });
});

describe("splitSeries", () => {
  test("splits at a NaN", () => {
    const points: PlotPoint[] = [
      [0, 0],
      [1, 1],
      [2, Number.NaN],
      [3, 3],
      [4, 4],
    ];

    expect(splitSeries(points)).toEqual([
      [
        [0, 0],
        [1, 1],
      ],
      [
        [3, 3],
        [4, 4],
      ],
    ]);
  });

  test("splits an asymptote when given a view", () => {
    const view: PlotView = { xMin: 0, xMax: 3, yMin: -1, yMax: 1 };
    const points: PlotPoint[] = [
      [0, 0],
      [1, 0.1],
      [2, 100],
      [3, 100.1],
    ];

    // A hundred units of jump is an asymptote; the view is only two tall.
    expect(splitSeries(points, view)).toEqual([
      [
        [0, 0],
        [1, 0.1],
      ],
      [
        [2, 100],
        [3, 100.1],
      ],
    ]);
  });

  test("keeps a steep but finite run together", () => {
    const view: PlotView = { xMin: 0, xMax: 2, yMin: 0, yMax: 2 };
    const points: PlotPoint[] = [
      [0, 0],
      [1, 1.4],
      [2, 2.8],
    ];

    // Each step is 1.4, under the 1.5 threshold, so this is one line.
    expect(splitSeries(points, view)).toHaveLength(1);
  });

  test("drops runs shorter than a line", () => {
    const points: PlotPoint[] = [
      [0, 1],
      [1, Number.NaN],
      [2, Number.NaN],
      [3, 2],
    ];

    expect(splitSeries(points)).toEqual([]);
  });
});

describe("fitPlot", () => {
  test("pads the y range by ten percent and defaults x", () => {
    const view = fitPlot([
      { points: sampleCurve((x) => x, 0, 10, 11) },
    ]);

    expect(view.xMin).toBe(-10);
    expect(view.xMax).toBe(10);
    expect(view.yMin).toBeCloseTo(-1, 6);
    expect(view.yMax).toBeCloseTo(11, 6);
  });

  test("opens a constant function by one either side", () => {
    const view = fitPlot([
      { points: sampleCurve(() => 5, -1, 1, 9) },
    ]);

    expect(view.yMin).toBe(4);
    expect(view.yMax).toBe(6);
  });

  test("falls back to a unit range with no finite data", () => {
    const empty = fitPlot([]);
    expect(empty.yMin).toBe(-1);
    expect(empty.yMax).toBe(1);

    const gaps = fitPlot([
      { points: [[0, Number.NaN], [1, Number.NaN]] },
    ]);
    expect(gaps.yMin).toBe(-1);
    expect(gaps.yMax).toBe(1);
  });

  test("ignores absurd values", () => {
    const view = fitPlot([
      { points: [[0, 2], [1, 3], [2, 1e9]] },
    ]);

    // The spike is dropped, so the range is the two real values plus padding.
    expect(view.yMin).toBeCloseTo(1.9, 6);
    expect(view.yMax).toBeCloseTo(3.1, 6);
  });

  test("guards non-finite options and keeps a given x range", () => {
    const view = fitPlot([], { xMin: -2, xMax: 2, yMin: Number.NaN });

    expect(view.xMin).toBe(-2);
    expect(view.xMax).toBe(2);
    expect(view.yMin).toBe(-1);
    expect(view.yMax).toBe(1);
  });
});

describe("plotSvg", () => {
  const view: PlotView = { xMin: -2, xMax: 2, yMin: 0, yMax: 4 };
  const series = [{ points: sampleCurve((x) => x * x, -2, 2) }];

  test("emits an SVG with a viewBox, axes, ticks and a curve", () => {
    const { svg, width, height } = plotSvg(series, view);

    expect(svg).toContain("<svg");
    expect(svg).toContain("viewBox=");
    expect(svg).toContain("<path");
    expect(svg).toContain(">0</text>");
    expect(svg).toContain(">2</text>");
    expect(svg).toContain(">4</text>");
    expect(svg).not.toContain("NaN");
    expect(width).toBe(PLOT_SIZE.width);
    expect(height).toBe(PLOT_SIZE.height);
  });

  test("is deterministic", () => {
    const first = plotSvg(series, view, { grid: true, title: "y = x^2" });
    const second = plotSvg(series, view, { grid: true, title: "y = x^2" });

    expect(first.svg).toBe(second.svg);
  });

  test("escapes a title that contains markup", () => {
    const { svg } = plotSvg(series, view, { title: "x < 2" });

    expect(svg).toContain("x &lt; 2");
    expect(svg).not.toContain(">x < 2<");
  });

  test("draws no path for a series with fewer than two points", () => {
    const { svg } = plotSvg([{ points: [[0, 1]] }], view);

    expect(svg).not.toContain("<path");
  });

  test("draws no grid unless asked", () => {
    const plain = plotSvg(series, view).svg;
    const gridded = plotSvg(series, view, { grid: true }).svg;

    // The only grid-coloured thing in the plain plot would be grid lines; the
    // gridded one has many more lines than the two axes.
    expect(gridded.length).toBeGreaterThan(plain.length);
  });
});
