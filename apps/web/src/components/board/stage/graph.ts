"use client";

import { CaptureUpdateAction, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  graphCustomData,
  graphSpecFromCustomData,
  renderGraph,
  type GraphSpec,
  type SceneFile,
} from "@qqdraw/shared";
import { svgDataUrl } from "@/lib/artifact/graph";
import { latexOf, toBinaryFile } from "./media";
import { bump } from "./scene";
import type { StageGraph } from "./types";

/**
 * Opens the editor for a plot the person double-clicked.
 *
 * Hit-testing is done here rather than through an Excalidraw hook because the
 * canvas has no "element activated" event; the scene point and the image's
 * own bounds are enough, and topmost wins.
 */
export function findGraphAt(
  api: ExcalidrawImperativeAPI,
  clientX: number,
  clientY: number,
): StageGraph | null {
  const point = viewportCoordsToSceneCoords(
    { clientX, clientY },
    api.getAppState(),
  );
  const elements = api.getSceneElements();

  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const element = elements[index]!;
    if (element.type !== "image") continue;

    const spec = graphSpecFromCustomData(element.customData);
    if (spec === null) continue;

    const inside =
      point.x >= element.x &&
      point.x <= element.x + element.width &&
      point.y >= element.y &&
      point.y <= element.y + element.height;
    if (!inside) continue;

    return {
      elementId: element.id,
      spec,
      latex: latexOf(element.customData),
    };
  }

  return null;
}

/**
 * Writes the edited curve back as one ordinary element update.
 *
 * The file is installed before the element that points at it, and only the
 * element's own version and nonce move — so collaborators see the same graph
 * change rather than a second one appear, and undo steps back one value.
 *
 * Returns whether anything was written; the caller is responsible for the
 * sync scan and the minimap refresh that follow.
 */
export function writeGraph(
  api: ExcalidrawImperativeAPI,
  elementId: string,
  spec: GraphSpec,
): boolean {
  const current = api
    .getSceneElementsIncludingDeleted()
    .find((element) => element.id === elementId);
  if (!current) return false;

  const drawn = renderGraph(spec, { title: latexOf(current.customData) });
  if (drawn === null) return false;

  const now = Date.now();
  const fileId = `${elementId}-graph-${now}`;
  const file: SceneFile = {
    id: fileId,
    mimeType: "image/svg+xml",
    dataURL: svgDataUrl(drawn.svg),
    created: now,
    version: 1,
  };
  api.addFiles([toBinaryFile(file)]);

  const elements = api.getSceneElementsIncludingDeleted().map((element) => {
    if (element.id !== elementId) return element;

    return {
      ...bump(element, now),
      fileId,
      width: drawn.width,
      height: drawn.height,
      customData: graphCustomData(element.customData, spec),
    } as unknown as OrderedExcalidrawElement;
  });

  api.updateScene({
    elements,
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });

  return true;
}
