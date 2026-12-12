import type { PlanNodeKind } from "../plan.ts";
import { hash } from "./indices.ts";

/** Muted, so a frame reads as a container and not as content. */
export const FRAME_STROKE = "#adb5bd";
export const NODE_STROKE = "#1e1e1e";
/**
 * A boundary's line, and the wash inside it.
 *
 * Grey rather than a colour: a boundary says where something runs, and a colour
 * would read as a category — the same job a node's fill does. The wash is pale
 * enough that a node's own tint still separates from it.
 */
export const GROUP_STROKE = "#868e96";
export const GROUP_INNER_STROKE = "#adb5bd";
export const GROUP_FILL = "#f8f9fa";
export const GROUP_FONT_SIZE = 13;
export const GROUP_LABEL_COLOR = "#495057";
/** Inset of a boundary's own words from its top-left corner. */
export const GROUP_LABEL_INSET = 14;
/** Softer than a node outline: an edge is a connection, not a thing. */
export const EDGE_STROKE = "#495057";
export const HEADER_TEXT_COLOR = "#343a40";
/** A lifeline is furniture: it must read as a guide, not as a message. */
export const LIFELINE_STROKE = "#adb5bd";
/** A fragment is a frame inside a frame, so it is drawn lighter than a node. */
export const FRAGMENT_STROKE = "#868e96";
export const FRAGMENT_FONT_SIZE = 11;
/** Pale enough that an arrow crossing an activation bar still reads. */
export const BAR_FILL = "#f1f3f5";

export const TRANSPARENT = "transparent";
/** Helvetica: present in every Excalidraw build, unlike the novelty faces. */
export const FONT_FAMILY = 2;
export const NODE_FONT_SIZE = 16;
export const EDGE_FONT_SIZE = 12;
export const HEADER_FONT_SIZE = 15;
export const LINE_HEIGHT = 1.25;
export const BINDING_GAP = 4;

/**
 * How one kind of node is drawn.
 *
 * The planner answers with meaning only, so style is decided here — and decided
 * per kind rather than per node, because a diagram whose boxes each pick their
 * own colour reads as noise. `fill` is a pale tint of the kind's accent: dark
 * enough to separate a box from the canvas, light enough that the charcoal label
 * bound inside it stays legible.
 */
export type NodeStyle = {
  shape: "rectangle" | "diamond" | "ellipse";
  fill: string;
  /** Rounded corners: a card rather than a tax form. */
  rounded: boolean;
  strokeWidth: number;
  dashed: boolean;
  /** A name reads centred; a column of attributes reads down its left edge. */
  align?: "left" | "center";
};

export const NODE_STYLES: Record<PlanNodeKind, NodeStyle> = {
  service: { shape: "rectangle", fill: "#e7f5ff", rounded: true, strokeWidth: 2, dashed: false },
  step: { shape: "rectangle", fill: "#f1f3f5", rounded: true, strokeWidth: 2, dashed: false },
  store: { shape: "rectangle", fill: "#fff3bf", rounded: true, strokeWidth: 2, dashed: false },
  // A place where one thing becomes another: a diamond reads that way whether
  // the request was about a queue or about a choice.
  queue: { shape: "diamond", fill: "#f3d9fa", rounded: false, strokeWidth: 2, dashed: false },
  decision: { shape: "diamond", fill: "#d3f9d8", rounded: false, strokeWidth: 2, dashed: false },
  actor: { shape: "ellipse", fill: "#ffdeeb", rounded: false, strokeWidth: 2, dashed: false },
  // Data rather than process: a card whose label lists the fields, left-aligned
  // because a column of attributes is read down its first letter.
  entity: { shape: "rectangle", fill: "#e3fafc", rounded: false, strokeWidth: 2, dashed: false, align: "left" },
  // A condition the flow can rest in: a rounded card, like Mermaid's states.
  state: { shape: "rectangle", fill: "#e6fcf5", rounded: true, strokeWidth: 2, dashed: false },
  // A start is a filled dot, an end is a ring. Neither carries words.
  start: { shape: "ellipse", fill: NODE_STROKE, rounded: false, strokeWidth: 1, dashed: false },
  end: { shape: "ellipse", fill: TRANSPARENT, rounded: false, strokeWidth: 4, dashed: false },
  note: { shape: "rectangle", fill: "#fff9db", rounded: false, strokeWidth: 1.5, dashed: true },
};

/**
 * Accent for a region's header rule, keyed off its role.
 *
 * Derived rather than assigned so a rebuild of the same request is identical.
 * Six values against the five regions a turn reserves means two regions can
 * share one; the heading text, not the colour, is what names a block.
 */
const REGION_ACCENTS = ["#4c6ef5", "#0ca678", "#f08c00", "#ae3ec9", "#e8590c", "#1098ad"];

export function accentFor(regionId: string): string {
  return REGION_ACCENTS[hash(regionId) % REGION_ACCENTS.length]!;
}

/** Inset of the heading from the frame's left and top edges. */
export const HEADER_INSET = 20;
export const HEADER_RULE_WIDTH = 4;
export const HEADER_RULE_HEIGHT = 18;
