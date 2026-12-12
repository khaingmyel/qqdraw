import type { SceneElement } from "@qqdraw/shared";
import type { LaidOutPlan } from "../layout.ts";
import { isMarkerKind } from "../plan.ts";
import {
  element,
  roundedOrNull,
  wrappedLines,
  type Bound,
} from "./elements.ts";
import {
  FONT_FAMILY,
  LINE_HEIGHT,
  NODE_FONT_SIZE,
  NODE_STROKE,
  NODE_STYLES,
} from "./style.ts";
import type { BuildOptions } from "./types.ts";

/** Draws every node as a shape plus the label bound inside it. */
export function buildNodes(
  elements: SceneElement[],
  layout: LaidOutPlan,
  options: BuildOptions,
  frameId: string,
  customData: Record<string, unknown>,
  now: number,
  shapes: Map<string, SceneElement>,
  bind: (targetId: string, entry: Bound) => void,
): void {
  const { originX, originY } = options;
  const prefix = `${options.requestId}-${options.workerId}`;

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
}
