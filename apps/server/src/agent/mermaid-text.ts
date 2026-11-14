/**
 * The text handling both Mermaid readers share.
 *
 * Split out because a flowchart and a sequence diagram are read the same way at
 * the edges — statements are line-oriented, comments run to the end of a line,
 * labels carry HTML and markdown noise that a box cannot render — and only differ
 * in the middle. Two copies of this would drift, and the line numbers they report
 * are what a repair turn is told.
 */

export type Statement = { text: string; line: number };

/**
 * What a reader sees in a box: the text, with the markup Mermaid would have laid
 * out flattened into words. `<br/>` becomes a space rather than a newline because
 * labels are measured as one line of characters, and emphasis marks are dropped
 * rather than drawn as asterisks.
 */
export function plainText(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#39|apos);/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function skipSpace(source: string, at: number): number {
  let cursor = at;
  while (cursor < source.length) {
    const char = source[cursor]!;
    if (char !== " " && char !== "\t") break;
    cursor++;
  }
  return cursor;
}

export function stripComment(line: string): string {
  return splitOutside(line, "%%")[0]!;
}

/**
 * One statement per line, because the grammar is line-oriented, plus the ones
 * separated by `;` on a single line. Comments never count, so a line number in an
 * error is the line the writer sees.
 */
export function splitStatements(body: string, lineOffset: number): Statement[] {
  const statements: Statement[] = [];

  body.split("\n").forEach((line, index) => {
    const number = index + 1 + lineOffset;
    for (const piece of splitOutside(stripComment(line), ";")) {
      if (piece.trim().length > 0) statements.push({ text: piece, line: number });
    }
  });

  return statements;
}

/**
 * Splits on a separator that is neither inside a quoted label nor inside a
 * shape's brackets — `A["Retry (later)"]` holds neither a `;` nor a bracket of its
 * own.
 */
export function splitOutside(line: string, separator: string): string[] {
  const pieces: string[] = [];
  let quoted = false;
  let depth = 0;
  let start = 0;

  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;

    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (quoted) continue;

    if (char === "[" || char === "(" || char === "{") depth++;
    else if (char === "]" || char === ")" || char === "}") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && line.startsWith(separator, i)) {
      pieces.push(line.slice(start, i));
      i += separator.length - 1;
      start = i + 1;
    }
  }

  pieces.push(line.slice(start));
  return pieces;
}

export type Frontmatter =
  | { ok: true; body: string; lineOffset: number; title?: string }
  | { ok: false; error: string };

/**
 * The optional `--- title: … ---` header, which costs six lines to read and means
 * the model does not have to repeat a title in the JSON envelope as well.
 */
export function stripFrontmatter(source: string): Frontmatter {
  const text = source.replace(/\r\n?/g, "\n");
  const lines = text.split("\n");

  if ((lines[0] ?? "").trim() !== "---") {
    return { ok: true, body: text, lineOffset: 0, title: undefined };
  }

  const end = lines.findIndex(
    (line, index) => index > 0 && line.trim() === "---",
  );
  if (end < 0) {
    return {
      ok: false,
      error: "the frontmatter opened with --- is never closed",
    };
  }

  const title = lines
    .slice(1, end)
    .map((line) => /^\s*title\s*:\s*(.+)$/.exec(line)?.[1])
    .find((value) => value !== undefined);

  return {
    ok: true,
    body: lines.slice(end + 1).join("\n"),
    lineOffset: end + 1,
    title:
      title === undefined
        ? undefined
        : plainText(title.replace(/^["']|["']$/g, "")),
  };
}
