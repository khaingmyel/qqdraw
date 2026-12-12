"use client";

import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { frameOutline } from "@qqdraw/shared";
import {
  unionBox,
  type BoardBox,
  type BoardOverview,
  type OverviewElement,
} from "@/lib/board-overview";
import type { StageViewport } from "./types";

/**
 * Reads the geometry the minimap draws: element boxes plus where the viewport
 * is, both in scene coordinates. Rebuilt per flush rather than cached, because
 * a board can be thousands of elements and most of the time nobody is looking.
 */
export function readOverview(
  api: ExcalidrawImperativeAPI | null,
): BoardOverview | null {
  if (!api) return null;
  const appState = api.getAppState();
  const zoom = appState.zoom.value;
  if (zoom <= 0 || appState.width <= 0 || appState.height <= 0) return null;

  const elements: OverviewElement[] = [];
  let content: BoardBox | null = null;
  const scene = api.getSceneElements();
  for (const element of scene) {
    if (element.width <= 0 || element.height <= 0) continue;
    const box: OverviewElement = {
      id: element.id,
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
    };
    elements.push(box);
    content = content ? unionBox(content, box) : box;
  }

  // Inverse of `sceneCoordsToViewportCoords` in the canvas package:
  // viewport = (scene + scroll) * zoom + offset.
  const visible: BoardBox = {
    x: -appState.scrollX - appState.offsetLeft / zoom,
    y: -appState.scrollY - appState.offsetTop / zoom,
    width: appState.width / zoom,
    height: appState.height / zoom,
  };

  return {
    elements,
    content: content ?? visible,
    visible,
    frames: frameOutline(scene),
  };
}

/** The raw scroll/zoom an overlay projects pins through. */
export function readViewport(
  api: ExcalidrawImperativeAPI | null,
): StageViewport | null {
  if (!api) return null;
  const state = api.getAppState();
  const zoom = state.zoom.value;
  if (zoom <= 0 || state.width <= 0 || state.height <= 0) return null;

  return {
    scrollX: state.scrollX,
    scrollY: state.scrollY,
    zoom,
    offsetLeft: state.offsetLeft,
    offsetTop: state.offsetTop,
    width: state.width,
    height: state.height,
  };
}

/** Centres the viewport on a scene point: how the minimap navigates. */
export function centerOn(
  api: ExcalidrawImperativeAPI,
  sceneX: number,
  sceneY: number,
): void {
  const appState = api.getAppState();
  const zoom = appState.zoom.value;
  if (zoom <= 0) return;

  api.updateScene({
    appState: {
      scrollX: (appState.width / 2 - appState.offsetLeft) / zoom - sceneX,
      scrollY: (appState.height / 2 - appState.offsetTop) / zoom - sceneY,
    },
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}
