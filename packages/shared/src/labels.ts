/**
 * The label vocabulary.
 *
 * A label is the one thing a person writes about a reference, and the one thing
 * the agent reads about it: no pixels leave the server, and a wrong grouping
 * points at an editable field instead of an unfalsifiable guess.
 *
 * Ids are sent to the model as Choice option names, so they are descriptive
 * (`typography`, not `t1`). The same descriptions are the model's criteria and
 * the table in `docs/labelling.md`, which a test keeps in step.
 *
 * A label does not have to resolve. "too corporate" is a perfectly good label
 * that names no facet; it stays readable and stays out of every group, which is
 * the right answer rather than a failure to fix with a catch-all option.
 */
export const LABEL_FACET_IDS = [
  "layout",
  "typography",
  "colour",
  "imagery",
  "texture",
  "product",
  "interaction",
] as const;

export type LabelFacetId = (typeof LABEL_FACET_IDS)[number];

export type LabelFacet = {
  id: LabelFacetId;
  /** Shown as a suggested chip, and as the option name the model sees. */
  name: string;
  /** What belongs here, written for the model and for a person choosing. */
  description: string;
  /**
   * Free text that resolves without a model call. Matched against whole words,
   * so `grid` finds a layout label but `griddle` does not.
   *
   * Kept to words that nearly always mean one facet in a mood-board label.
   * `screen`, `shot`, `pattern` and `print` were deliberately left out: a
   * screenshot filed for its layout is not an interaction reference, and a
   * silent mis-file is worse than one more model call.
   */
  aliases: readonly string[];
};

export const LABEL_VOCABULARY: readonly LabelFacet[] = [
  {
    id: "layout",
    name: "Layout",
    description:
      "The structure of a screen or page: grids, columns, spacing, alignment and white space, and where things sit relative to each other. Filed for its composition rather than for what it shows.",
    aliases: ["structure", "grid", "composition", "spacing", "alignment", "column"],
  },
  {
    id: "typography",
    name: "Typography",
    description:
      "Lettering: typefaces, type size, weight, hierarchy, spacing between letters and lines, and treatments such as all caps or condensed faces.",
    aliases: ["type", "typeface", "font", "fonts", "lettering", "headline"],
  },
  {
    id: "colour",
    name: "Colour",
    description:
      "Palette and tone: swatches, combinations, gradients, contrast, and the feeling a colour range sets. Two colours chosen to sit beside each other belong here.",
    aliases: ["color", "colors", "colours", "palette", "contrast", "hue"],
  },
  {
    id: "imagery",
    name: "Imagery",
    description:
      "Pictures as pictures: photography, illustration, icons and collage, and the treatment of an image itself when the picture is the point.",
    aliases: ["image", "images", "photo", "photos", "photography", "illustration", "icon", "icons", "picture"],
  },
  {
    id: "texture",
    name: "Texture",
    description:
      "Surface and material: paper grain, fabric, concrete, paint and print finish. Anything whose interest is how it would feel.",
    aliases: ["material", "grain", "surface", "fabric", "finish"],
  },
  {
    id: "product",
    name: "Product",
    description:
      "An object or thing being shown: a physical item, packaging, or a piece of interface presented as the subject rather than as a layout.",
    aliases: ["object", "packaging", "merch"],
  },
  {
    id: "interaction",
    name: "Interaction",
    description:
      "How something works: flows, screens, states, components and interface patterns. A sketch of a flow belongs here.",
    aliases: ["flow", "flows", "ui", "ux", "component", "components"],
  },
];

/**
 * Labels are metadata on an element, and `parseSceneElement` does not bound
 * unknown fields: an uncapped `customData` would ride along in every `elements`
 * message and in the `boards.elements` jsonb row. Same ceiling as a board title.
 */
export const LABEL_MAX_LENGTH = 120;

export function isLabelFacetId(value: unknown): value is LabelFacetId {
  return (LABEL_FACET_IDS as readonly unknown[]).includes(value);
}

/** Collapses whitespace and enforces the cap. Applied at the editing boundary. */
export function trimLabel(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, LABEL_MAX_LENGTH);
}

/** Lowercase, punctuation to spaces: `"Grid / structure"` → `"grid structure"`. */
export function normaliseLabel(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Resolves a label to a facet without asking a model.
 *
 * Whole-word matching on purpose: substring matching turns `"social"` into
 * `"icon"`'s neighbour and makes the deterministic pass a source of confident
 * nonsense. Anything this cannot settle goes to the model, which is the one
 * judgement worth paying for.
 */
export function facetForLabel(raw: string): LabelFacetId | null {
  const normalised = normaliseLabel(raw);
  if (!normalised) return null;

  const exact = LABEL_VOCABULARY.find(
    (facet) =>
      facet.id === normalised ||
      facet.name.toLowerCase() === normalised ||
      facet.aliases.includes(normalised),
  );
  if (exact) return exact.id;

  const words = new Set(normalised.split(" "));
  const byWord = LABEL_VOCABULARY.find(
    (facet) => words.has(facet.id) || facet.aliases.some((alias) => words.has(alias)),
  );
  return byWord?.id ?? null;
}

export type QqdrawLabelData = {
  /** The person's words, shown as typed. Never rewritten into a canonical id. */
  label?: string;
  /** The resolved facet, used for grouping and never displayed. */
  facet?: LabelFacetId | null;
};

/** Reads the qqdraw block off an element without assuming it is well formed. */
export function readLabel(element: {
  customData?: unknown;
}): { label: string | null; facet: LabelFacetId | null } {
  const custom = element.customData;
  if (!custom || typeof custom !== "object") return { label: null, facet: null };

  const qqdraw = (custom as { qqdraw?: unknown }).qqdraw;
  if (!qqdraw || typeof qqdraw !== "object") return { label: null, facet: null };

  const { label, facet } = qqdraw as QqdrawLabelData;
  return {
    label: typeof label === "string" && label.trim().length > 0 ? label : null,
    facet: isLabelFacetId(facet) ? facet : null,
  };
}
