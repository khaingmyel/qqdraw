/**
 * Builds the primitives that are a box plus words: a note, a shape, a text
 * block and a grid.
 *
 * Each `add*` appends the action's stop to the build, exactly as the resolver's
 * old branch did, so the order of stops and elements is unchanged.
 */
import {
  STICKY_FILL,
  STICKY_FONT,
  STICKY_INSET,
  STICKY_STROKE,
  noteElements,
  type SceneElement,
} from "@qqdraw/shared";
import type { GridCell, SketchAction } from "../sketch-parse.ts";
import { element } from "./element.ts";
import { centreFor, centreOfRect, rectFor, textSizeOf } from "./geometry.ts";
import {
  EDGE_PAD,
  FILLS,
  FONT_FAMILY,
  FONT_SIZE,
  GRID_SPAN,
  LINE_HEIGHT,
  STROKES,
  clamp,
  colour,
} from "./style.ts";
import type { SketchBuild } from "./types.ts";

export function addNote(
  build: SketchBuild,
  action: Extract<SketchAction, { op: "shape" }>,
  index: number,
  prefix: string,
): void {
  const { built, viewport, flows, frameId, customData, now } = build;

  // A note is the board's note, not a rectangle wearing one: same builder as
  // the note button, so the two are indistinguishable on a canvas and either
  // can be typed into. Its words go in the middle, which is why it ignores
  // the alignment a rectangle's label would use.
  const rect = rectFor(action, viewport, flows.get(index));
  const note = noteElements({
    shapeId: `${prefix}-s`,
    labelId: `${prefix}-t`,
    rect,
    text: action.label ?? "",
    fill: STICKY_FILL,
    stroke: STICKY_STROKE,
    fontSize: STICKY_FONT,
    inset: STICKY_INSET,
    frameId,
    customData,
    now,
  });

  built.push({
    at: centreOfRect(rect),
    elements: [note.shape, note.label],
  });
}

export function addShape(
  build: SketchBuild,
  action: Extract<SketchAction, { op: "shape" }>,
  index: number,
  prefix: string,
): void {
  const { built, viewport, flows, rects, shapes, bind, frameId, customData, now } = build;

  const rect = rectFor(action, viewport, flows.get(index));
  const fill = colour(action.style?.fill, FILLS, "transparent");
  const stroke = colour(action.style?.stroke, STROKES, "#1e1e1e");
  const shapeId = `${prefix}-s`;

  const shape = element({
    id: shapeId,
    type: action.shape,
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    strokeColor: stroke,
    backgroundColor: fill,
    strokeStyle: action.style?.dashed ? "dashed" : "solid",
    // A rectangle is friendlier rounded; a diamond is not.
    roundness:
      action.shape === "rectangle" && action.style?.rounded !== false
        ? { type: 3 }
        : null,
    angle: action.angle !== undefined ? (action.angle * Math.PI) / 180 : 0,
    opacity: action.style?.opacity,
    frameId,
    customData,
    now,
  });

  shapes.set(action.id, shape);
  rects.set(action.id, rect);

  const elements: SceneElement[] = [shape];

  if (action.label) {
    const textId = `${prefix}-t`;
    const innerWidth = Math.max(1, rect.width - 32);
    const fontSize = 16;
    const textHeight = fontSize * LINE_HEIGHT;

    elements.push({
      ...element({
        id: textId,
        type: "text",
        x: rect.x + 16,
        y: rect.y + (rect.height - textHeight) / 2,
        width: innerWidth,
        height: textHeight,
        strokeColor: stroke,
        frameId,
        customData,
        now,
      }),
      fontSize,
      fontFamily: FONT_FAMILY,
      text: action.label,
      originalText: action.label,
      textAlign: "center",
      verticalAlign: "middle",
      containerId: shapeId,
      autoResize: false,
      lineHeight: LINE_HEIGHT,
    });

    bind(shapeId, { id: textId, type: "text" });
  }

  built.push({ at: centreOfRect(rect), elements });
}

export function addText(
  build: SketchBuild,
  action: Extract<SketchAction, { op: "text" }>,
  index: number,
  prefix: string,
): void {
  const { built, viewport, flows, frameId, customData, now } = build;

  const fontSize = FONT_SIZE[action.size ?? "medium"];
  const { width: textWidth, height: textHeight } = textSizeOf(action, viewport);
  const centre = flows.get(index) ?? centreFor(action.at, viewport);

  const textElement = {
    ...element({
      id: `${prefix}-x`,
      type: "text",
      x: Math.round(centre.x - textWidth / 2),
      y: Math.round(centre.y - textHeight / 2),
      width: textWidth,
      height: textHeight,
      strokeColor: colour(action.style?.stroke, STROKES, "#1e1e1e"),
      angle: action.angle !== undefined ? (action.angle * Math.PI) / 180 : 0,
      opacity: action.style?.opacity,
      frameId,
      customData,
      now,
    }),
    fontSize,
    fontFamily: FONT_FAMILY,
    text: action.text,
    originalText: action.text,
    textAlign: action.align ?? "center",
    verticalAlign: "middle",
    containerId: null,
    // A width means a block of prose: fixed width, wrapped, aligned. Without
    // one the box hugs the words, which is what a heading wants.
    autoResize: action.w === undefined,
    lineHeight: LINE_HEIGHT,
  };

  built.push({ at: centre, elements: [textElement] });
}

