"use client";

import {
  exportToBlob,
  exportToSvg,
  serializeAsJSON,
} from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { SCENE_BACKGROUND } from "./scene";
import type { ExportFormat } from "./types";

/**
 * Renders the board for download.
 *
 * Authored light in both themes — Carbon Dark inverts the canvas with a CSS
 * filter rather than changing scene colours — so an export always renders the
 * light board. A downloaded picture should be the drawing, not this tab's
 * colour scheme, and a dark PNG would come out inverted twice.
 */
export async function exportBoard(
  api: ExcalidrawImperativeAPI,
  format: ExportFormat,
): Promise<Blob | null> {
  const elements = api.getSceneElements();
  const appState = api.getAppState();
  const files = api.getFiles();
  const style = {
    ...appState,
    exportBackground: true,
    viewBackgroundColor: SCENE_BACKGROUND.light,
    exportWithDarkMode: false,
    // An SVG with the scene embedded can be opened here again, which is what
    // makes an exported picture editable rather than a dead image.
    exportEmbedScene: format === "svg",
  };

  try {
    if (format === "json") {
      const json = serializeAsJSON(elements, appState, files, "local");
      return new Blob([json], { type: "application/json" });
    }
    if (format === "svg") {
      const svg = await exportToSvg({ elements, appState: style, files });
      return new Blob([svg.outerHTML], { type: "image/svg+xml" });
    }
    return await exportToBlob({
      elements,
      appState: style,
      files,
      mimeType: "image/png",
    });
  } catch (error) {
    // A board that cannot be drawn out of the tab should say so where a
    // developer can find it, rather than throwing into a button's onClick.
    console.error("board export failed", error);
    return null;
  }
}
