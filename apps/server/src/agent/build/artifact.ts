import type { SceneElement, SceneFile } from "@qqdraw/shared";
import type { LaidOutPlan, RoutePoint } from "../layout.ts";
import type { LaidOutMath } from "../math.ts";
import type { LaidOutSequence } from "../sequence.ts";
import { buildDiagram } from "./diagram.ts";
import { labelAnchor } from "./elements.ts";
import { buildMath, mathFiles } from "./math.ts";
import { buildSequence } from "./sequence.ts";
import {
  GROUP_LABEL_INSET,
  HEADER_FONT_SIZE,
  HEADER_INSET,
  HEADER_RULE_WIDTH,
  LINE_HEIGHT,
} from "./style.ts";
import type { BuildOptions } from "./types.ts";

/** A laid-out artifact of any kind: what a worker frames, then fills. */
export type ArtifactLayout =
  | { kind: "diagram"; layout: LaidOutPlan }
  | { kind: "sequence"; layout: LaidOutSequence }
  | { kind: "math"; layout: LaidOutMath };

/**
 * The files an artifact's elements point at.
 *
 * Empty for everything but a calculation: a diagram is made of shapes the
 * canvas draws from its own element data, and an equation is a picture.
 */
export function artifactFiles(
  artifact: ArtifactLayout,
  options: BuildOptions,
): SceneFile[] {
  return artifact.kind === "math" ? mathFiles(artifact.layout, options) : [];
}

/**
 * The one place a region's kind becomes a builder.
 *
 * The supervisor reserves a frame before anything knows what fills it, so every
 * kind answers the same three-part contract — frame alone, contents alone, or
 * both. Dispatching here is what keeps `run.ts` from asking a region what kind
 * of thing it is holding.
 */
export function buildArtifact(
  artifact: ArtifactLayout,
  options: BuildOptions,
): SceneElement[] {
  if (artifact.kind === "sequence") {
    return buildSequence(artifact.layout, options);
  }
  if (artifact.kind === "math") {
    return buildMath(artifact.layout, options);
  }
  return buildDiagram(artifact.layout, options);
}

/**
 * One place a cursor stops, and what lands while it rests there.
 *
 * A whole region arriving in one batch is a paste: the drawer's cursor moves
 * once and then sits still while fifteen shapes appear between two frames. A
 * diagram is built in the order it is read — heading, then each box, then each
 * arrow — so handing it over in that order is what lets a cursor appear to be
 * drawing it.
 */
export type ArtifactStop = {
  /** Where the cursor sits while these elements appear, in scene coordinates. */
  at: RoutePoint;
  /** What lands there, in draw order. */
  elements: SceneElement[];
  /**
   * What kind of action this is, which is what lets a caller decide which stops
   * may be reordered: a box is part of the story, an arrow is a connection.
   */
  kind: "heading" | "node" | "edge" | "line" | "block";
  /**
   * How many of the region's drawables this stop completes.
   *
   * Progress is counted in drawables — a box, an arrow — rather than in
   * elements, because a node is a shape and a label that read as one thing. A
   * heading and a frame complete none of them.
   */
  drawables: number;
};

/**
 * Splits an artifact into the stops a cursor draws it with.
 *
 * Grouped by what a person would draw as one action: a heading, a box with its
 * label, an arrow with its label and its cardinalities. Groups come back in
 * emission order, which is also layering order — a container before the things
 * bound to it — so adding them one at a time can never leave an arrow bound to
 * a box that does not exist yet.
 *
 * A sequence is the exception, and the reason is the diagram's: a sequence is
 * read as one timeline, so its rows land together rather than under a cursor
 * that would be walking a lifeline for its own sake.
 */
