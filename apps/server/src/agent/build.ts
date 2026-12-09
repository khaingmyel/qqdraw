import { generateNKeysBetween } from "fractional-indexing";
import {
  isLinearElement,
  normaliseLinearPoints,
  type SceneElement,
  type SceneFile,
} from "@qqdraw/shared";
import { ARTIFACT_PADDING, type LaidOutPlan, type RoutePoint } from "./layout.ts";
import {
  NOTE_FONT_SIZE,
  NOTE_LINE_HEIGHT,
  type LaidOutMath,
} from "./math.ts";
import { isMarkerKind, type PlanNodeKind } from "./plan.ts";
import type { LaidOutSequence } from "./sequence.ts";

/**
 * Turns a laid-out plan into scene elements.
 *
 * Pure and deterministic: same plan, same options, same elements — which is
 * what makes an agent turn replayable, diffable and revertible. Ids derive from
 * the request and worker rather than from randomness, so "which elements did
 * this worker draw" is answerable by looking at an id.
 *
 * The bindings are the part that matters. An arrow that is merely near two boxes
 * looks like a diagram; an arrow bound to them *is* one — drag a node and the
 * edge follows, because the drawer re-routes it. That is exactly the detail a
 * model gets wrong and code gets right.
 *
 * Indices are explicit rather than null. A null index lets the browser assign
 * one from the array order it happens to have, and its sort comparator keeps
 * array order only when *both* elements have an index — so a batch of unreviewed
 * elements lands in an order nobody chose, and a label can end up before the box
 * it labels. Excalidraw treats that as a broken scene. Here the builder says the
 * order once, so every client agrees.
 */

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
const GROUP_STROKE = "#868e96";
const GROUP_INNER_STROKE = "#adb5bd";
const GROUP_FILL = "#f8f9fa";
const GROUP_FONT_SIZE = 13;
const GROUP_LABEL_COLOR = "#495057";
/** Inset of a boundary's own words from its top-left corner. */
const GROUP_LABEL_INSET = 14;
/** Softer than a node outline: an edge is a connection, not a thing. */
const EDGE_STROKE = "#495057";
const HEADER_TEXT_COLOR = "#343a40";
/** A lifeline is furniture: it must read as a guide, not as a message. */
const LIFELINE_STROKE = "#adb5bd";
/** A fragment is a frame inside a frame, so it is drawn lighter than a node. */
const FRAGMENT_STROKE = "#868e96";
const FRAGMENT_FONT_SIZE = 11;
/** Pale enough that an arrow crossing an activation bar still reads. */
const BAR_FILL = "#f1f3f5";

const TRANSPARENT = "transparent";
/** Helvetica: present in every Excalidraw build, unlike the novelty faces. */
const FONT_FAMILY = 2;
const NODE_FONT_SIZE = 16;
const EDGE_FONT_SIZE = 12;
const HEADER_FONT_SIZE = 15;
const LINE_HEIGHT = 1.25;
const BINDING_GAP = 4;

/**
 * How one kind of node is drawn.
 *
 * The planner answers with meaning only, so style is decided here — and decided
 * per kind rather than per node, because a diagram whose boxes each pick their
 * own colour reads as noise. `fill` is a pale tint of the kind's accent: dark
 * enough to separate a box from the canvas, light enough that the charcoal label
 * bound inside it stays legible.
 */
type NodeStyle = {
  shape: "rectangle" | "diamond" | "ellipse";
  fill: string;
  /** Rounded corners: a card rather than a tax form. */
  rounded: boolean;
  strokeWidth: number;
  dashed: boolean;
  /** A name reads centred; a column of attributes reads down its left edge. */
  align?: "left" | "center";
};

const NODE_STYLES: Record<PlanNodeKind, NodeStyle> = {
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

function accentFor(regionId: string): string {
  return REGION_ACCENTS[hash(regionId) % REGION_ACCENTS.length]!;
}

/** Inset of the heading from the frame's left and top edges. */
const HEADER_INSET = 20;
const HEADER_RULE_WIDTH = 4;
const HEADER_RULE_HEIGHT = 18;

export type BuildOptions = {
  requestId: string;
  workerId: string;
  /** The person who asked: provenance a shared board can attribute. */
  by: string;
  /**
   * Stable per region, and shared by the supervisor and the worker.
   *
   * The frame id derives from it, which is what lets a supervisor reserve a
   * frame and its worker fill it without either needing the other's id.
   */
  regionId?: string;
  /** Top-left of the artifact in scene coordinates. */
  originX: number;
  originY: number;
  /**
   * Which half to emit. The supervisor draws frames first — the frame *is* the
   * reservation — and the worker then draws contents into it.
   */
  part?: "all" | "frame" | "contents";
  /** Injected so a test can pin `updated`; defaults to now. */
  now?: number;
};

/** The frame a region owns. Deterministic from request and region. */
export function frameIdFor(requestId: string, regionId: string): string {
  return `${requestId}-frame-${regionId}`;
}

/** FNV-1a: a stable seed and nonce from an id, so nothing is random. */
function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}

