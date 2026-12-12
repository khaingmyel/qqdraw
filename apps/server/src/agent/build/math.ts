import type { SceneElement, SceneFile } from "@qqdraw/shared";
import { ARTIFACT_PADDING } from "../layout.ts";
import {
  NOTE_FONT_SIZE,
  NOTE_LINE_HEIGHT,
  type LaidOutMath,
} from "../math.ts";
import { element, textElement } from "./elements.ts";
import { buildFrame } from "./frames.ts";
import { buildHeader } from "./header.ts";
import { assignIndices, frameIdFor, frameIndexFor } from "./indices.ts";
import { FRAGMENT_STROKE, TRANSPARENT } from "./style.ts";
import type { BuildOptions } from "./types.ts";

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
