import { parse, type MathNode } from "mathjs/number";
import { MAX_EXPRESSION_LENGTH } from "./artifact";

/**
 * Turning a model's expression into something safe to evaluate.
 *
 * The expression is the one place a model's words become executable in spirit,
 * so this never `eval`s and never lets the answer supply a function: it parses
 * into mathjs's AST, walks it against an allow-list, and only compiles when
 * every node is one we recognise. It lives in `shared` because the browser must
 * re-evaluate the same expression while a slider moves, and two evaluators
 * would eventually disagree about what a curve is.
 *
 * The number-only mathjs entry is used on purpose: this language has no
 * matrices, units or complex numbers, and the smaller build is the one that can
 * ship in a browser bundle.
 */

/** A refusal a caller can act on, naming the token that caused it. */
export class ExpressionError extends Error {
  readonly token: string;

  constructor(token: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ExpressionError";
    this.token = token;
  }
}

/** A compiled expression, ready to sample. */
export type CompiledExpression = {
  /** Whether the expression is a function of x at all. */
  usesX: boolean;
  /** Declared parameters the expression actually mentions, in declared order. */
  parameters: string[];
  /** `null` for a value this build will not draw (non-finite or a throw). */
  evaluate(scope: Record<string, number>): number | null;
};

/** `x` is the variable; the rest are mathjs's named constants. */
const ALLOWED_SYMBOLS = new Set(["x", "pi", "e", "tau"]);

/** Unary minus arrives as an `OperatorNode` too, so "-" needs no special case. */
const ALLOWED_OPERATORS = new Set(["+", "-", "*", "/", "^", "%"]);

/**
 * `ln` is allowed because it is how people write a natural log, but mathjs only
 * defines `log` (which is natural). It is supplied as a scope function at
 * evaluation time rather than dropped, or rewriting the source.
 */
const ALLOWED_FUNCTIONS = new Set([
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "sinh",
  "cosh",
  "tanh",
  "sqrt",
  "abs",
  "exp",
  "log",
  "ln",
  "log10",
  "log2",
  "floor",
  "ceil",
  "round",
  "sign",
  "min",
  "max",
  "pow",
  "atan2",
]);

/** A name in a message is a word, not a transcript of the whole expression. */
function nameToken(value: string): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > 32 ? `${text.slice(0, 31)}…` : text;
}

function operatorOf(node: MathNode): string {
  return (node as unknown as { op: string }).op;
}

function symbolOf(node: MathNode): string {
  return (node as unknown as { name: string }).name;
}

function functionOf(node: MathNode): MathNode {
  return (node as unknown as { fn: MathNode }).fn;
}

function argumentNodes(node: MathNode): MathNode[] {
  return (node as unknown as { args?: MathNode[] }).args ?? [];
}

function childNodes(node: MathNode): MathNode[] {
  const children: MathNode[] = [];
  node.forEach((child) => {
    children.push(child);
  });
  return children;
}

/**
 * The first thing in the tree this build will not evaluate, named.
 *
 * `null` means the whole tree passes. The function node is handled by its `fn`
 * and its `args` separately rather than through `forEach`, because mathjs makes
 * the function's own name a child `SymbolNode` — visiting it as a symbol would
 * report `sin` as an unknown variable.
 */
function firstOffence(
  node: MathNode,
  allowedSymbols: ReadonlySet<string>,
): string | null {
  switch (node.type) {
    case "ConstantNode":
      // Only a number is a maths constant; a string or boolean literal is not
      // y = f(x), even though mathjs parses it.
      return typeof (node as unknown as { value?: unknown }).value === "number"
        ? null
        : nameToken(node.toString());

    case "SymbolNode": {
      const name = symbolOf(node);
      return allowedSymbols.has(name) ? null : name;
    }

    case "OperatorNode": {
      const op = operatorOf(node);
      return ALLOWED_OPERATORS.has(op)
        ? firstIn(childNodes(node), allowedSymbols)
        : op;
    }

    case "ParenthesisNode":
      return firstIn(childNodes(node), allowedSymbols);

    case "FunctionNode": {
      const fn = functionOf(node);
      // `x.constructor(...)` and friends: the callee is not a plain name.
      if (fn.type !== "SymbolNode") return nameToken(fn.toString());

      const name = symbolOf(fn);
      if (!ALLOWED_FUNCTIONS.has(name)) return name;
      return firstIn(argumentNodes(node), allowedSymbols);
    }

    // Assignment, function assignment, blocks, accessors, ranges, conditionals:
    // they have no meaning as y = f(x), and the answer is told so by name.
    default:
      return nameToken(node.toString());
  }
}

function firstIn(
  nodes: readonly MathNode[],
  allowedSymbols: ReadonlySet<string>,
): string | null {
  for (const node of nodes) {
    const offence = firstOffence(node, allowedSymbols);
    if (offence !== null) return offence;
  }
  return null;
}

/**
 * Compiles `expression` against the allow-list, or refuses it.
 *
 * Returns `null` when the expression never mentions `x`: a constant is legal
 * maths but not a curve. Declared parameters may appear; the caller supplies
 * their values at evaluation time.
 */
export function compileExpression(
  expression: string,
  declared: readonly string[] = [],
): CompiledExpression | null {
  const source = expression.trim();
  if (source.length === 0) {
    throw new ExpressionError(
      "",
      "The expression is empty, so there is nothing to plot.",
    );
  }
  if (source.length > MAX_EXPRESSION_LENGTH) {
    throw new ExpressionError(
      nameToken(source),
      `The expression is longer than ${MAX_EXPRESSION_LENGTH} characters, which this build does not plot.`,
    );
  }

  let node: MathNode;
  try {
    node = parse(source);
  } catch (error) {
    throw new ExpressionError(
      nameToken(source),
      `The expression could not be read: ${nameToken(source)}`,
      { cause: error },
    );
  }

  // The model declares its parameters, and those names are legal symbols; an
  // undeclared one is still a refusal, because it is a name nobody defined.
  const allowedSymbols = new Set(ALLOWED_SYMBOLS);
  for (const name of declared) allowedSymbols.add(name);

  const offence = firstOffence(node, allowedSymbols);
  if (offence !== null) {
    throw new ExpressionError(
      offence,
      `The expression uses ${offence}, which this build does not plot.`,
    );
  }

  let usesX = false;
  const mentioned = new Set<string>();
  for (const child of node.filter((entry) => entry.type === "SymbolNode")) {
    const name = symbolOf(child);
    if (name === "x") usesX = true;
    if (declared.includes(name)) mentioned.add(name);
  }

  // A constant such as `pi` parses and is allowed, but it is not a function of
  // x; the caller sets the equation and skips the curve.
  if (!usesX) return null;

  const compiled = node.compile();
  const parameters = declared.filter((name) => mentioned.has(name));

  return {
    usesX,
    parameters,
    evaluate(scope) {
      try {
        // `ln` is not a mathjs function; `Math.log` is the same natural log.
        const value: unknown = compiled.evaluate({ ...scope, ln: Math.log });
        return typeof value === "number" && Number.isFinite(value)
          ? value
          : null;
      } catch {
        return null;
      }
    },
  };
}
