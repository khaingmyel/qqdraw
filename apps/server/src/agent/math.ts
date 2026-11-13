import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";

/**
 * The TeX extensions a calculation may use, and no more.
 *
 * Registered by import, which is how MathJax v3 extends itself. The list is
 * curated rather than "everything", for two reasons: `require` would let an
 * answer load code, and `color` would let it choose colours — the palette is
 * code's to decide, as it is for every other thing the agent draws.
 *
 * `noundefined` is deliberately in: without it an unknown command is a silent
 * error, and with it the command is drawn in red, which is how `parseMath` spots
 * one instead of putting it on someone's board.
 */
import "mathjax-full/js/input/tex/base/BaseConfiguration.js";
import "mathjax-full/js/input/tex/ams/AmsConfiguration.js";
import "mathjax-full/js/input/tex/mathtools/MathtoolsConfiguration.js";
import "mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js";
import "mathjax-full/js/input/tex/noundefined/NoUndefinedConfiguration.js";
import "mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js";
import "mathjax-full/js/input/tex/cancel/CancelConfiguration.js";
import "mathjax-full/js/input/tex/physics/PhysicsConfiguration.js";

import { ARTIFACT_PADDING, HEADER_HEIGHT } from "./layout.ts";
import { MAX_PLAN_TITLE_LENGTH } from "./plan.ts";

/**
 * Worked calculations, set as maths rather than written as text.
 *
 * The canvas has no maths of its own: Excalidraw's text elements are a font and
 * a string, and there is no way to say "this is a fraction" in one. So the
 * server sets the answer itself — TeX in, SVG out — and the board receives an
 * image, which is the only thing a canvas can show exactly as typeset.
 *
 * Everything here is synchronous. MathJax's TeX→SVG path in Node needs no DOM
 * and no fonts on disk: the glyphs are paths inside the SVG. That is what lets a
 * calculation stay inside the same pure `layout → build` pipeline as a diagram,
 * with no cursor seated until every line has been checked.
 */

export const MAX_MATH_STEPS = 12;
export const MAX_MATH_TEX = 240;
export const MAX_MATH_NOTE = 72;

/** Board units per em. Slightly larger than a diagram label: this is the content. */
export const MATH_EM = 20;
/** A caption is a stage direction, not the maths, so it is set smaller. */
export const NOTE_FONT_SIZE = 12;
export const NOTE_LINE_HEIGHT = 16;

/** Between one step and the next. */
const STEP_GAP = 26;
/** Between a caption and the line it introduces. */
const NOTE_GAP = 6;
/** A box narrower than this reads as a mistake rather than a choice. */
const MIN_WIDTH = 320;

/** One line of working, and optionally why it follows from the one above. */
export type MathStep = {
  /** The reasoning, in a few words: "divide both sides by m". */
  note?: string;
  /** The line itself, in TeX, without delimiters. */
  tex: string;
};

export type MathPlan = {
  title: string;
  steps: MathStep[];
};

export type MathParse =
  | { ok: true; plan: MathPlan }
  | { ok: false; error: string };

export type RenderedMath = { svg: string; width: number; height: number };

/** The colour every line is set in: the same charcoal as a diagram's labels. */
const MATH_INK = "#1e1e1e";

/**
 * One MathJax document for the process.
 *
 * Building it is a little under a tenth of a second and rendering a line is a
 * couple of milliseconds, so it is made once at import and reused. `liteAdaptor`
 * is MathJax's own DOM stand-in, which is what makes this work without a browser.
 */
const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

const mathDocument = mathjax.document("", {
  InputJax: new TeX({
    packages: [
      "base",
      "ams",
      "mathtools",
      "newcommand",
      "noundefined",
      "boldsymbol",
      "cancel",
      "physics",
    ],
  }),
  OutputJax: new SVG({ fontCache: "local" }),
});

/**
 * Rendered lines, keyed by source.
 *
 * A measurement and the build that follows it render the same line twice, and a
 * repair turn often renders most of the same lines again. Bounded because a
 * long-lived process should not keep every equation it has ever set: a board's
 * worth of lines is a few hundred entries, and this holds several.
 */