const BASE_62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/**
 * `q` starts an 18-character integer key in fractional-indexing: a key's
 * integer part is as long as its head character implies. A hand-made key is
 * short (`a0`, `b00`), so an 18-character key cannot collide with one — and it
 * sorts after them, which is where newly drawn work belongs.
 */
const INDEX_HEAD = "q";
const INDEX_DIGITS = 17;

/**
 * A region's private key space, derived from the ids rather than random so the
 * supervisor's frame and its worker's contents agree without sharing state.
 *
 * The leading digit is held below the top of the alphabet: incrementing a key
 * must never carry out of its 18-character integer part, because that would
 * change the key's length and so its integer part.
 */
function indexBase(requestId: string, regionId: string): string {
  const seed = `${requestId}:${regionId}`;
  let digits = "";
  for (let position = 0; position < INDEX_DIGITS; position++) {
    const digit = hash(`${seed}:${position}`) % BASE_62.length;
    const capped =
      position === 0 ? Math.min(digit, BASE_62.length - 2) : digit;
    digits += BASE_62[capped];
  }
  return INDEX_HEAD + digits;
}

/**
 * The frame's index, and the anchor its contents are numbered after.
 *
 * Exported because the frame is drawn in an earlier batch than the worker that
 * fills it: two calls, one key, no shared mutable state.
 */
export function frameIndexFor(requestId: string, regionId: string): string {
  return generateNKeysBetween(indexBase(requestId, regionId), null, 1)[0]!;
}

/**
 * Numbers `elements` from `first` onwards, ascending, in the order they were
 * built. The bound-text invariant then holds for free: a shape is pushed
 * immediately before its label, so the label's key sorts after the shape's.
 */
function assignIndices(
  elements: SceneElement[],
  first: number,
  frameIndex: string,
): void {
  const keys = generateNKeysBetween(frameIndex, null, elements.length - first);
  for (let position = first; position < elements.length; position++) {
    elements[position]!.index = keys[position - first]!;
  }
}

export type ElementBase = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor: string;
  strokeStyle?: "solid" | "dashed";
  strokeWidth?: number;
  backgroundColor?: string;
  roundness?: null | { type: number; value?: number };
  frameId: string | null;
  customData: Record<string, unknown>;
  now: number;
};

export function element(base: ElementBase): SceneElement {
  return {
    id: base.id,
    type: base.type,
    x: base.x,
    y: base.y,
    width: base.width,
    height: base.height,
    angle: 0,
    strokeColor: base.strokeColor,
    backgroundColor: base.backgroundColor ?? TRANSPARENT,
    fillStyle: "solid",
    strokeWidth: base.strokeWidth ?? 2,
    strokeStyle: base.strokeStyle ?? "solid",
    // Clean lines rather than the default sketchiness: this is a document, not
    // a whiteboard doodle.
    roughness: 0,
    opacity: 100,
    roundness: base.roundness ?? null,
    seed: hash(base.id),
    version: 1,
    versionNonce: hash(`${base.id}:nonce`),
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: base.frameId,
    boundElements: null,
    updated: base.now,
    link: null,
    locked: false,
    customData: base.customData,
  };
}

export type ElementExtent = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * The rectangle an element actually paints.
 *
 * A linear element's extent is its points, not `x` to `x + width`: its origin is
 * the first point, so a stroke that runs up or left sits outside that rectangle.
 * Frames are sized from these extents and the canvas clips a frame's children,
 * so getting this wrong cuts a shape off rather than merely mis-sizing a box.
 */
export function elementExtent(item: SceneElement): ElementExtent | null {
  const x = Number(item.x);
  const y = Number(item.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;

  const points = isLinearElement(item)
    ? normaliseLinearPoints(item.points)
    : null;
  if (points !== null) {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const [px, py] of points) {
      minX = Math.min(minX, x + px);
      maxX = Math.max(maxX, x + px);
      minY = Math.min(minY, y + py);
      maxY = Math.max(maxY, y + py);
    }

    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  const width = Number(item.width);
  const height = Number(item.height);

  return {
    x,
    y,
    width: Number.isFinite(width) ? Math.abs(width) : 0,
    height: Number.isFinite(height) ? Math.abs(height) : 0,
  };
}

/** The union of what a set of elements paints, or `null` when none of them say. */
export function elementsExtent(
  elements: readonly SceneElement[],
): ElementExtent | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const item of elements) {
    const extent = elementExtent(item);
    if (extent === null) continue;

    minX = Math.min(minX, extent.x);
    minY = Math.min(minY, extent.y);
    maxX = Math.max(maxX, extent.x + extent.width);
    maxY = Math.max(maxY, extent.y + extent.height);
  }

  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function roundedOrNull(style: NodeStyle): { type: number } | null {
  // 3 is Excalidraw's adaptive radius, the one its own rounded rectangles use.
  return style.rounded ? { type: 3 } : null;
}

