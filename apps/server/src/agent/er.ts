import {
  plainText,
  splitStatements,
  stripFrontmatter,
} from "./mermaid-text.ts";
import {
  MAX_PLAN_EDGES,
  MAX_PLAN_NODES,
  type DiagramPlan,
  type PlanEdge,
  type PlanParse,
} from "./plan.ts";

/**
 * Reads a Mermaid entity-relationship diagram, and hands it back as a plan.
 *
 * An ERD is a graph — entities and the relations between them — so it needs a
 * reader, not a layout: `layoutPlan` ranks it and `buildDiagram` draws it like
 * any other diagram. That is why this file contains no geometry, and why adding
 * the dialect cost a parser rather than a second builder.
 *
 *   erDiagram
 *     CUSTOMER ||--o{ ORDER : places
 *     CUSTOMER {
 *       string id PK
 *       string email
 *     }
 *
 * One loss is deliberate: a quoted attribute comment is dropped, because it is
 * documentation for a schema rather than something a reader of the picture
 * needs, and it is usually long enough to make the box taller than the diagram.
 * Keys (`PK`, `FK`, `UK`) survive, since they are the part a reader scans for.
 */

export const MAX_ER_TEXT = 4_000;
export const MAX_ER_ENTITIES = MAX_PLAN_NODES;
export const MAX_ER_RELATIONSHIPS = MAX_PLAN_EDGES;
/** An entity is a summary, not a schema: past this, list the keys instead. */
export const MAX_ER_ATTRIBUTES = 12;
/** One rendered row, or the relationship's verb. */
export const MAX_ER_LINE = 64;
export const MAX_ER_NAME = 48;

export type ErOptions = {
  /** Wins over a title written in the text, as in `compileMermaid`. */
  title?: string;
};

const HEADER = /^erDiagram$/i;
const ACCESSIBLE_TITLE = /^accTitle\s*:\s*(.+)$/i;

/**
 * `CUSTOMER ||--o{ ORDER : places`.
 *
 * The cardinality glyph is written against the entity it counts and mirrored on
 * the right — `|o` on the left of the arrow is `o|` on the right — so both sides
 * need their own alternatives rather than one pattern.
 */
const LEFT_CARDINALITY = String.raw`(?:\|o|\|\||\}o|\}\|)`;
const RIGHT_CARDINALITY = String.raw`(?:o\||\|\||o\{|\|\{)`;
const RELATIONSHIP = new RegExp(
  String.raw`^(.+?)\s*(${LEFT_CARDINALITY})\s*(--|\.\.)\s*(${RIGHT_CARDINALITY})\s*(.+?)\s*:\s*(.+)$`,
);

