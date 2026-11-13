import { generateNKeysBetween } from "fractional-indexing";
import type { SceneElement } from "@qqdraw/shared";
import type { LaidOutNode, LaidOutPlan } from "./layout.ts";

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

const TRANSPARENT = "transparent";
/** Helvetica: present in every Excalidraw build, unlike the novelty faces. */
const FONT_FAMILY = 2;
const NODE_FONT_SIZE = 16;
const EDGE_FONT_SIZE = 12;
const LINE_HEIGHT = 1.25;
const BINDING_GAP = 4;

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

type ElementBase = {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor: string;
  strokeStyle?: "solid" | "dashed";
  frameId: string | null;
  customData: Record<string, unknown>;
  now: number;
};

function element(base: ElementBase): SceneElement {
  return {
    id: base.id,
    type: base.type,
    x: base.x,
    y: base.y,
    width: base.width,
    height: base.height,
    angle: 0,
    strokeColor: base.strokeColor,
    backgroundColor: TRANSPARENT,
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: base.strokeStyle ?? "solid",
    // Clean lines rather than the default sketchiness: this is a document, not
    // a whiteboard doodle.
    roughness: 0,
    opacity: 100,
    roundness: null,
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

function shapeFor(kind: LaidOutNode["kind"]): string {
  switch (kind) {
    case "queue":
    case "decision":
      // Both are a place where one thing becomes another; a diamond reads that
      // way whether the request was about a queue or about a choice.
      return "diamond";
    case "actor":
      return "ellipse";
    default:
      return "rectangle";
  }
}

function centreOf(node: LaidOutNode): { x: number; y: number } {
  return { x: node.x + node.width / 2, y: node.y + node.height / 2 };
}

/**
 * Where a line between two boxes leaves one of them.
 *
 * Clipped to the box rather than drawn centre to centre, so an arrow touches a
 * border instead of disappearing under the shape.
 */
function edgePoint(from: LaidOutNode, toward: LaidOutNode): { x: number; y: number } {
  const start = centreOf(from);
  const end = centreOf(toward);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return start;

  const scale =
    1 /
    Math.max(
      Math.abs(dx) / (from.width / 2),
      Math.abs(dy) / (from.height / 2),
    );

  return { x: start.x + dx * scale, y: start.y + dy * scale };
}

function wrappedLines(label: string, width: number): number {
  const perLine = Math.max(1, Math.floor(width / (NODE_FONT_SIZE * 0.55)));
  return Math.max(1, Math.ceil(label.length / perLine));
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
  layout: LaidOutPlan,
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
    // The same key `buildDiagram` numbers the contents after, whichever call
    // made this frame.
    index: frameIndexFor(requestId, options.regionId ?? workerId),
    name: layout.title,
  };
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

  for (const node of layout.nodes) {
    const shapeId = `${prefix}-n-${node.id}`;
    const textId = `${prefix}-t-${node.id}`;

    const shape = element({
      id: shapeId,
      type: shapeFor(node.kind),
      x: originX + node.x,
      y: originY + node.y,
      width: node.width,
      height: node.height,
      strokeColor: NODE_STROKE,
      strokeStyle: node.kind === "note" ? "dashed" : "solid",
      frameId,
      customData,
      now,
    });
    shapes.set(node.id, shape);
    elements.push(shape);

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
      textAlign: "center",
      verticalAlign: "middle",
      containerId: shapeId,
      autoResize: false,
      lineHeight: LINE_HEIGHT,
    });

    bind(shapeId, { id: textId, type: "text" });
  }

  const byNodeId = new Map(layout.nodes.map((node) => [node.id, node]));

  for (const edge of layout.edges) {
    const from = byNodeId.get(edge.from);
    const to = byNodeId.get(edge.to);
    const fromShape = shapes.get(edge.from);
    const toShape = shapes.get(edge.to);
    if (!from || !to || !fromShape || !toShape) continue;

    const start = edgePoint(from, to);
    const end = edgePoint(to, from);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const arrowId = `${prefix}-e-${edge.from}-${edge.to}`;

    elements.push({
      ...element({
        id: arrowId,
        type: "arrow",
        x: originX + start.x,
        y: originY + start.y,
        width: Math.abs(dx),
        height: Math.abs(dy),
        strokeColor: NODE_STROKE,
        frameId,
        customData,
        now,
      }),
      points: [
        [0, 0],
        [dx, dy],
      ],
      lastCommittedPoint: null,
      startBinding: {
        elementId: fromShape.id,
        focus: 0,
        gap: BINDING_GAP,
      },
      endBinding: { elementId: toShape.id, focus: 0, gap: BINDING_GAP },
      startArrowhead: null,
      endArrowhead: "arrow",
      elbowed: false,
    });

    bind(fromShape.id, { id: arrowId, type: "arrow" });
    bind(toShape.id, { id: arrowId, type: "arrow" });

    if (edge.label) {
      const labelId = `${arrowId}-label`;
      elements.push({
        ...element({
          id: labelId,
          type: "text",
          x: originX + start.x + dx / 2,
          y: originY + start.y + dy / 2 - EDGE_FONT_SIZE,
          width: Math.max(40, edge.label.length * EDGE_FONT_SIZE * 0.55),
          height: EDGE_FONT_SIZE * LINE_HEIGHT,
          strokeColor: NODE_STROKE,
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