/**
 * Where an arrow's words sit: the middle of its longest segment.
 *
 * The middle of the whole path can land on a corner, where a label reads as if
 * it belongs to neither line. The longest segment is the one that carries the
 * edge, so its midpoint is where a reader looks.
 */
function labelAnchor(route: readonly RoutePoint[]): RoutePoint {
  let anchor: RoutePoint = route[0] ?? { x: 0, y: 0 };
  let longest = -1;

  for (let index = 0; index + 1 < route.length; index++) {
    const from = route[index]!;
    const to = route[index + 1]!;
    const length = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
    if (length > longest) {
      longest = length;
      anchor = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    }
  }

  return anchor;
}

function wrappedLines(label: string, width: number): number {
  const perLine = Math.max(1, Math.floor(width / (NODE_FONT_SIZE * 0.55)));
  // Hard breaks count as lines of their own, so an entity's attribute list is not
  // measured as one long line and centred in a box too short to hold it.
  return label
    .split("\n")
    .reduce(
      (total, line) => total + Math.max(1, Math.ceil(line.length / perLine)),
      0,
    );
}

export type TextInput = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  fontSize: number;
  align: "left" | "center";
  /** The shape the words sit in, or null for words that stand on their own. */
  containerId: string | null;
  strokeColor: string;
};

/**
 * A text element, bound or free.
 *
 * The two differ by one field: a container makes the words part of a shape and
 * the shape part of the words, while a free label is a caption. `autoResize`
 * follows from that — a bound label that is allowed to resize would drag its box
 * out of shape the moment someone edits the words.
 */
export function textElement(
  input: TextInput,
  frameId: string | null,
  customData: Record<string, unknown>,
  now: number,
): SceneElement {
  return {
    ...element({
      id: input.id,
      type: "text",
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      strokeColor: input.strokeColor,
      frameId,
      customData,
      now,
    }),
    fontSize: input.fontSize,
    fontFamily: FONT_FAMILY,
    text: input.text,
    originalText: input.text,
    textAlign: input.align,
    verticalAlign: input.containerId ? "middle" : "top",
    containerId: input.containerId,
    autoResize: input.containerId === null,
    lineHeight: LINE_HEIGHT,
  };
}

type Bound = { id: string; type: "arrow" | "text" };

/**
 * The frame a region owns, on its own.
 *
 * The supervisor draws every frame before any worker starts, so a person
 * watching knows where the agents are about to work instead of seeing a diagram
 * appear in a place they were using.
 */
export function buildFrame(
  layout: { title: string; width: number; height: number },
  options: BuildOptions,
): SceneElement {
  const now = options.now ?? Date.now();
  const { requestId, workerId, by, originX, originY } = options;

  return {
    ...element({
      id: frameIdFor(requestId, options.regionId ?? workerId),
      type: "frame",
      x: originX,
      y: originY,
      width: layout.width,
      height: layout.height,
      strokeColor: FRAME_STROKE,
      frameId: null,
      customData: { qqdraw: { agent: { requestId, workerId, by } } },
      now,
    }),
    // The same key the contents builder numbers after, whichever call made this
    // frame.
    index: frameIndexFor(requestId, options.regionId ?? workerId),
    name: layout.title,
  };
}

/**
 * The title band every artifact opens with: a short accent rule and the words.
 *
 * Shared by both builders because a turned corner of a diagram and a sequence
 * diagram should read as the same kind of card, down to the inset of the rule.
 */
function buildHeader(
  elements: SceneElement[],
  layout: { title: string; width: number },
  options: BuildOptions,
  frameId: string,
  customData: Record<string, unknown>,
  now: number,
): void {
  const { requestId, workerId, originX, originY } = options;
  const prefix = `${requestId}-${workerId}`;
  const accent = accentFor(options.regionId ?? workerId);

  elements.push(
    element({
      id: `${prefix}-h-rule`,
      type: "rectangle",
      x: originX + HEADER_INSET,
      y: originY + 16,
      width: HEADER_RULE_WIDTH,
      height: HEADER_RULE_HEIGHT,
      strokeColor: accent,
      strokeWidth: 1,
      backgroundColor: accent,
      roundness: { type: 3 },
      frameId,
      customData,
      now,
    }),
    {
      ...element({
        id: `${prefix}-h-title`,
        type: "text",
        x: originX + HEADER_INSET + HEADER_RULE_WIDTH + 12,
        y: originY + 16,
        width: Math.max(
          60,
          layout.width - HEADER_INSET * 2 - HEADER_RULE_WIDTH - 12,
        ),
        height: HEADER_FONT_SIZE * LINE_HEIGHT,
        strokeColor: HEADER_TEXT_COLOR,
        frameId,
        customData,
        now,
      }),
      fontSize: HEADER_FONT_SIZE,
      fontFamily: FONT_FAMILY,
      text: layout.title,
      originalText: layout.title,
      textAlign: "left",
      verticalAlign: "top",
      containerId: null,
      autoResize: true,
      lineHeight: LINE_HEIGHT,
    },
  );
}

