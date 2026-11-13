import {
  plainText,
  splitStatements,
  stripFrontmatter,
} from "./mermaid-text.ts";
import {
  MAX_PLAN_EDGES,
  MAX_PLAN_NODES,
  isMarkerKind,
  type DiagramPlan,
  type PlanEdge,
  type PlanNode,
  type PlanNodeKind,
  type PlanParse,
} from "./plan.ts";

/**
 * Reads a Mermaid state diagram, and hands it back as a plan.
 *
 * A state machine is a graph too — conditions, and the events that move between
 * them — so like an ERD it needs a reader rather than a layout. The one thing it
 * adds to the graph vocabulary is a mark: `[*]` is a start when it sends an
 * arrow and an end when it receives one, and each mention is its own dot rather
 * than one shared node, because a machine may begin once and finish in three
 * places.
 *
 *   stateDiagram-v2
 *     [*] --> Idle
 *     Idle --> Running: start
 *     Running --> Idle: pause
 *     Running --> [*]: finish
 *
 * Refused by name: a nested `state X { … }` (a nested machine is a region of its
 * own), `note`, and the `<<fork>>` / `<<join>>` stereotypes, which are bars
 * rather than states. `<<choice>>` maps to a diamond, because that is exactly
 * what it draws.
 */

export const MAX_STATE_TEXT = 4_000;
export const MAX_STATE_NODES = MAX_PLAN_NODES;
export const MAX_STATE_TRANSITIONS = MAX_PLAN_EDGES;
export const MAX_STATE_NAME = 48;
export const MAX_STATE_LABEL = 64;

/** The one mark: a start when it sends, an end when it receives. */
const MARK = "[*]";

export type StateOptions = {
  /** Wins over a title written in the text, as in `compileMermaid`. */
  title?: string;
};

const HEADER = /^stateDiagram(?:-v2)?$/i;
const ACCESSIBLE_TITLE = /^accTitle\s*:\s*(.+)$/i;

/**
 * `Idle --> Running: start`.
 *
 * Both sides are lazy, so the first `-->` wins and a label may contain anything
 * after its colon — including another colon.
 */
const TRANSITION = /^(.+?)\s*-->\s*(.+?)(?:\s*:\s*(.+))?$/;

/** `state "Waiting for payment" as Waiting`, or `state Idle`. */
const DECLARE = /^state\s+(?:"(.+?)"\s+as\s+)?(\S+)$/;

/** `state Waiting <<choice>>`. */
const STEREOTYPE = /^state\s+(\S+)\s*<<\s*(\w+)\s*>>$/;

