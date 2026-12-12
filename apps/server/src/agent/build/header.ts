import type { SceneElement } from "@qqdraw/shared";
import { element } from "./elements.ts";
import {
  accentFor,
  FONT_FAMILY,
  HEADER_FONT_SIZE,
  HEADER_INSET,
  HEADER_RULE_HEIGHT,
  HEADER_RULE_WIDTH,
  HEADER_TEXT_COLOR,
  LINE_HEIGHT,
} from "./style.ts";
import type { BuildOptions } from "./types.ts";

/**
 * The title band every artifact opens with: a short accent rule and the words.
 *
 * Shared by both builders because a turned corner of a diagram and a sequence
 * diagram should read as the same kind of card, down to the inset of the rule.
 */
export function buildHeader(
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