export function buildDiagram(
  layout: LaidOutPlan,
  options: BuildOptions,
): SceneElement[] {
  const part = options.part ?? "all";
  if (part === "frame") return [buildFrame(layout, options)];

  const now = options.now ?? Date.now();
  const { requestId, workerId, by, originX, originY } = options;
  const frameId = frameIdFor(requestId, options.regionId ?? workerId);

  const prefix = `${requestId}-${workerId}`;
  // Under `qqdraw` so it shares a namespace with a person's `label` without
  // either key disturbing the other.
  const customData = { qqdraw: { agent: { requestId, workerId, by } } };

  const elements: SceneElement[] = part === "all" ? [buildFrame(layout, options)] : [];
  const shapes = new Map<string, SceneElement>();
  const bound = new Map<string, Bound[]>();
  const bind = (targetId: string, entry: Bound): void => {
    const list = bound.get(targetId) ?? [];
    list.push(entry);
    bound.set(targetId, list);
  };

  // The heading comes first, so a worker's reveal reads as a titled card being
  // filled rather than as boxes landing in an empty frame.
  buildHeader(elements, layout, options, frameId, customData, now);

  // Boundaries before their contents. A rectangle is opaque to the painter, so a
  // boundary drawn after its boxes would cover them; this is also the order a
  // person draws one in — the box round the network, then what goes in it. The
  // outermost comes first, so a nested boundary's wash sits over its parent's.
  for (const group of layout.groups) {
    const outer = group.depth === 0;
    const x = originX + group.x;
    const y = originY + group.y;

    elements.push(
      element({
        id: `${prefix}-g-${group.id}`,
        type: "rectangle",
        x,
        y,
        width: group.width,
        height: group.height,
        strokeColor: outer ? GROUP_STROKE : GROUP_INNER_STROKE,
        strokeWidth: outer ? 1.5 : 1,
        // A nested boundary inside a boundary reads as a lighter line: two solid
        // borders a few units apart look like a mistake.
        strokeStyle: outer ? "solid" : "dashed",
        backgroundColor: outer ? GROUP_FILL : TRANSPARENT,
        roundness: { type: 3 },
        frameId,
        customData,
        now,
      }),
    );

    elements.push(
      textElement(
        {
          id: `${prefix}-g-${group.id}-t`,
          x: x + GROUP_LABEL_INSET,
          y: y + GROUP_LABEL_INSET / 2,
          width: Math.max(1, group.width - GROUP_LABEL_INSET * 2),
          height: GROUP_FONT_SIZE * LINE_HEIGHT,
          text: group.label,
          fontSize: GROUP_FONT_SIZE,
          align: "left",
          // A caption, not a label inside a shape: the boundary is a place, and
          // the words name it rather than describe one of its contents.
          containerId: null,
          strokeColor: GROUP_LABEL_COLOR,
        },
        frameId,
        customData,
        now,
      ),
    );
  }

  for (const node of layout.nodes) {
    const shapeId = `${prefix}-n-${node.id}`;
    const textId = `${prefix}-t-${node.id}`;
    const style = NODE_STYLES[node.kind];

    const shape = element({
      id: shapeId,
      type: style.shape,
      x: originX + node.x,
      y: originY + node.y,
      width: node.width,
      height: node.height,
      strokeColor: NODE_STROKE,
      strokeWidth: style.strokeWidth,
      strokeStyle: style.dashed ? "dashed" : "solid",
      backgroundColor: style.fill,
      roundness: roundedOrNull(style),
      frameId,
      customData,
      now,
    });
    shapes.set(node.id, shape);
    elements.push(shape);

    // A marker is a dot: there is no label to bind, and an empty text element
    // would be a scene entry the editor cannot draw.
    if (isMarkerKind(node.kind)) continue;

    const innerWidth = Math.max(1, node.width - 32);
    const textHeight = wrappedLines(node.label, innerWidth) * NODE_FONT_SIZE * LINE_HEIGHT;

    elements.push({
      ...element({
        id: textId,
        type: "text",
        x: originX + node.x + 16,
        y: originY + node.y + (node.height - textHeight) / 2,
        width: innerWidth,
        height: textHeight,
        strokeColor: NODE_STROKE,
        frameId,
        customData,
        now,
      }),
      fontSize: NODE_FONT_SIZE,
      fontFamily: FONT_FAMILY,
      text: node.label,
      originalText: node.label,
      textAlign: style.align ?? "center",
      verticalAlign: "middle",
      containerId: shapeId,
      autoResize: false,
      lineHeight: LINE_HEIGHT,
    });

    bind(shapeId, { id: textId, type: "text" });
  }

  for (const edge of layout.edges) {
    const fromShape = shapes.get(edge.from);
    const toShape = shapes.get(edge.to);
    // The route is empty only when an end was not laid out, which the shape
    // lookup above already rules out.
    if (!fromShape || !toShape || edge.points.length < 2) continue;

    const route = edge.points;
    const start = route[0]!;
    const arrowId = `${prefix}-e-${edge.from}-${edge.to}`;

    const points: [number, number][] = route.map((point) => [
      point.x - start.x,
      point.y - start.y,
    ]);
    const xs = route.map((point) => point.x);
    const ys = route.map((point) => point.y);

    elements.push({
      ...element({
        id: arrowId,
        type: "arrow",
        x: originX + start.x,
        y: originY + start.y,
        width: Math.max(...xs) - Math.min(...xs),
        height: Math.max(...ys) - Math.min(...ys),
        strokeColor: EDGE_STROKE,
        strokeStyle: edge.dashed ? "dashed" : "solid",
        frameId,
        customData,
        now,
      }),
      points,
      lastCommittedPoint: null,
      startBinding: {
        elementId: fromShape.id,
        focus: 0,
        gap: BINDING_GAP,
      },
      endBinding: { elementId: toShape.id, focus: 0, gap: BINDING_GAP },
      startArrowhead: null,
      endArrowhead: "arrow",
      // The path is already an elbow: letting the editor re-elbow it would move
      // the corners the layout chose for it.
      elbowed: false,
    });

    bind(fromShape.id, { id: arrowId, type: "arrow" });
    bind(toShape.id, { id: arrowId, type: "arrow" });

    if (edge.label) {
      const labelId = `${arrowId}-label`;
      const anchor = labelAnchor(route);
      const width = Math.max(40, edge.label.length * EDGE_FONT_SIZE * 0.55);

      elements.push({
        ...element({
          id: labelId,
          type: "text",
          x: originX + anchor.x - width / 2,
          y: originY + anchor.y - EDGE_FONT_SIZE,
          width,
          height: EDGE_FONT_SIZE * LINE_HEIGHT,
          strokeColor: EDGE_STROKE,
          frameId,
          customData,
          now,
        }),
        fontSize: EDGE_FONT_SIZE,
        fontFamily: FONT_FAMILY,
        text: edge.label,
        originalText: edge.label,
        textAlign: "center",
        verticalAlign: "middle",
        // Bound to the arrow, so a label travels with the edge it describes.
        containerId: arrowId,
        autoResize: false,
        lineHeight: LINE_HEIGHT,
      });
      bind(arrowId, { id: labelId, type: "text" });
    }

    // Cardinality sits just outside the box it counts, on the side the line
    // leaves or arrives from, so it never covers the box's own words.
    const cardinality = (text: string | undefined, side: "from" | "to"): void => {
      if (!text) return;

      const point = side === "from" ? route[0]! : route[route.length - 1]!;
      const next = side === "from" ? route[1]! : route[route.length - 2]!;
      const vertical = Math.abs(next.x - point.x) <= 1;
      const width = Math.max(
        20,
        Math.round(text.length * EDGE_FONT_SIZE * 0.55),
      );

      // A vertical segment is placed beside the line; a horizontal one above it.
      // `down` is the direction the line runs at this end, which is also the way
      // out of the box at the start and back towards it at the end — so `down`
      // puts the words outside the border in both cases.
      const down = next.y >= point.y;
      const x = vertical
        ? originX + point.x + 8
        : originX + point.x - width / 2;
      const y = vertical
        ? originY + point.y + (down ? 6 : -EDGE_FONT_SIZE - 6)
        : originY + point.y - EDGE_FONT_SIZE - 6;

      elements.push(
        textElement(
          {
            id: `${arrowId}-${side}`,
            x,
            y,
            width,
            height: EDGE_FONT_SIZE * LINE_HEIGHT,
            text,
            fontSize: EDGE_FONT_SIZE,
            align: vertical ? "left" : "center",
            // Unbound: it counts an end of the arrow, and a bound label would be
            // moved to the arrow's midpoint by the editor.
            containerId: null,
            strokeColor: EDGE_STROKE,
          },
          frameId,
          customData,
          now,
        ),
      );
    };

    cardinality(edge.fromCardinality, "from");
    cardinality(edge.toCardinality, "to");
  }

  // Numbering comes last, in emission order, because it depends on how many
  // elements the layout produced. The frame keeps the key it was built with, so
  // `part: "frame"` and `part: "all"` agree.
  assignIndices(
    elements,
    part === "all" ? 1 : 0,
    frameIndexFor(requestId, options.regionId ?? workerId),
  );

  // Bindings are known only once every element exists, so apply them last.
  // Order is unchanged: this only fills a field.
  for (const drawn of elements) {
    const list = bound.get(drawn.id);
    if (list) drawn.boundElements = list;
  }

  return elements;
}