const CACHE = new Map<string, RenderedMath>();
const CACHE_LIMIT = 500;

/**
 * Sets one line of TeX as a self-contained SVG.
 *
 * Three details make the result fit for a canvas:
 *
 * - the size comes from the `viewBox`, so a line is exactly as tall as its
 *   glyphs and the caller can lay it out like any other box;
 * - the glyph `<defs>` are local to the file, so the image needs nothing else to
 *   render — an `<img>` cannot fetch a font;
 * - the colour is written in rather than inherited, because `currentColor` in a
 *   standalone image resolves to nothing predictable.
 *
 * Returns why a line could not be set, rather than a bare failure: the reason
 * travels back to the model, which is the only thing that can fix it.
 */
function setTex(
  tex: string,
  em: number,
): { ok: true; rendered: RenderedMath } | { ok: false; error: string } {
  const key = `${em}:${tex}`;
  const cached = CACHE.get(key);
  if (cached) return { ok: true, rendered: cached };

  let rendered: string;
  try {
    rendered = adaptor.outerHTML(
      mathDocument.convert(tex, {
        display: true,
        em,
        ex: em * 0.442,
      }) as never,
    );
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  // MathJax reports a failure as an attribute on the group it could not set.
  // Nothing else in the output is red, because `color` is not one of the
  // packages above, so a red glyph means a command nobody could draw.
  const mistake = /data-mjx-error="([^"]*)"/.exec(rendered);
  if (mistake) return { ok: false, error: mistake[1] ?? "could not be set" };
  if (rendered.includes('fill="red"')) {
    return { ok: false, error: "uses a command this board does not draw" };
  }

  const svg = rendered.slice(
    rendered.indexOf("<svg"),
    rendered.lastIndexOf("</svg>") + 6,
  );
  const viewBox = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg);
  if (!viewBox) return { ok: false, error: "could not be set" };

  const [, minX, minY, boxWidth, boxHeight] = viewBox;
  const width = Math.round((Number(boxWidth) / 1000) * em);
  const height = Math.round((Number(boxHeight) / 1000) * em);
  const body = svg.slice(svg.indexOf(">") + 1);

  const result: RenderedMath = {
    // The glyph ids carry a counter that is global to the process, which would
    // make two renders of the same line differ. Stripped, the file is a function
    // of the TeX and nothing else, so a rebuild produces the same bytes.
    //
    // The root tag is rebuilt rather than copied, so it has to carry the xlink
    // namespace itself: the body refers to its glyphs as `xlink:href`, and an
    // SVG loaded through an `<img>` is parsed as XML, where an undeclared prefix
    // is a parse error rather than a missing picture.
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="${minX} ${minY} ${boxWidth} ${boxHeight}">` +
      body.replace(/MJX-\d+-/g, "MJX-").replaceAll("currentColor", MATH_INK),
    width,
    height,
  };

  if (CACHE.size >= CACHE_LIMIT) CACHE.clear();
  CACHE.set(key, result);

  return { ok: true, rendered: result };
}

/** The SVG for a line, or null when it cannot be set. */
export function renderTex(tex: string, em: number = MATH_EM): RenderedMath | null {
  const result = setTex(tex, em);
  return result.ok ? result.rendered : null;
}

/**
 * Reads a worked calculation, from an untrusted answer.
 *
 * The lines are rendered here rather than at build time, which is the point: an
 * answer with a broken environment or a command nobody has is refused with the
 * step it failed at, and the repair turn fixes that line instead of the board
 * ending up with a red smear on it.
 */
export function parseMath(
  value: unknown,
  options: { title?: string } = {},
): MathParse {
  if (!isRecord(value)) return { ok: false, error: "must be an object" };

  const title = readTitle(value.title) ?? readTitle(options.title);
  if (!title) {
    return { ok: false, error: "needs a title: what the calculation works out" };
  }

  if (!Array.isArray(value.steps) || value.steps.length === 0) {
    return { ok: false, error: "steps must be a non-empty array of lines" };
  }
  if (value.steps.length > MAX_MATH_STEPS) {
    return {
      ok: false,
      error: `too many steps: ${value.steps.length} > ${MAX_MATH_STEPS}`,
    };
  }

  const steps: MathStep[] = [];

  for (const [index, raw] of value.steps.entries()) {
    const at = `steps[${index}]`;
    if (!isRecord(raw)) return { ok: false, error: `${at} must be an object` };

    const tex = stripDelimiters(raw.tex);
    if (tex === null) {
      return {
        ok: false,
        error: `${at}.tex must be a non-empty string of at most ${MAX_MATH_TEX} characters`,
      };
    }

    if (raw.note !== undefined && typeof raw.note !== "string") {
      return { ok: false, error: `${at}.note must be a string` };
    }
    const note = typeof raw.note === "string" ? raw.note.trim() : "";
    if (note.length > MAX_MATH_NOTE) {
      return {
        ok: false,
        error: `${at}.note must be at most ${MAX_MATH_NOTE} characters`,
      };
    }

    const set = setTex(tex, MATH_EM);
    if (!set.ok) {
      return {
        ok: false,
        error: `${at}.tex is not maths the board can draw: ${set.error} — ${tex}`,
      };
    }

    steps.push(note.length > 0 ? { tex, note } : { tex });
  }

  return { ok: true, plan: { title, steps } };
}

export type LaidOutMath = {
  title: string;
  width: number;
  height: number;
  /** In draw order, positioned in artifact coordinates. */
  steps: (RenderedMath & {
    x: number;
    y: number;
    note?: string;
    /** Top of the caption, when there is one. */
    noteY?: number;
  })[];
};

/**
 * Stacks the lines under the heading, one under the next.
 *
 * Captions are left-aligned and the maths is centred, which is how a worked
 * example is set on a page: the reasoning reads as a column, and the lines it
 * produces sit in the middle where the eye goes.
 */
export function layoutMath(plan: MathPlan): LaidOutMath {
  const lines = plan.steps.map((step, index) => {
    const rendered = renderTex(step.tex);
    if (!rendered) {
      // Unreachable through `parseMath`, which refuses such a line first. A
      // stored plan is still untrusted, so it fails loudly rather than drawing
      // a gap where an equation should be.
      throw new Error(`step ${index + 1} is not drawable: ${step.tex}`);
    }
    return { ...rendered, note: step.note };
  });

  const noteWidth = (note: string | undefined): number =>
    note ? Math.ceil(note.length * NOTE_FONT_SIZE * 0.55) : 0;

  const content = Math.max(
    MIN_WIDTH - ARTIFACT_PADDING * 2,
    ...lines.map((line) => Math.max(line.width, noteWidth(line.note))),
  );
  const width = content + ARTIFACT_PADDING * 2;

  const steps: LaidOutMath["steps"] = [];
  let y = HEADER_HEIGHT;

  for (const line of lines) {
    let noteY: number | undefined;

    if (line.note) {
      noteY = y;
      y += NOTE_LINE_HEIGHT + NOTE_GAP;
    }

    steps.push({
      ...line,
      x: Math.round((width - line.width) / 2),
      y,
      ...(noteY === undefined ? {} : { noteY }),
    });

    y += line.height + STEP_GAP;
  }

  return {
    title: plan.title,
    width,
    height: Math.round(y - STEP_GAP + ARTIFACT_PADDING),
    steps,
  };
}

/**
 * A line of TeX as the model may have written it.
 *
 * Models wrap maths in the delimiters they have seen a million times — `$…$`,
 * `$$…$$`, `\[…\]` — and MathJax would set those as literal dollar signs. The
 * wrapping is punctuation about the maths, not the maths, so it is removed
 * rather than refused.
 */
function stripDelimiters(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value
    .trim()
    .replace(/^\$\$([\s\S]*)\$\$$/, "$1")
    .replace(/^\$([\s\S]*)\$$/, "$1")
    .replace(/^\\\[([\s\S]*)\\\]$/, "$1")
    .trim();

  if (trimmed.length === 0 || trimmed.length > MAX_MATH_TEX) return null;
  return trimmed;
}

function readTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value.replace(/\s+/g, " ").trim();
  if (title.length === 0 || title.length > MAX_PLAN_TITLE_LENGTH) return null;
  return title;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
