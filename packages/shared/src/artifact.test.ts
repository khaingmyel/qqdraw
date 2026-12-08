import { describe, expect, test } from "bun:test";
import {
  MAX_EQUATION_VARIABLES,
  MAX_EXPRESSION_LENGTH,
  MAX_POLYGON_VERTICES,
  parseEquationArtifact,
  parseGeometryArtifact,
} from "./artifact";

/**
 * The parser is the gate a model's answer passes before it becomes elements, so
 * these tests are about the two things that matter: a good answer is accepted
 * with its sloppiness tidied, and a bad one is refused with a reason.
 */

function vertex(x: number, y: number, label?: string) {
  return label === undefined ? { x, y } : { x, y, label };
}

function polygon(extra: Record<string, unknown> = {}) {
  return {
    kind: "geometry",
    shape: "polygon",
    vertices: [vertex(0, 0), vertex(1, 0), vertex(0.5, 1)],
    confidence: 0.8,
    ...extra,
  };
}

describe("parseGeometryArtifact", () => {
  test("accepts a well-formed polygon", () => {
    const result = parseGeometryArtifact(polygon());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.kind).toBe("geometry");
    expect(result.value.shape).toBe("polygon");
    expect(result.value.vertices).toHaveLength(3);
    expect(result.value.confidence).toBe(0.8);
  });

  test("refuses a non-object", () => {
    // A refusal, not a throw: a model can answer with a bare string or null.
    expect(parseGeometryArtifact("a triangle").ok).toBe(false);
    expect(parseGeometryArtifact(null).ok).toBe(false);
    expect(parseGeometryArtifact([1, 2, 3]).ok).toBe(false);
  });

  test("refuses an answer with no kind", () => {
    const result = parseGeometryArtifact({ shape: "polygon", vertices: [] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("kind");
  });

  test("refuses a shape it cannot build", () => {
    const result = parseGeometryArtifact(polygon({ shape: "blob" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("shape");
  });

  test("refuses two vertices", () => {
    const result = parseGeometryArtifact(
      polygon({ vertices: [vertex(0, 0), vertex(1, 1)] }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe(`vertices must hold 3 to ${MAX_POLYGON_VERTICES} points`);
  });

  test("refuses more vertices than a teaching polygon holds", () => {
    const many = Array.from({ length: MAX_POLYGON_VERTICES + 1 }, (_, index) =>
      vertex(index / 100, index / 100),
    );
    const result = parseGeometryArtifact(polygon({ vertices: many }));
    expect(result.ok).toBe(false);
  });

  test("refuses non-finite coordinates", () => {
    const result = parseGeometryArtifact(
      polygon({
        vertices: [vertex(0, 0), vertex(Number.NaN, 0), vertex(1, 1)],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("finite");
  });

  test("refuses a label longer than eight characters", () => {
    const result = parseGeometryArtifact(
      polygon({
        vertices: [vertex(0, 0, "ABCDEFGHI"), vertex(1, 0), vertex(0.5, 1)],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("label");
  });

  test("refuses a vertex far outside the box", () => {
    // A model that answers in pixels instead of normalised units is answering a
    // different question, not being sloppy.
    const result = parseGeometryArtifact(
      polygon({ vertices: [vertex(0, 0), vertex(40, 0), vertex(0.5, 1)] }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("selection box");
  });

  test("clamps a sloppy vertex into the box", () => {
    const result = parseGeometryArtifact(
      polygon({ vertices: [vertex(-0.03, 1.04), vertex(1, 0), vertex(0.5, 1)] }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.vertices[0]).toEqual({ x: 0, y: 1 });
  });

  test("refuses a polygon that encloses no area", () => {
    // Three identical corners, or a run of collinear ones, would draw a
    // zero-size element and stack every label on one spot. The ink was there,
    // so a shape was expected; declining is better than replacing it with
    // nothing.
    const duplicates = polygon({
      vertices: [vertex(0.5, 0.5), vertex(0.5, 0.5), vertex(0.5, 0.5)],
    });
    const collinear = polygon({
      vertices: [vertex(0, 0), vertex(0.5, 0.5), vertex(1, 1)],
    });

    for (const value of [duplicates, collinear]) {
      const result = parseGeometryArtifact(value);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error).toContain("area");
    }
  });

  test("clamps confidence and defaults a missing one to zero", () => {
    const high = parseGeometryArtifact(polygon({ confidence: 1.4 }));
    const low = parseGeometryArtifact(polygon({ confidence: -0.2 }));
    const missing = parseGeometryArtifact(polygon({ confidence: undefined }));

    expect(high.ok && high.value.confidence).toBe(1);
    expect(low.ok && low.value.confidence).toBe(0);
    expect(missing.ok && missing.value.confidence).toBe(0);
  });

  test("refuses a confidence that is not a number", () => {
    const result = parseGeometryArtifact(polygon({ confidence: "high" }));
    expect(result.ok).toBe(false);
  });

  test("trims a label and drops an empty one", () => {
    const result = parseGeometryArtifact(
      polygon({
        vertices: [vertex(0, 0, "  A  "), vertex(1, 0, "   "), vertex(0.5, 1)],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.vertices[0]!.label).toBe("A");
    expect(result.value.vertices[1]!.label).toBeUndefined();
  });

  test("ignores unknown fields", () => {
    // A chatty answer should not be refused for saying more than it was asked.
    const result = parseGeometryArtifact(
      polygon({ edges: [[0, 1]], mood: "confident" }),
    );
    expect(result.ok).toBe(true);
  });
});

function equation(extra: Record<string, unknown> = {}) {
  return {
    kind: "equation",
    latex: "y = 2x + 3",
    expression: "2x + 3",
    variables: [],
    plot: true,
    confidence: 0.8,
    ...extra,
  };
}

/**
 * This parser is deliberately shallow: it checks the shape and size of an
 * answer, while the maths is parsed and whitelisted on the server. The tests
 * hold that line — a well-shaped answer passes, a badly shaped one is named.
 */
describe("parseEquationArtifact", () => {
  test("accepts a plottable answer", () => {
    const result = parseEquationArtifact(equation());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value).toEqual({
      kind: "equation",
      latex: "y = 2x + 3",
      expression: "2x + 3",
      variables: [],
      plot: true,
      confidence: 0.8,
    });
  });

  test("accepts a matrix that is set but not plotted", () => {
    const result = parseEquationArtifact(
      equation({
        latex: "A = \\begin{pmatrix} 1 & 0 \\\\ 0 & 1 \\end{pmatrix}",
        expression: null,
        variables: undefined,
        plot: false,
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.expression).toBeNull();
    expect(result.value.variables).toEqual([]);
    expect(result.value.plot).toBe(false);
  });

  test("accepts named variables and trims the two texts", () => {
    const result = parseEquationArtifact(
      equation({
        latex: "  y = a x^2 + b  ",
        expression: "  a*x^2 + b  ",
        variables: ["a", "b"],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.latex).toBe("y = a x^2 + b");
    expect(result.value.expression).toBe("a*x^2 + b");
    expect(result.value.variables).toEqual(["a", "b"]);
  });

  test("refuses a non-object or the wrong kind", () => {
    expect(parseEquationArtifact("y = 2x").ok).toBe(false);
    expect(parseEquationArtifact(null).ok).toBe(false);
    expect(parseEquationArtifact(equation({ kind: "geometry" })).ok).toBe(
      false,
    );
  });

  test("refuses an empty, oversize or non-string latex", () => {
    expect(parseEquationArtifact(equation({ latex: "   " })).ok).toBe(false);
    expect(parseEquationArtifact(equation({ latex: 42 })).ok).toBe(false);

    const tooLong = "x".repeat(MAX_EXPRESSION_LENGTH + 1);
    const result = parseEquationArtifact(equation({ latex: tooLong }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("latex");
  });

  test("refuses an oversize expression", () => {
    const tooLong = "1+".repeat(MAX_EXPRESSION_LENGTH);
    const result = parseEquationArtifact(equation({ expression: tooLong }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("expression");
  });

  test("refuses an expression that is neither a string nor null", () => {
    expect(parseEquationArtifact(equation({ expression: 3 })).ok).toBe(false);
  });

  test("treats an absent expression and plot as off", () => {
    const result = parseEquationArtifact(
      equation({ expression: undefined, plot: undefined }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.expression).toBeNull();
    expect(result.value.plot).toBe(false);
  });

  test("refuses a non-boolean plot", () => {
    const result = parseEquationArtifact(equation({ plot: "yes" }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("plot");
  });

  test("refuses bad variable names", () => {
    for (const name of ["1a", "a-b", "", "_a", "a b", "a".repeat(25)]) {
      const result = parseEquationArtifact(equation({ variables: [name] }));
      expect(result.ok).toBe(false);
    }
  });

  test("refuses more variables than the cap", () => {
    const names = Array.from(
      { length: MAX_EQUATION_VARIABLES + 1 },
      (_, index) => `v${index}`,
    );
    const result = parseEquationArtifact(equation({ variables: names }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain("variables");
  });

  test("refuses variables that are not an array", () => {
    expect(parseEquationArtifact(equation({ variables: "a,b" })).ok).toBe(
      false,
    );
  });

  test("clamps confidence and defaults a missing one to zero", () => {
    const high = parseEquationArtifact(equation({ confidence: 1.4 }));
    const low = parseEquationArtifact(equation({ confidence: -0.2 }));
    const missing = parseEquationArtifact(equation({ confidence: undefined }));
    const bad = parseEquationArtifact(equation({ confidence: "high" }));

    expect(high.ok && high.value.confidence).toBe(1);
    expect(low.ok && low.value.confidence).toBe(0);
    expect(missing.ok && missing.value.confidence).toBe(0);
    expect(bad.ok).toBe(false);
  });
});