/** `CUSTOMER {` opens an attribute block. */
const BLOCK_OPEN = /^(.+?)\s*\{$/;
/** A block written on one line, which this reader will not guess at. */
const INLINE_BLOCK = /^(.+?)\s*\{.+\}$/;
/** `ALIAS[Readable name]`. */
const ALIAS = /^([^\s[]+)\s*\[(.+)\]$/;
const QUOTED = /^"(.*)"$/;

/** What a cardinality glyph means, as a reader says it. */
const CARDINALITY: Record<string, string> = {
  "|o": "0..1",
  "o|": "0..1",
  "||": "1",
  "}o": "0..*",
  "o{": "0..*",
  "}|": "1..*",
  "|{": "1..*",
};

/** `type name` optionally followed by keys and a quoted comment. */
const ATTRIBUTE = /^(\S+)\s+([^\s,]+)(.*)$/;

type Entity = { id: string; label: string; attributes: string[] };

/** A syntax problem is a line to report, not a reason to fail a turn. */
class ErError extends Error {
  constructor(
    readonly line: number,
    message: string,
  ) {
    super(message);
  }
}

/** Whether a Mermaid answer is an ER diagram, decided from its first statement. */
export function looksLikeEr(source: string): boolean {
  const front = stripFrontmatter(source);
  const body = front.ok ? front.body : source;
  const first = splitStatements(body, 0)[0]?.text.trim() ?? "";
  return /^erDiagram\b/i.test(first);
}

export function compileEr(source: string, options: ErOptions = {}): PlanParse {
  if (source.length > MAX_ER_TEXT) {
    return {
      ok: false,
      error: `the diagram is too long: ${source.length} > ${MAX_ER_TEXT} characters`,
    };
  }

  const front = stripFrontmatter(source);
  if (!front.ok) return front;

  const statements = splitStatements(front.body, front.lineOffset);
  const header = statements[0];
  if (!header || !HEADER.test(header.text.trim())) {
    return {
      ok: false,
      error: `line ${header?.line ?? 1}: an entity-relationship diagram starts with "erDiagram"`,
    };
  }

  const entities = new Map<string, Entity>();
  const edges: PlanEdge[] = [];
  let accTitle: string | undefined;

  /** The block being read, and the line that opened it. */
  let open: { entity: Entity; line: number } | null = null;

  /** An entity exists from its first mention, as in Mermaid. */
  const touch = (raw: string, line: number): Entity => {
    const { id, label } = readName(raw, line);
    const existing = entities.get(id);

    if (existing) {
      // A later alias upgrades a bare id, exactly as a sequence declaration does.
      if (label !== id && existing.label === existing.id) existing.label = label;
      return existing;
    }

    if (entities.size >= MAX_ER_ENTITIES) {
      throw new ErError(line, `too many entities: more than ${MAX_ER_ENTITIES}`);
    }

    const created: Entity = { id, label, attributes: [] };
    entities.set(id, created);
    return created;
  };

  try {
    for (const statement of statements.slice(1)) {
      const text = statement.text.trim();
      const line = statement.line;
      if (text.length === 0) continue;

      if (open) {
        if (text === "}") {
          open = null;
          continue;
        }
        if (open.entity.attributes.length >= MAX_ER_ATTRIBUTES) {
          throw new ErError(
            line,
            `"${open.entity.label}" has more than ${MAX_ER_ATTRIBUTES} attributes; list the keys, not the whole schema`,
          );
        }
        open.entity.attributes.push(readAttribute(text, line));
        continue;
      }

      const title = ACCESSIBLE_TITLE.exec(text);
      if (title) {
        accTitle = plainText(title[1]!);
        continue;
      }

      if (text === "}") throw new ErError(line, `"}" closes nothing`);

      const relationship = RELATIONSHIP.exec(text);
      if (relationship) {
        const [, left, leftCardinality, identification, rightCardinality, right, verb] =
          relationship;

        const from = touch(left!, line);
        const to = touch(right!, line);
        const label = plainText(verb!);
        if (label.length === 0) {
          throw new ErError(line, "a relationship needs a word after the colon");
        }
        if (edges.length >= MAX_ER_RELATIONSHIPS) {
          throw new ErError(
            line,
            `too many relationships: more than ${MAX_ER_RELATIONSHIPS}`,
          );
        }

        edges.push({
          from: from.id,
          to: to.id,
          label: limited(label, line),
          // `..` is a non-identifying relationship: the child can exist without
          // the parent, which is exactly what a dashed line says.
          ...(identification === ".." ? { dashed: true } : {}),
          fromCardinality: cardinality(leftCardinality!),
          toCardinality: cardinality(rightCardinality!),
        });
        continue;
      }

      const block = BLOCK_OPEN.exec(text);
      if (block) {
        open = { entity: touch(block[1]!, line), line };
        continue;
      }

      if (INLINE_BLOCK.test(text)) {
        throw new ErError(
          line,
          "write each attribute on its own line, between { and }",
        );
      }

      if (/[|{}]/.test(text) || /--|\.\./.test(text)) {
        // It looks like a relationship that did not parse, and saying so is more
        // useful than reporting it as a bad entity name.
        throw new ErError(
          line,
          `could not read "${shorten(text)}" as a relationship; write "A ||--o{ B : label"`,
        );
      }

      // A bare name declares an entity that has no attributes yet.
      touch(text, line);
    }

    if (open) {
      throw new ErError(
        open.line,
        `the attributes of "${open.entity.label}" are never closed with "}"`,
      );
    }

    const title = options.title ?? front.title ?? accTitle;
    if (!title) return { ok: false, error: "the diagram needs a title" };
    if (entities.size === 0) return { ok: false, error: "the diagram has no entities" };

    const plan: DiagramPlan = {
      title,
      nodes: [...entities.values()].map((entity) => ({
        id: entity.id,
        label: labelOf(entity),
        kind: "entity",
      })),
      edges,
    };

    return { ok: true, plan };
  } catch (error) {
    if (error instanceof ErError) {
      return { ok: false, error: `line ${error.line}: ${error.message}` };
    }
    throw error;
  }
}

/**
 * The words in a box: the name, then a blank line, then one row per attribute.
 *
 * The blank line stands in for the rule Mermaid draws between the two. A single
 * text block cannot draw a rule, and a row of dashes pretending to be one reads
 * as data.
 */
function labelOf(entity: Entity): string {
  if (entity.attributes.length === 0) return entity.label;
  return [entity.label, "", ...entity.attributes].join("\n");
}

function readName(raw: string, line: number): { id: string; label: string } {
  const text = raw.trim();

  const alias = ALIAS.exec(text);
  if (alias) {
    const id = unquote(alias[1]!);
    if (id.length === 0) throw new ErError(line, "an alias needs a name");
    return { id, label: plainText(alias[2]!) || id };
  }

  const quoted = QUOTED.exec(text);
  const id = quoted ? quoted[1]!.trim() : text;

  if (id.length === 0 || id.length > MAX_ER_NAME) {
    throw new ErError(
      line,
      `"${shorten(text)}" is not a name an entity can have`,
    );
  }
  // An unquoted name is one word: a space is two entities or a typo, and a
  // brace or colon belongs to the syntax around it.
  if (!quoted && /[\s{}:]/.test(id)) {
    throw new ErError(
      line,
      `could not read "${shorten(text)}" as an entity; quote a name with spaces`,
    );
  }

  return { id, label: id };
}

function readAttribute(text: string, line: number): string {
  const match = ATTRIBUTE.exec(text);
  if (!match) {
    throw new ErError(
      line,
      `could not read "${shorten(text)}" as an attribute; write "type name"`,
    );
  }

  const [, type, name, rest] = match;
  // Keys are the part a reader scans for; a quoted comment is not.
  const keys = (rest ?? "").match(/\b(?:PK|FK|UK)\b/gi) ?? [];
  const row = [type!, name!, ...keys.map((key) => key.toUpperCase())].join(" ");

  return limited(row, line);
}

function cardinality(symbol: string): string {
  const text = CARDINALITY[symbol];
  // Unreachable: the relationship pattern admits exactly these seven glyphs.
  if (!text) throw new Error(`unreadable cardinality: ${symbol}`);
  return text;
}

/** Shortens what an error quotes, so one long line cannot fill a repair prompt. */
function shorten(text: string): string {
  return text.length <= 24 ? text : `${text.slice(0, 24)}…`;
}

/** Refuses a row or a verb that would not fit on one line of a box. */
function limited(text: string, line: number): string {
  if (text.length <= MAX_ER_LINE) return text;
  throw new ErError(
    line,
    `"${shorten(text)}" is longer than ${MAX_ER_LINE} characters`,
  );
}

function unquote(value: string): string {
  return value.replace(/^"|"$/g, "").trim();
}