/**
 * A diagram whose vertical axis is time.
 *
 * Emission order is paint order, and it is also the reveal order: the heading and
 * the participants first, so a reader knows who is talking; then the frames the
 * conversation happens inside, the lifelines it runs along, and only then the
 * messages themselves. Arrows revealed first would read as answers arriving
 * before their questions.
 */
export function buildSequence(
  layout: LaidOutSequence,
  options: BuildOptions,
): SceneElement[] {
  const part = options.part ?? "all";
  if (part === "frame") return [buildFrame(layout, options)];

  const now = options.now ?? Date.now();
  const { requestId, workerId, by, originX, originY } = options;
  const frameId = frameIdFor(requestId, options.regionId ?? workerId);
  const prefix = `${requestId}-${workerId}`;
  const customData = { qqdraw: { agent: { requestId, workerId, by } } };

  const elements: SceneElement[] = part === "all" ? [buildFrame(layout, options)] : [];
  const bound = new Map<string, Bound[]>();
  const bind = (targetId: string, entry: Bound): void => {
    const list = bound.get(targetId) ?? [];
    list.push(entry);
    bound.set(targetId, list);
  };

  buildHeader(elements, layout, options, frameId, customData, now);

  // Participants. An actor is a person; everyone else is a box.
  for (const participant of layout.participants) {
    const style = NODE_STYLES[participant.kind === "actor" ? "actor" : "service"];
    const shapeId = `${prefix}-p-${participant.id}`;
    const textId = `${prefix}-pt-${participant.id}`;

    elements.push(
      element({
        id: shapeId,
        type: style.shape,
        x: originX + participant.x,
        y: originY + participant.y,
        width: participant.width,
        height: participant.height,
        strokeColor: NODE_STROKE,
        strokeWidth: style.strokeWidth,
        strokeStyle: style.dashed ? "dashed" : "solid",
        backgroundColor: style.fill,
        roundness: roundedOrNull(style),
        frameId,
        customData,
        now,
      }),
    );

    const innerWidth = Math.max(1, participant.width - 20);
    const textHeight =
      wrappedLines(participant.label, innerWidth) * NODE_FONT_SIZE * LINE_HEIGHT;

    elements.push(
      textElement(
        {
          id: textId,
          x: originX + participant.x + 10,
          y: originY + participant.y + (participant.height - textHeight) / 2,
          width: innerWidth,
          height: textHeight,
          text: participant.label,
          fontSize: NODE_FONT_SIZE,
          align: "center",
          containerId: shapeId,
          strokeColor: NODE_STROKE,
        },
        frameId,
        customData,
        now,
      ),
    );
    bind(shapeId, { id: textId, type: "text" });
  }

  // Fragments sit behind everything drawn inside them, so a border never crosses
  // an arrow. The tab marks the operator and its first guard.
  for (const [index, fragment] of layout.fragments.entries()) {
    const base = `${prefix}-f-${index}`;
    const tabWidth = Math.min(
      fragment.width,
      Math.max(
        48,
        Math.round(fragment.label.length * FRAGMENT_FONT_SIZE * 0.55) + 16,
      ),
    );
    const tabHeight = 20;

    elements.push(
      element({
        id: `${base}-box`,
        type: "rectangle",
        x: originX + fragment.x,
        y: originY + fragment.y,
        width: fragment.width,
        height: fragment.height,
        strokeColor: FRAGMENT_STROKE,
        strokeWidth: 1,
        frameId,
        customData,
        now,
      }),
      element({
        id: `${base}-tab`,
        type: "rectangle",
        x: originX + fragment.x,
        y: originY + fragment.y,
        width: tabWidth,
        height: tabHeight,
        strokeColor: FRAGMENT_STROKE,
        strokeWidth: 1,
        frameId,
        customData,
        now,
      }),
    );

    elements.push(
      textElement(
        {
          id: `${base}-tab-label`,
          x: originX + fragment.x + 7,
          y:
            originY +
            fragment.y +
            (tabHeight - FRAGMENT_FONT_SIZE * LINE_HEIGHT) / 2,
          width: Math.max(1, tabWidth - 14),
          height: FRAGMENT_FONT_SIZE * LINE_HEIGHT,
          text: fragment.label,
          fontSize: FRAGMENT_FONT_SIZE,
          align: "left",
          containerId: `${base}-tab`,
          strokeColor: FRAGMENT_STROKE,
        },
        frameId,
        customData,
        now,
      ),
    );
    bind(`${base}-tab`, { id: `${base}-tab-label`, type: "text" });

    for (const [at, divider] of fragment.dividers.entries()) {
      const lineId = `${base}-d-${at}`;
      elements.push({
        ...element({
          id: lineId,
          type: "line",
          x: originX + fragment.x,
          y: originY + divider.y,
          width: fragment.width,
          height: 0,
          strokeColor: FRAGMENT_STROKE,
          strokeWidth: 1,
          strokeStyle: "dashed",
          frameId,
          customData,
          now,
        }),
        points: [
          [0, 0],
          [fragment.width, 0],
        ],
        lastCommittedPoint: null,
        startBinding: null,
        endBinding: null,
      });

      if (divider.label) {
        elements.push(
          textElement(
            {
              id: `${lineId}-label`,
              x: originX + fragment.x + 8,
              y: originY + divider.y + 4,
              width: Math.max(40, fragment.width - 16),
              height: EDGE_FONT_SIZE * LINE_HEIGHT,
              text: divider.label,
              fontSize: EDGE_FONT_SIZE,
              align: "left",
              containerId: null,
              strokeColor: FRAGMENT_STROKE,
            },
            frameId,
            customData,
            now,
          ),
        );
      }
    }
  }

  // Lifelines after the fragments, so a border cannot cut through a guide.
  for (const [index, lifeline] of layout.lifelines.entries()) {
    elements.push({
      ...element({
        id: `${prefix}-l-${index}`,
        type: "line",
        x: originX + lifeline.x,
        y: originY + lifeline.y,
        width: 0,
        height: lifeline.height,
        strokeColor: LIFELINE_STROKE,
        strokeWidth: 1,
        strokeStyle: "dashed",
        frameId,
        customData,
        now,
      }),
      points: [
        [0, 0],
        [0, lifeline.height],
      ],
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
    });
  }

  // Notes keep their own row, so they never sit on a message.
  for (const [index, note] of layout.notes.entries()) {
    const noteId = `${prefix}-note-${index}`;
    elements.push(
      element({
        id: noteId,
        type: "rectangle",
        x: originX + note.x,
        y: originY + note.y,
        width: note.width,
        height: note.height,
        strokeColor: NODE_STROKE,
        strokeWidth: NODE_STYLES.note.strokeWidth,
        strokeStyle: "dashed",
        backgroundColor: NODE_STYLES.note.fill,
        frameId,
        customData,
        now,
      }),
    );
    elements.push(
      textElement(
        {
          id: `${noteId}-label`,
          x: originX + note.x + 12,
          y: originY + note.y + 12,
          width: Math.max(1, note.width - 24),
          height: note.lines * EDGE_FONT_SIZE * LINE_HEIGHT,
          text: note.label,
          fontSize: EDGE_FONT_SIZE,
          align: "center",
          containerId: noteId,
          strokeColor: NODE_STROKE,
        },
        frameId,
        customData,
        now,
      ),
    );
    bind(noteId, { id: `${noteId}-label`, type: "text" });
  }

  // Activation bars: a period of work, filled so an arrow crossing one reads.
  for (const [index, bar] of layout.bars.entries()) {
    elements.push(
      element({
        id: `${prefix}-bar-${index}`,
        type: "rectangle",
        x: originX + bar.x,
        y: originY + bar.y,
        width: bar.width,
        height: bar.height,
        strokeColor: NODE_STROKE,
        strokeWidth: 1,
        backgroundColor: BAR_FILL,
        frameId,
        customData,
        now,
      }),
    );
  }

  // Messages last, on top of the lifelines and bars they run between. A message
  // to itself loops out and back rather than becoming a zero-length arrow.
  for (const [index, message] of layout.messages.entries()) {
    const arrowId = `${prefix}-m-${index}`;
    const self = message.x1 === message.x2;
    const dx = message.x2 - message.x1;
    const points: [number, number][] = self
      ? [
          [0, 0],
          [46, 0],
          [46, 22],
          [0, 22],
        ]
      : [
          [0, 0],
          [dx, 0],
        ];

    elements.push({
      ...element({
        id: arrowId,
        type: "arrow",
        x: originX + (self ? message.x1 : Math.min(message.x1, message.x2)),
        y: originY + message.y,
        width: self ? 46 : Math.abs(dx),
        height: self ? 22 : 0,
        strokeColor: EDGE_STROKE,
        strokeStyle: message.dashed ? "dashed" : "solid",
        frameId,
        customData,
        now,
      }),
      points,
      lastCommittedPoint: null,
      // No bindings: a message belongs to a row of time, not to the boxes at
      // either end, and binding it would let a drag bend the sequence.
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: "arrow",
      elbowed: false,
    });

    const label =
      message.number !== undefined
        ? `${message.number}.${message.label ? ` ${message.label}` : ""}`
        : message.label;
    if (!label) continue;

    const width = Math.max(40, Math.round(label.length * EDGE_FONT_SIZE * 0.55));
    elements.push(
      textElement(
        {
          id: `${arrowId}-label`,
          x:
            originX +
            (self
              ? message.x1 + 54
              : (message.x1 + message.x2) / 2 - width / 2),
          y: originY + message.y - EDGE_FONT_SIZE - 8,
          width,
          height: EDGE_FONT_SIZE * LINE_HEIGHT,
          text: label,
          fontSize: EDGE_FONT_SIZE,
          align: self ? "left" : "center",
          containerId: null,
          strokeColor: EDGE_STROKE,
        },
        frameId,
        customData,
        now,
      ),
    );
  }

  assignIndices(
    elements,
    part === "all" ? 1 : 0,
    frameIndexFor(requestId, options.regionId ?? workerId),
  );

  for (const drawn of elements) {
    const list = bound.get(drawn.id);
    if (list) drawn.boundElements = list;
  }

  return elements;
}

