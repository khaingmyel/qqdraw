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
  /** Top-left of the artifact in scene coordinates. */
  originX: number;
  originY: number;
  /** Injected so a test can pin `updated`; defaults to now. */
  now?: number;
};

/** FNV-1a: a stable seed and nonce from an id, so nothing is random. */
function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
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

export function buildDiagram(
  layout: LaidOutPlan,
  options: BuildOptions,
): SceneElement[] {
  const now = options.now ?? Date.now();
  const { requestId, workerId, by, originX, originY } = options;

  const prefix = `${requestId}-${workerId}`;
  const frameId = `${prefix}-frame`;
  // Under `qqdraw` so it shares a namespace with a person's `label` without
  // either key disturbing the other.
  const customData = { qqdraw: { agent: { requestId, workerId, by } } };

  const elements: SceneElement[] = [];
  const shapes = new Map<string, SceneElement>();
  const bound = new Map<string, Bound[]>();
  const bind = (targetId: string, entry: Bound): void => {
    const list = bound.get(targetId) ?? [];
    list.push(entry);
    bound.set(targetId, list);
  };

  elements.push({
    ...element({
      id: frameId,
      type: "frame",
      x: originX,
      y: originY,
      width: layout.width,
      height: layout.height,
      strokeColor: FRAME_STROKE,
      frameId: null,
      customData,
      now,
    }),
    name: layout.title,
  });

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

  // Bindings are known only once every element exists, so apply them last.
  // Order is unchanged: this only fills a field.
  for (const drawn of elements) {
    const list = bound.get(drawn.id);
    if (list) drawn.boundElements = list;
  }

  return elements;
}
