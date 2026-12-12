import {
  MAX_SCAFFOLD_ITEMS,
  MAX_SCAFFOLD_ITEM,
  MAX_SCAFFOLD_LABEL,
  MAX_SCAFFOLD_SECTIONS,
  MAX_SCAFFOLD_TITLE,
  SCAFFOLDS,
  isScaffoldTemplate,
  type Quadrant,
  type ScaffoldPlan,
  type ScaffoldSection,
} from "@qqdraw/shared";

/**
 * The scaffold wire parser: validates a plan against the catalog's caps and clips
 * its text. The geometry that turns a parsed plan into elements lives in
 * `./scaffold`, which re-exports this module for a single import site.
 */
export type ScaffoldParse =
  | { ok: true; scaffold: ScaffoldPlan }
  | { ok: false; error: string };

export const QUADRANTS: readonly Quadrant[] = ["tl", "tr", "bl", "br"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clip(value: string, limit: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, limit);
}

/**
 * Reads a scaffold off the wire.
 *
 * Strict about structure and lax about words: an unknown template is a repair
 * turn, because drawing a kanban for someone who asked for a mind map is the
 * failure this mode exists to prevent. A long item is clipped, because a model
 * that wrote a sentence into a sticky note has not misunderstood the request.
 *
 * An empty `sections` array is a legitimate answer, and it is the one that makes
 * a blank retro instant: code fills the headings from the catalog.
 */
export function parseScaffold(value: unknown): ScaffoldParse {
  if (!isRecord(value)) {
    return { ok: false, error: "scaffold must be an object" };
  }

  if (typeof value.template !== "string") {
    return { ok: false, error: "scaffold.template must be a string" };
  }
  if (!isScaffoldTemplate(value.template)) {
    return {
      ok: false,
      error: `scaffold.template "${value.template}" is not one of ${SCAFFOLDS.map((entry) => entry.id).join(", ")}`,
    };
  }

  if (value.title !== undefined && typeof value.title !== "string") {
    return { ok: false, error: "scaffold.title must be a string" };
  }

  const sections: ScaffoldSection[] = [];

  if (value.sections !== undefined) {
    if (!Array.isArray(value.sections)) {
      return { ok: false, error: "scaffold.sections must be an array" };
    }
    if (value.sections.length > MAX_SCAFFOLD_SECTIONS) {
      return {
        ok: false,
        error: `scaffold.sections has ${value.sections.length} entries, at most ${MAX_SCAFFOLD_SECTIONS}`,
      };
    }

    for (const [index, raw] of value.sections.entries()) {
      if (!isRecord(raw)) {
        return { ok: false, error: `scaffold.sections[${index}] must be an object` };
      }
      if (typeof raw.label !== "string" || raw.label.trim().length === 0) {
        return {
          ok: false,
          error: `scaffold.sections[${index}].label must be a non-empty string`,
        };
      }

      const items: string[] = [];
      if (raw.items !== undefined) {
        if (!Array.isArray(raw.items)) {
          return {
            ok: false,
            error: `scaffold.sections[${index}].items must be an array`,
          };
        }
        if (raw.items.length > MAX_SCAFFOLD_ITEMS) {
          return {
            ok: false,
            error: `scaffold.sections[${index}].items has ${raw.items.length} entries, at most ${MAX_SCAFFOLD_ITEMS}`,
          };
        }
        for (const [position, item] of raw.items.entries()) {
          if (typeof item !== "string") {
            return {
              ok: false,
              error: `scaffold.sections[${index}].items[${position}] must be a string`,
            };
          }
          if (item.trim().length > 0) items.push(clip(item, MAX_SCAFFOLD_ITEM));
        }
      }

      let at: Quadrant | null = null;
      if (raw.at !== undefined) {
        if (
          typeof raw.at !== "string" ||
          !QUADRANTS.includes(raw.at as Quadrant)
        ) {
          return {
            ok: false,
            error: `scaffold.sections[${index}].at must be one of ${QUADRANTS.join(", ")}`,
          };
        }
        at = raw.at as Quadrant;
      }

      sections.push({ label: clip(raw.label, MAX_SCAFFOLD_LABEL), items, at });
    }
  }

  let axes: ScaffoldPlan["axes"] = null;
  if (value.axes !== undefined) {
    if (!isRecord(value.axes)) {
      return { ok: false, error: "scaffold.axes must be an object" };
    }
    const parsed = (name: "x" | "y"): [string, string] | null => {
      const ends = value.axes && (value.axes as Record<string, unknown>)[name];
      if (ends === undefined) return null;
      if (
        !Array.isArray(ends) ||
        ends.length !== 2 ||
        typeof ends[0] !== "string" ||
        typeof ends[1] !== "string"
      ) {
        return null;
      }
      return [
        clip(ends[0], MAX_SCAFFOLD_LABEL),
        clip(ends[1], MAX_SCAFFOLD_LABEL),
      ];
    };

    const x = parsed("x");
    const y = parsed("y");
    if (!x) return { ok: false, error: "scaffold.axes.x must be two strings" };
    if (!y) return { ok: false, error: "scaffold.axes.y must be two strings" };
    axes = { x, y };
  }

  return {
    ok: true,
    scaffold: {
      template: value.template,
      title:
        typeof value.title === "string"
          ? clip(value.title, MAX_SCAFFOLD_TITLE)
          : "",
      sections,
      axes,
    },
  };
}