/**
 * Fills a region with a worked calculation: a caption, then the maths it shows.
 *
 * Every line was set as an SVG before this ran, so each one is an image whose
 * size is already known — the same contract a diagram's boxes keep. The only
 * unusual part is that the pixels are not ours: an image element points at a
 * file, and `mathFiles` is what puts that file in the room.
 */
export function buildMath(
  layout: LaidOutMath,
  options: BuildOptions,
): SceneElement[] {
  const part = options.part ?? "all";
  if (part === "frame") return [buildFrame(layout, options)];

  const now = options.now ?? Date.now();
  const { requestId, workerId, by, originX, originY } = options;
  const frameId = frameIdFor(requestId, options.regionId ?? workerId);
  const prefix = `${requestId}-${workerId}`;
  const customData = { qqdraw: { agent: { requestId, workerId, by } } };

  const elements: SceneElement[] = part === "all" ? [buildFrame(layout, options)] : [];

  buildHeader(elements, layout, options, frameId, customData, now);

  for (const [index, step] of layout.steps.entries()) {
    // The reasoning first, then what it produces: a worked example is read top
    // down, and the caption is what makes the line after it make sense.
    if (step.note && step.noteY !== undefined) {
      elements.push(
        textElement(
          {
            id: `${prefix}-eq-note-${index}`,
            x: originX + ARTIFACT_PADDING,
            y: originY + step.noteY,
            width: Math.max(1, layout.width - ARTIFACT_PADDING * 2),
            height: NOTE_LINE_HEIGHT,
            text: step.note,
            fontSize: NOTE_FONT_SIZE,
            align: "left",
            containerId: null,
            // Muted: a caption explains the maths, it is not part of it.
            strokeColor: FRAGMENT_STROKE,
          },
          frameId,
          customData,
          now,
        ),
      );
    }

    elements.push(
      imageElement({
        id: `${prefix}-eq-${index}`,
        x: originX + step.x,
        y: originY + step.y,
        width: step.width,
        height: step.height,
        fileName: mathFileName(requestId, workerId, index),
        frameId,
        customData,
        now,
      }),
    );
  }

  assignIndices(
    elements,
    part === "all" ? 1 : 0,
    frameIndexFor(requestId, options.regionId ?? workerId),
  );

  return elements;
}

