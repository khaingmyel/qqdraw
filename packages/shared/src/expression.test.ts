import { describe, expect, test } from "bun:test";
import {
  ExpressionError,
  compileExpression,
} from "./expression";

describe("compileExpression", () => {
  test("compiles the arithmetic a person would write", () => {
    const linear = compileExpression("2*x + 3");
    expect(linear?.evaluate({ x: 2 })).toBe(7);

    const trig = compileExpression("sin(x)");
    expect(trig?.evaluate({ x: 0 })).toBe(0);

    // mathjs names the natural log `log`; `ln` is supplied as an alias.
    const natural = compileExpression("ln(x)");
    expect(natural?.evaluate({ x: Math.E })).toBeCloseTo(1);
  });

  test("reports a parameter as a parameter, not as a value", () => {
    const parabola = compileExpression("a*x^2 + b", ["a", "b"]);

    expect(parabola?.parameters).toEqual(["a", "b"]);
    expect(parabola?.evaluate({ a: 2, b: 3, x: 2 })).toBe(11);
    // A parameter with no value is a value this build cannot draw.
    expect(parabola?.evaluate({ x: 2 })).toBeNull();
  });

  test("only mentions the parameters the expression actually uses", () => {
    const line = compileExpression("a*x + 1", ["a", "b"]);
    expect(line?.parameters).toEqual(["a"]);
  });

  test("returns null when the expression is not a function of x", () => {
    expect(compileExpression("2 + 3")).toBeNull();
    expect(compileExpression("pi")).toBeNull();
    expect(compileExpression("a + b", ["a", "b"])).toBeNull();
  });

  test("a non-finite sample is null, not a value", () => {
    expect(compileExpression("sqrt(-1)")).toBeNull();
    const reciprocal = compileExpression("1/x");
    expect(reciprocal?.evaluate({ x: 0 })).toBeNull();
  });

  test("refuses each token it will not evaluate, naming it", () => {
    const cases: [string, string][] = [
      ['import("x")', "import"],
      ['evaluate("x")', "evaluate"],
      ["x.constructor", "x.constructor"],
      ["f(x) = x", "f(x) = x"],
      ["foo(x)", "foo"],
      ["a*x + 1", "a"],
      ['"5" * x', '"5"'],
      ["true * x", "true"],
    ];

    for (const [expression, token] of cases) {
      let error: unknown;
      try {
        compileExpression(expression);
      } catch (caught) {
        error = caught;
      }

      expect(error).toBeInstanceOf(ExpressionError);
      expect((error as ExpressionError).token).toBe(token);
    }
  });

  test("refuses an expression over the shared length cap", () => {
    expect(() => compileExpression(`x + ${"1+".repeat(200)}1`)).toThrow(
      ExpressionError,
    );
  });
});
