import type { SceneElement } from "@qqdraw/shared";
import type { LaidOutPlan } from "../layout.ts";
import { element, textElement } from "./elements.ts";
import {
  GROUP_FILL,
  GROUP_FONT_SIZE,
  GROUP_INNER_STROKE,
  GROUP_LABEL_COLOR,
  GROUP_LABEL_INSET,
  GROUP_STROKE,
  LINE_HEIGHT,
  TRANSPARENT,
} from "./style.ts";
import type { BuildOptions } from "./types.ts";

/** Draws a plan's boundaries, outermost first, under everything they hold. */
export function buildGroups(
  elements: SceneElement[],
  layout: LaidOutPlan,
  options: BuildOptions,
  frameId: string,
  customData: Record<string, unknown>,
  now: number,
): void {
  const { originX, originY } = options;
  const prefix = `${options.requestId}-${options.workerId}`;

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
}