/**
 * One SVG on the board, in the one encoding a scene file carries.
 *
 * Every picture the agent draws is an SVG: a calculated line, a set equation, a
 * plot. They all travel as this, so the encoding lives in one place rather than
 * being rewritten beside each builder.
 */
export function svgFile(id: string, svg: string, now: number): SceneFile {
  return {
    id,
    mimeType: "image/svg+xml",
    dataURL: `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`,
    created: now,
    version: 1,
  };
}

/**
 * The files behind a calculation's images.
 *
 * Registered with the room before the elements that point at them, because an
 * image element is useless until its bytes are there: a client that receives
 * the element first draws an empty box and only fills it in on the next frame
 * that happens to re-read its files.
 */
export function mathFiles(
  layout: LaidOutMath,
  options: BuildOptions,
): SceneFile[] {
  const now = options.now ?? Date.now();
  const { requestId, workerId } = options;

  return layout.steps.map((step, index) =>
    svgFile(mathFileName(requestId, workerId, index), step.svg, now),
  );
}

/**
 * A file id a rebuild can predict, like every other id the agent writes.
 *
 * Derived from the request, the worker and the line's position rather than from
 * its content: a repair that changes one line then leaves the room with the same
 * number of files, each at a name the next build already knows.
 */
function mathFileName(
  requestId: string,
  workerId: string,
  index: number,
): string {
  return `${requestId}-${workerId}-eq-${index}`;
}

/**
 * An image: a box, plus the id of the file whose pixels go in it.
 *
 * `status: "saved"` is what tells the canvas the bytes are already here, so it
 * paints rather than showing the placeholder it uses while an upload is in
 * flight.
 */
export function imageElement(base: {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fileName: string;
  frameId: string | null;
  customData: Record<string, unknown>;
  now: number;
}): SceneElement {
  return {
    ...element({
      id: base.id,
      type: "image",
      x: base.x,
      y: base.y,
      width: base.width,
      height: base.height,
      strokeColor: TRANSPARENT,
      strokeWidth: 1,
      frameId: base.frameId,
      customData: base.customData,
      now: base.now,
    }),
    fileId: base.fileName,
    status: "saved",
    scale: [1, 1],
    crop: null,
  };
}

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
