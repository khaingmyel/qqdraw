import { describe, expect, test } from "bun:test";
import {
  GRAPH_VIEW,
  defaultGraphValues,
  graphCustomData,
  graphSpecFromCustomData,
  graphValueAt,
  panGraphWindow,
  renderGraph,
  zoomGraphWindow,
  type GraphSpec,
} from "./graph";
import { PLOT_SIZE, type PlotView } from "./plot";

function spec(overrides: Partial<GraphSpec> = {}): GraphSpec {
  return {
    expression: "2*x + 3",
    variables: [],
    values: {},
    xMin: GRAPH_VIEW.xMin,
    xMax: GRAPH_VIEW.xMax,
    ...overrides,
  };
}

/** The `view` a commit actually stored on the element. */
function storedView(customData: unknown): Record<string, number> {
  const view = (
    customData as {
      qqdraw: { recognition: { view: Record<string, number> } };
    }
  ).qqdraw.recognition.view;
  return view;
}

describe("defaultGraphValues", () => {
  test("gives every parameter a visible starting value", () => {
    expect(defaultGraphValues(["a", "b"])).toEqual({ a: 1, b: 1 });
  });
});

describe("renderGraph", () => {
  test("draws a curve at the plot's size", () => {
    const drawn = renderGraph(spec());

    expect(drawn).not.toBeNull();
    expect(drawn?.width).toBe(PLOT_SIZE.width);
    expect(drawn?.height).toBe(PLOT_SIZE.height);
    expect(drawn?.svg).toContain("<path");
    expect(drawn?.view.xMin).toBe(GRAPH_VIEW.xMin);
  });

  test("a parameterised curve moves when its values move", () => {
    const flat = renderGraph(
      spec({ expression: "a*x + b", variables: ["a", "b"], values: { a: 0, b: 0 } }),
    );
    const steep = renderGraph(
      spec({ expression: "a*x + b", variables: ["a", "b"], values: { a: 4, b: 1 } }),
    );

    expect(flat?.svg).not.toBe(steep?.svg);
  });

  test("a constant or an unfillable domain draws nothing", () => {
    expect(renderGraph(spec({ expression: "2 + 3" }))).toBeNull();
    expect(renderGraph(spec({ expression: "sqrt(-abs(x)-1)" }))).toBeNull();
  });

  test("refuses an expression outside the whitelist", () => {
    expect(renderGraph(spec({ expression: 'import("x")' }))).toBeNull();
  });

  test("escapes a title that contains markup", () => {
    const drawn = renderGraph(spec(), { title: "y < x & y > 0" });
    expect(drawn?.svg).toContain("y &lt; x &amp; y &gt; 0");
  });
});

describe("a zoomed window", () => {
  test("is drawn instead of being re-fitted", () => {
    const fitted = renderGraph(spec({ expression: "x" }));
    const zoomed = renderGraph(spec({ expression: "x", yMin: -1, yMax: 1 }));

    expect(zoomed?.view).toEqual({ xMin: -10, xMax: 10, yMin: -1, yMax: 1 });
    expect(zoomed?.svg).not.toBe(fitted?.svg);
  });

  test("half of one is fitted, not clipped to a guess", () => {
    const drawn = renderGraph(spec({ expression: "x", yMin: -1 }));

    expect(drawn?.view.yMin).toBeLessThan(-1);
    expect(drawn?.view.yMax).toBeGreaterThan(1);
  });

  test("an empty one is not a window", () => {
    const drawn = renderGraph(spec({ expression: "x", yMin: 2, yMax: 2 }));

    expect(drawn?.view.yMax).toBeGreaterThan(2);
  });
});

describe("panGraphWindow", () => {
  const view: PlotView = { xMin: -10, xMax: 10, yMin: -5, yMax: 5 };

  test("moves the window without resizing it", () => {
    expect(panGraphWindow(view, 2, -1)).toEqual({
      xMin: -8,
      xMax: 12,
      yMin: -6,
      yMax: 4,
    });
  });

  test("a drag that is not a number changes nothing", () => {
    expect(panGraphWindow(view, Number.NaN, 0)).toBe(view);
  });

  test("cannot be panned into numbers a tick cannot show", () => {
    const far = panGraphWindow(view, 1e12, 0);

    expect(Number.isFinite(far.xMin)).toBe(true);
    expect(far.xMax - far.xMin).toBe(20);
  });
});

describe("zoomGraphWindow", () => {
  const view: PlotView = { xMin: -10, xMax: 10, yMin: -10, yMax: 10 };

  test("keeps the point it zooms about where it was", () => {
    expect(zoomGraphWindow(view, 2, { x: 0, y: 0 })).toEqual({
      xMin: -5,
      xMax: 5,
      yMin: -5,
      yMax: 5,
    });
  });

  test("zooms about a corner by moving only the far edges", () => {
    expect(zoomGraphWindow(view, 2, { x: -10, y: 10 })).toEqual({
      xMin: -10,
      xMax: 0,
      yMin: 0,
      yMax: 10,
    });
  });

  test("an anchor outside the window does not drag it", () => {
    const zoomed = zoomGraphWindow(view, 2, { x: 1e6, y: 0 });

    expect(zoomed.xMin).toBe(0);
    expect(zoomed.xMax).toBe(10);
  });

  test("a factor that is not positive leaves the window alone", () => {
    expect(zoomGraphWindow(view, 0, { x: 0, y: 0 })).toBe(view);
  });

  test("stops before the span stops meaning anything", () => {
    let zoomed = view;
    for (let index = 0; index < 1000; index += 1) {
      zoomed = zoomGraphWindow(zoomed, 2, { x: 0, y: 0 });
    }

    const span = zoomed.xMax - zoomed.xMin;
    expect(span).toBeGreaterThan(0);
    expect(span).toBeLessThan(1);
  });
});