/** `state Moving {` opens a nested machine. */
const COMPOSITE = /^state\s+.+\{\s*$/;

/** `Idle : waiting for a tap`. */
const DESCRIPTION = /^(\S+)\s*:\s*(.+)$/;

const NOTE = /^note\b/i;

/** Real Mermaid, and nothing a reader would see differently. */
const IGNORED = /^(?:direction|classDef|class|style|linkStyle|click)\b/i;

/** A syntax problem is a line to report, not a reason to fail a turn. */
class StateError extends Error {
  constructor(
    readonly line: number,
    message: string,
  ) {
    super(message);
  }
}

/** Whether a Mermaid answer is a state diagram, decided from its first statement. */
export function looksLikeState(source: string): boolean {
  const front = stripFrontmatter(source);
  const body = front.ok ? front.body : source;
  const first = splitStatements(body, 0)[0]?.text.trim() ?? "";
  return /^stateDiagram(?:-v2)?\b/i.test(first);
}

export function compileState(
  source: string,
  options: StateOptions = {},
): PlanParse {
  if (source.length > MAX_STATE_TEXT) {
    return {
      ok: false,
      error: `the diagram is too long: ${source.length} > ${MAX_STATE_TEXT} characters`,
    };
  }

  const front = stripFrontmatter(source);
  if (!front.ok) return front;

  const statements = splitStatements(front.body, front.lineOffset);
  const header = statements[0];
  if (!header || !HEADER.test(header.text.trim())) {
    return {
      ok: false,
      error: `line ${header?.line ?? 1}: a state diagram starts with "stateDiagram-v2"`,
    };
  }

  const nodes = new Map<string, PlanNode>();
  const descriptions = new Map<string, string>();
  const edges: PlanEdge[] = [];
  /** One arrow per ordered pair, so two events on one transition stay one arrow. */
  const byPair = new Map<string, PlanEdge>();
  let marks = 0;
  let accTitle: string | undefined;

  const declare = (
    rawId: string,
    label: string | undefined,
    line: number,
    kind: PlanNodeKind = "state",
  ): PlanNode => {
    const id = rawId.trim();

    if (id.length === 0) throw new StateError(line, "a state needs a name");
    if (id === MARK) {
      throw new StateError(line, `"[*]" belongs to a transition, not on its own`);
    }
    if (id.length > MAX_STATE_NAME) {
      throw new StateError(
        line,
        `"${shorten(id)}" is longer than ${MAX_STATE_NAME} characters`,
      );
    }

    const existing = nodes.get(id);
    if (existing) {
      // A declaration upgrades what a transition merely mentioned.
      if (label !== undefined) existing.label = label;
      if (kind !== "state") existing.kind = kind;
      return existing;
    }

    if (nodes.size >= MAX_STATE_NODES) {
      throw new StateError(line, `too many states: more than ${MAX_STATE_NODES}`);
    }

    const created: PlanNode = { id, label: label ?? id, kind };
    nodes.set(id, created);
    return created;
  };

  /** A fresh dot: each `[*]` is its own, so three endings stay three endings. */
  const mark = (kind: "start" | "end", line: number): PlanNode =>
    declare(
      freeMarkId(kind, nodes),
      "",
      line,
      kind,
    );

  const transition = (
    rawFrom: string,
    rawTo: string,
    rawLabel: string | undefined,
    line: number,
  ): void => {
    const from =
      rawFrom.trim() === MARK
        ? mark("start", line).id
        : declare(rawFrom, undefined, line).id;
    const to =
      rawTo.trim() === MARK
        ? mark("end", line).id
        : declare(rawTo, undefined, line).id;

    const words =
      rawLabel === undefined ? undefined : clip(plainText(rawLabel), line);

    const key = `${from}>${to}`;
    const existing = byPair.get(key);
    if (existing) {
      // Two events on one transition are still one arrow, and joining them says
      // "either of these moves you", which is exactly what the text says.
      const joined = existing.label
        ? words
          ? `${existing.label} / ${words}`
          : existing.label
        : words;
      if (joined !== undefined) existing.label = clip(joined, line);
      return;
    }

    if (edges.length >= MAX_STATE_TRANSITIONS) {
      throw new StateError(
        line,
        `too many transitions: more than ${MAX_STATE_TRANSITIONS}`,
      );
    }

    const edge: PlanEdge = words ? { from, to, label: words } : { from, to };
    byPair.set(key, edge);
    edges.push(edge);
  };

  try {
    for (const statement of statements.slice(1)) {
      const text = statement.text.trim();
      const line = statement.line;
      if (text.length === 0) continue;

      const title = ACCESSIBLE_TITLE.exec(text);
      if (title) {
        accTitle = plainText(title[1]!);
        continue;
      }

      if (IGNORED.test(text)) continue;

      if (NOTE.test(text)) {
        throw new StateError(
          line,
          "notes are not supported in a state diagram; put the words on the transition",
        );
      }

      if (COMPOSITE.test(text)) {
        throw new StateError(
          line,
          "a nested state is a region of its own; write its states at the top level",
        );
      }

      const stereotype = STEREOTYPE.exec(text);
      if (stereotype) {
        const [, id, flavour] = stereotype;
        if (flavour!.toLowerCase() === "choice") {
          // A choice is a diamond, which is a shape the builder already has.
          declare(id!, undefined, line, "decision");
          continue;
        }
        throw new StateError(
          line,
          `"<<${flavour}>>" is not supported; use a plain state`,
        );
      }

      const declared = DECLARE.exec(text);
      if (declared) {
        declare(
          declared[2]!,
          declared[1] === undefined ? undefined : clip(plainText(declared[1]), line),
          line,
        );
        continue;
      }

      const moving = TRANSITION.exec(text);
      if (moving) {
        const [, from, to, label] = moving;
        transition(from!, to!, label, line);
        continue;
      }

      const described = DESCRIPTION.exec(text);
      if (described) {
        const id = described[1]!;
        const node = nodes.get(id);
        if (!node || isMarkerKind(node.kind)) {
          throw new StateError(
            line,
            `"${shorten(id)}" is not a state this diagram declares`,
          );
        }
        descriptions.set(id, clip(plainText(described[2]!), line));
        continue;
      }

      throw new StateError(
        line,
        `could not read "${shorten(text)}" as a state or a transition`,
      );
    }

    const title = options.title ?? front.title ?? accTitle;
    if (!title) return { ok: false, error: "the diagram needs a title" };
    if (edges.length === 0) {
      return { ok: false, error: "the diagram has no transitions" };
    }

    const plan: DiagramPlan = {
      title,
      nodes: [...nodes.values()].map((node) => {
        const description = descriptions.get(node.id);

        // A description sits under the state's name, the way Mermaid draws it.
        return description === undefined || isMarkerKind(node.kind)
          ? node
          : { ...node, label: `${node.label}\n${description}` };
      }),
      edges,
    };

    return { ok: true, plan };
  } catch (error) {
    if (error instanceof StateError) {
      return { ok: false, error: `line ${error.line}: ${error.message}` };
    }
    throw error;
  }
}

/** `start-1`, `start-2`, skipping any name a state already took. */
function freeMarkId(
  kind: "start" | "end",
  nodes: ReadonlyMap<string, PlanNode>,
): string {
  const prefix = `${kind}-`;
  let index = 1;
  while (nodes.has(`${prefix}${index}`)) index++;
  return `${prefix}${index}`;
}

/** Shortens what an error quotes, so one long line cannot fill a repair prompt. */
function shorten(text: string): string {
  return text.length <= 24 ? text : `${text.slice(0, 24)}…`;
}

function clip(text: string, line: number): string {
  if (text.length <= MAX_STATE_LABEL) return text;
  throw new StateError(
    line,
    `"${shorten(text)}" is longer than ${MAX_STATE_LABEL} characters`,
  );
}