export function addGrid(
  build: SketchBuild,
  action: Extract<SketchAction, { op: "grid" }>,
  prefix: string,
): void {
  const { built, viewport, bind, frameId, customData, now } = build;

  const { columns, rows } = action;
  const span = GRID_SPAN[action.size ?? "large"];
  const spanW =
    action.w !== undefined ? action.w * viewport.width : span * viewport.width;
  const spanH =
    action.h !== undefined ? action.h * viewport.height : span * viewport.height;

  // Square cells, because a table of unequal cells reads as a mistake.
  const unit = Math.min(spanW / columns, spanH / rows);
  const gap = Math.max(2, Math.round(unit * 0.08));
  const cell = Math.max(16, Math.round(unit - gap));

  const width = columns * cell + (columns - 1) * gap;
  const height = rows * cell + (rows - 1) * gap;
  const centre = centreFor(action.at, viewport);

  // A grid is the one thing that may be bigger than the view — "full" is
  // nearly the whole width — so it is pinned inside the view rather than
  // resized to fit, and never pushed off it.
  const originX = Math.max(
    viewport.x + EDGE_PAD,
    Math.min(
      Math.round(centre.x - width / 2),
      viewport.x + viewport.width - EDGE_PAD - width,
    ),
  );
  const top = Math.max(
    viewport.y + EDGE_PAD,
    Math.min(
      Math.round(centre.y - height / 2),
      viewport.y + viewport.height - EDGE_PAD - height,
    ),
  );

  const fill = colour(action.style?.fill, FILLS, "transparent");
  const stroke = colour(action.style?.stroke, STROKES, "#1e1e1e");
  const fontSize = Math.round(clamp(cell * 0.36, 8, 18));
  const textHeight = fontSize * LINE_HEIGHT;

  const byRow = new Map<number, GridCell[]>();
  for (const entry of action.cells) {
    const list = byRow.get(entry.r) ?? [];
    list.push(entry);
    byRow.set(entry.r, list);
  }

  // A row lands in one stop, or in halves when it is wide. Cell by cell
  // would take minutes for a hundred cells, but a whole row in one stop
  // walks the cursor straight down the middle of the table — which, with the
  // supervisor parked on the same spot, reads as one idle cursor. Halves
  // make the worker cross the table, the way a hand would.
  const rowCells = [...byRow].sort((a, b) => a[0] - b[0]);
  const middle = columns / 2;

  for (const [r, cells] of rowCells) {
    const sorted = [...cells].sort((a, b) => a.c - b.c);
    const chunks =
      sorted.length > 4
        ? [
            sorted.filter((entry) => entry.c <= middle),
            sorted.filter((entry) => entry.c > middle),
          ].filter((chunk) => chunk.length > 0)
        : [sorted];

    for (const chunk of chunks) {
      const elements: SceneElement[] = [];

      for (const entry of chunk) {
        const x = originX + (entry.c - 1) * (cell + gap);
        const y = top + (r - 1) * (cell + gap);
        const cellId = `${prefix}-g${r}-${entry.c}`;

        elements.push(
          element({
            id: cellId,
            type: "rectangle",
            x,
            y,
            width: cell,
            height: cell,
            strokeColor: stroke,
            backgroundColor: fill,
            strokeStyle: action.style?.dashed ? "dashed" : "solid",
            roundness: { type: 3 },
            frameId,
            customData,
            now,
          }),
        );

        if (!entry.label) continue;

        const textId = `${cellId}-t`;
        elements.push({
          ...element({
            id: textId,
            type: "text",
            x: x + 2,
            y: y + (cell - textHeight) / 2,
            width: Math.max(1, cell - 4),
            height: textHeight,
            strokeColor: stroke,
            frameId,
            customData,
            now,
          }),
          fontSize,
          fontFamily: FONT_FAMILY,
          text: entry.label,
          originalText: entry.label,
          textAlign: "center",
          verticalAlign: "middle",
          containerId: cellId,
          autoResize: false,
          lineHeight: LINE_HEIGHT,
        });
        bind(cellId, { id: textId, type: "text" });
      }

      const first = chunk[0]!.c;
      const last = chunk[chunk.length - 1]!.c;

      built.push({
        at: {
          x: originX + ((first - 1 + last - 1) / 2) * (cell + gap) + cell / 2,
          y: top + (r - 1) * (cell + gap) + cell / 2,
        },
        elements,
      });
    }
  }
}
