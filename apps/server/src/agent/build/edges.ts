import type { SceneElement } from "@qqdraw/shared";
import type { LaidOutPlan } from "../layout.ts";
import {
  element,
  labelAnchor,
  textElement,
  type Bound,
} from "./elements.ts";
import {
  BINDING_GAP,
  EDGE_FONT_SIZE,
  EDGE_STROKE,
  FONT_FAMILY,
  LINE_HEIGHT,
} from "./style.ts";
import type { BuildOptions } from "./types.ts";

/** Draws every edge as a bound arrow and, when it has one, its label. */
export function buildEdges(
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
}
