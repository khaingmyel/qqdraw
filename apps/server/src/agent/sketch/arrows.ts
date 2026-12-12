/**
 * Builds an arrow between two shapes, plus its label.
 *
 * A connection only has geometry once both shapes exist, which is why this is
 * the one action that reads the shape and rect maps.
 */
import type { SceneElement } from "@qqdraw/shared";
import type { SketchAction } from "../sketch-parse.ts";
import { element } from "./element.ts";
import { edgePoint } from "./geometry.ts";
import { FONT_FAMILY, LINE_HEIGHT } from "./style.ts";
import type { SketchBuild } from "./types.ts";

export function addArrow(
  build: SketchBuild,
  action: Extract<SketchAction, { op: "connect" }>,
  prefix: string,
): void {
  const { built, shapes, rects, bind, frameId, customData, now } = build;

  const from = shapes.get(action.from);
  const to = shapes.get(action.to);
  const fromRect = rects.get(action.from);
  const toRect = rects.get(action.to);
  if (!from || !to || !fromRect || !toRect) return;

  const start = edgePoint(fromRect, toRect);
  const end = edgePoint(toRect, fromRect);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const arrowId = `${prefix}-e`;

  const arrow: SceneElement = {
    ...element({
      id: arrowId,
      type: "arrow",
      x: start.x,
      y: start.y,
      width: Math.abs(dx),
      height: Math.abs(dy),
      strokeColor: "#495057",
      strokeStyle: action.dashed ? "dashed" : "solid",
      frameId,
      customData,
      now,
    }),
    points: [
      [0, 0],
      [dx, dy],
    ],
    lastCommittedPoint: null,
    startBinding: { elementId: from.id, focus: 0, gap: 4 },
    endBinding: { elementId: to.id, focus: 0, gap: 4 },
    startArrowhead: null,
    endArrowhead: action.arrowhead === false ? null : "arrow",
    elbowed: false,
  };

  bind(from.id, { id: arrowId, type: "arrow" });
  bind(to.id, { id: arrowId, type: "arrow" });

  const elements: SceneElement[] = [arrow];

  if (action.label) {
    const labelId = `${arrowId}-label`;
    elements.push({
      ...element({
        id: labelId,
        type: "text",
        x: start.x + dx / 2,
        y: start.y + dy / 2 - 12,
        width: Math.max(40, action.label.length * 12 * 0.55),
        height: 12 * LINE_HEIGHT,
        strokeColor: "#495057",
        frameId,
        customData,
        now,
      }),
      fontSize: 12,
      fontFamily: FONT_FAMILY,
      text: action.label,
      originalText: action.label,
      textAlign: "center",
      verticalAlign: "middle",
      containerId: arrowId,
      autoResize: false,
      lineHeight: LINE_HEIGHT,
    });
    bind(arrowId, { id: labelId, type: "text" });
  }

  built.push({
    at: { x: start.x + dx / 2, y: start.y + dy / 2 },
    elements,
  });
}
