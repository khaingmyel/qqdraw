import { describe, expect, test } from "bun:test";
import {
  GRAPH_VIEW,
  defaultGraphValues,
  graphCustomData,
  graphSpecFromCustomData,
  renderGraph,
  type GraphSpec,
} from "./graph";
import { PLOT_SIZE } from "./plot";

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
