"use client";

import { exportToBlob } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { SCENE_BACKGROUND } from "./scene";
import { encodeCrop } from "./media";
import type { StageCrop, StageSelection } from "./types";

/**
 * Renders the selected strokes as a crop the server can read.
 *
 * Authored light for the same reason an export is: recognition should see the
 * drawing, not this tab's theme. `null` covers every "nothing to send" case —
 * no selection, a selection the blackboard must not touch, a selection too
 * small to be a sketch, or a renderer that failed.
 */
export async function cropSelection(
  api: ExcalidrawImperativeAPI,
  selection: StageSelection,
): Promise<StageCrop | null> {
  const wanted = new Set(selection.elementIds);
  const elements = api
    .getSceneElements()
    .filter((element) => wanted.has(element.id));
  if (elements.length === 0) return null;

  const files = api.getFiles();
  const style = {
    ...api.getAppState(),
    exportBackground: true,
    viewBackgroundColor: SCENE_BACKGROUND.light,
    exportWithDarkMode: false,
  };

  try {
    const blob = await exportToBlob({
      elements,
      appState: style,
      files,
      mimeType: "image/png",
      // Zero, because the server maps normalised vertices into `bounds`: a
      // default export margin would put the pixels outside the box they are
      // measured against, and every recognised corner would sit a few units
      // off its ink.
      exportPadding: 0,
    });

    const image = await encodeCrop(blob);
    if (!image) return null;

    return { image, selection };
  } catch (error) {
    console.error("board recognition crop failed", error);
    return null;
  }
}