describe("graphValueAt", () => {
  test("reads the point the curve is drawn through", () => {
    expect(graphValueAt(spec({ expression: "2*x + 3" }), 2)).toBe(7);
  });

  test("uses the current parameter values", () => {
    const curve = spec({
      expression: "a*x",
      variables: ["a"],
      values: { a: 3 },
    });

    expect(graphValueAt(curve, 2)).toBe(6);
  });

  test("no value where the curve has none", () => {
    expect(graphValueAt(spec({ expression: "sqrt(-abs(x)-1)" }), 0)).toBeNull();
    expect(graphValueAt(spec({ expression: "1/x" }), 0)).toBeNull();
  });
});

describe("graphCustomData", () => {
  test("rewrites the slider state and keeps the rest of the recognition", () => {
    const before = {
      qqdraw: {
        recognition: {
          kind: "equation",
          role: "plot",
          expression: "a*x",
          variables: ["a"],
          confidence: 0.9,
        },
        other: "kept",
      },
    };

    const after = graphCustomData(before, {
      expression: "a*x",
      variables: ["a"],
      values: { a: -2 },
      xMin: -5,
      xMax: 5,
    });

    expect(after).toMatchObject({
      qqdraw: {
        other: "kept",
        recognition: {
          expression: "a*x",
          confidence: 0.9,
          values: { a: -2 },
          view: { xMin: -5, xMax: 5 },
        },
      },
    });
  });

  test("stores a zoomed window and drops it when the view is fitted again", () => {
    const before = {
      qqdraw: { recognition: { kind: "equation", role: "plot" } },
    };

    const zoomed = graphCustomData(
      before,
      spec({ expression: "x", xMin: -2, xMax: 2, yMin: -1, yMax: 1 }),
    );
    expect(storedView(zoomed)).toEqual({
      xMin: -2,
      xMax: 2,
      yMin: -1,
      yMax: 1,
    });

    // No y keys at all: their absence is what asks for a fit.
    const fitted = graphCustomData(before, spec({ expression: "x", xMin: -2, xMax: 2 }));
    expect(storedView(fitted)).toEqual({ xMin: -2, xMax: 2 });
  });
});

describe("graphSpecFromCustomData", () => {
  test("reads the spec a plot element carries", () => {
    const customData = {
      qqdraw: {
        recognition: {
          kind: "equation",
          role: "plot",
          expression: "a*x^2 + b",
          variables: ["a", "b"],
          values: { a: 2, b: -1 },
          view: { xMin: -4, xMax: 4 },
        },
      },
    };

    expect(graphSpecFromCustomData(customData)).toEqual({
      expression: "a*x^2 + b",
      variables: ["a", "b"],
      values: { a: 2, b: -1 },
      xMin: -4,
      xMax: 4,
    });
  });

  test("restores the window a pan or zoom left", () => {
    expect(
      graphSpecFromCustomData({
        qqdraw: {
          recognition: {
            kind: "equation",
            role: "plot",
            expression: "x",
            variables: [],
            view: { xMin: -2, xMax: 2, yMin: -1, yMax: 1 },
          },
        },
      }),
    ).toMatchObject({ xMin: -2, xMax: 2, yMin: -1, yMax: 1 });
  });

  test("half a stored y window is ignored", () => {
    const restored = graphSpecFromCustomData({
      qqdraw: {
        recognition: {
          kind: "equation",
          role: "plot",
          expression: "x",
          variables: [],
          view: { xMin: -2, xMax: 2, yMin: -1 },
        },
      },
    });

    expect(restored).not.toBeNull();
    expect(restored?.yMin).toBeUndefined();
    expect(restored?.yMax).toBeUndefined();
  });

  test("an element written before sliders still opens with defaults", () => {
    const customData = {
      qqdraw: {
        recognition: {
          kind: "equation",
          role: "plot",
          expression: "a*x",
          variables: ["a"],
        },
      },
    };

    expect(graphSpecFromCustomData(customData)).toEqual({
      expression: "a*x",
      variables: ["a"],
      values: {},
      xMin: GRAPH_VIEW.xMin,
      xMax: GRAPH_VIEW.xMax,
    });
  });

  test("is not a graph when the shape is wrong", () => {
    expect(graphSpecFromCustomData(null)).toBeNull();
    expect(graphSpecFromCustomData({})).toBeNull();
    expect(
      graphSpecFromCustomData({
        qqdraw: { recognition: { kind: "geometry", role: "plot" } },
      }),
    ).toBeNull();
    expect(
      graphSpecFromCustomData({
        qqdraw: { recognition: { kind: "equation", expression: null } },
      }),
    ).toBeNull();
  });

  test("the set equation is not an editable graph", () => {
    // Same `kind`, different `role`: double-clicking the line must not replace
    // it with a curve.
    expect(
      graphSpecFromCustomData({
        qqdraw: {
          recognition: {
            kind: "equation",
            role: "equation",
            expression: "a*x",
            variables: ["a"],
          },
        },
      }),
    ).toBeNull();
  });
});