export function artifactStops(
  artifact: ArtifactLayout,
  options: BuildOptions,
): ArtifactStop[] {
  const elements = buildArtifact(artifact, options);
  const originX = options.originX;
  const originY = options.originY;

  const centre: RoutePoint = {
    x: originX + artifact.layout.width / 2,
    y: originY + artifact.layout.height / 2,
  };

  if (artifact.kind === "sequence") {
    const { messages, notes, fragments } = artifact.layout;
    return [
      {
        at: centre,
        elements,
        kind: "block",
        drawables: messages.length + notes.length + fragments.length,
      },
    ];
  }

  // Only the contents are grouped: a frame is one thing in one place, and the
  // supervisor draws those itself before any worker sits down.
  if (options.part === "frame") {
    return [{ at: centre, elements, kind: "block", drawables: 0 }];
  }

  const prefix = `${options.requestId}-${options.workerId}`;

  // Where a group rests, taken from the layout rather than from the elements:
  // a group's anchor is a place on the drawing — the middle of a box, the
  // middle of a line — and element bounds only approximate that, because a text
  // element is sized by its glyph run and an arrow's box is its whole path.
  const anchorAt = new Map<string, RoutePoint>();
  const anchorFor = (key: string): RoutePoint =>
    anchorAt.get(key) ?? centre;

  anchorAt.set("header", {
    x: originX + HEADER_INSET + HEADER_RULE_WIDTH + 12,
    y: originY + 16 + (HEADER_FONT_SIZE * LINE_HEIGHT) / 2,
  });

  const groupOf = new Map<string, string>();
  const kindOf = new Map<string, ArtifactStop["kind"]>();
  groupOf.set(`${prefix}-h-rule`, "header");
  groupOf.set(`${prefix}-h-title`, "header");
  kindOf.set("header", "heading");

  if (artifact.kind === "math") {
    // One stop per line of working: a caption and the maths it introduces are
    // one thought, so they land together rather than a line apart.
    for (const [index, step] of artifact.layout.steps.entries()) {
      const key = `eq:${index}`;
      anchorAt.set(key, {
        x: originX + step.x + step.width / 2,
        y: originY + step.y + step.height / 2,
      });
      groupOf.set(`${prefix}-eq-note-${index}`, key);
      groupOf.set(`${prefix}-eq-${index}`, key);
      kindOf.set(key, "line");
    }
  }

  if (artifact.kind === "diagram") {
    // Boundaries, outermost first, so a container lands before what it holds.
    for (const group of artifact.layout.groups) {
      const key = `g:${group.id}`;
      anchorAt.set(key, {
        x: originX + group.x + GROUP_LABEL_INSET,
        y: originY + group.y + GROUP_LABEL_INSET / 2,
      });
      groupOf.set(`${prefix}-g-${group.id}`, key);
      groupOf.set(`${prefix}-g-${group.id}-t`, key);
      kindOf.set(key, "node");
    }

    for (const node of artifact.layout.nodes) {
      const key = `n:${node.id}`;
      anchorAt.set(key, {
        x: originX + node.x + node.width / 2,
        y: originY + node.y + node.height / 2,
      });
      groupOf.set(`${prefix}-n-${node.id}`, key);
      groupOf.set(`${prefix}-t-${node.id}`, key);
      kindOf.set(key, "node");
    }

    for (const edge of artifact.layout.edges) {
      const key = `e:${edge.from}->${edge.to}`;
      const anchor = labelAnchor(edge.points);
      anchorAt.set(key, { x: originX + anchor.x, y: originY + anchor.y });

      const arrowId = `${prefix}-e-${edge.from}-${edge.to}`;
      groupOf.set(arrowId, key);
      groupOf.set(`${arrowId}-label`, key);
      // Cardinalities count the two ends of this arrow, so they belong to its stop.
      groupOf.set(`${arrowId}-from`, key);
      groupOf.set(`${arrowId}-to`, key);
      kindOf.set(key, "edge");
    }
  }

  const stops: ArtifactStop[] = [];
  const stopOf = new Map<string, number>();

  for (const element of elements) {
    const key = groupOf.get(element.id);

    if (key !== undefined) {
      const seen = stopOf.get(key);
      if (seen !== undefined) {
        stops[seen]!.elements.push(element);
        continue;
      }

      stopOf.set(key, stops.length);
      stops.push({
        at: anchorFor(key),
        elements: [element],
        kind: kindOf.get(key) ?? "node",
        // The heading is a title, not a box or an arrow: nothing is drawn yet.
        drawables: key === "header" ? 0 : 1,
      });
      continue;
    }

    // Never lose an element for want of a name: it rides with whatever the
    // cursor has just drawn. Every element a diagram emits is named by its
    // layout, so this is a guard rather than a path.
    const last = stops.at(-1);
    if (last) last.elements.push(element);
    else stops.push({ at: centre, elements: [element], kind: "block", drawables: 0 });
  }

  return stops;
}
