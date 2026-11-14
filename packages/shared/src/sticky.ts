import { hashString } from "./hash";
import type { SceneElement } from "./scene";

/**
 * The note: a rounded box with its words bound inside it.
 *
 * One recipe with two producers. A person presses the note button and gets a
 * blank one; the agent's scaffold draws a column of them and fills each with a
 * line of the model's answer. If these were two implementations the two boards
 * would look like two products — a note a person made would not sit next to a
 * note an agent made — so the geometry, the bound-text wiring, the font and the
 * sort-key discipline live here, and both sides call it.
 *
 * What a producer chooses is only what makes it that producer's: the fill, the
 * size, and whether the words are read from the left (a card in a column) or
 * written in the middle (a note someone will type into).
 *
 * Not a new element type. A note is a rectangle with a text element bound to it,
 * which is what the canvas already understands: resizing, editing, undo and
 * collaboration all work without teaching anything new. A `type: "sticky"` would
 * mean renderer, hit-testing, migration and a scene format every peer has to
 * know about — for a rounded box.
 */

/** The font family the whole board draws in. Excalidraw's "normal" face. */
const NOTE_FONT_FAMILY = 2;
const NOTE_LINE_HEIGHT = 1.25;
const NOTE_STROKE_WIDTH = 2;

/** A note's default size: big enough for a sentence, small enough to tile. */
export const STICKY_WIDTH = 200;
export const STICKY_HEIGHT = 160;
/** A pale wash, so a note reads as paper rather than as a container. */
export const STICKY_FILL = "#fff9db";
export const STICKY_STROKE = "#b9a24a";
export const STICKY_FONT = 15;
export const STICKY_INSET = 16;

export type NoteRect = { x: number; y: number; width: number; height: number };

export type NoteInput = {
  /** The shape's id; the text's is derived from it and returned. */
  shapeId: string;
  labelId: string;
  rect: NoteRect;
  text: string;
  fill: string;
  stroke: string;
  fontSize?: number;
  /**
   * A note is written in the middle; a card is read from the left.
   *
   * Defaults to `center`, because that is what the element is for.
   */
  align?: "left" | "center";
  /** How far the words sit inside the box, on every side. */
  inset?: number;
  frameId?: string | null;
  /** Whatever the producer already wanted on the element; the note marker is added. */
  customData?: Record<string, unknown>;
  now?: number;
  /**
   * Explicit sort keys, for a producer that numbers its own elements.
   *
   * Left null, the canvas assigns them from array order when the elements are
   * inserted — which is correct for a locally created note, and wrong for one
   * arriving over the wire. See `ScaffoldStop`.
   */
  index?: { shape: string | null; label: string | null } | null;
};

export type NoteElements = { shape: SceneElement; label: SceneElement };

/** How many lines a label needs at a given width, hard breaks included. */
export function noteLineCount(
  text: string,
  width: number,
  fontSize: number,
): number {
  const perLine = Math.max(1, Math.floor(width / (fontSize * 0.56)));
  return text
    .split("\n")
    .reduce(
      (total, line) => total + Math.max(1, Math.ceil(line.length / perLine)),
      0,
    );
}

/** The height a label needs at a given width. */
export function noteTextHeight(
  text: string,
  width: number,
  fontSize: number,
): number {
  return noteLineCount(text, width, fontSize) * fontSize * NOTE_LINE_HEIGHT;
}

/**
 * Marks an element as a note, beside whatever else its producer recorded.
 *
 * Under `qqdraw` next to `agent` for the same reason provenance is: provenance
 * answers "which turn made this and can I take it back", and this answers "is
 * this a note". An agent's card is both.
 */
function noteData(customData?: Record<string, unknown>): Record<string, unknown> {
  const existing = customData?.qqdraw;
  const qqdraw =
    existing && typeof existing === "object"
      ? { ...(existing as Record<string, unknown>), note: true }
      : { note: true };
  return { ...customData, qqdraw };
}

/**
 * Reads the marker off an element from anywhere — the scene, or the wire.
 *
 * Takes `unknown` because half the call sites are looking at something that has
 * not been validated yet.
 */
export function isSticky(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const custom = (value as { customData?: unknown }).customData;
  if (!custom || typeof custom !== "object") return false;
  const qqdraw = (custom as { qqdraw?: unknown }).qqdraw;
  if (!qqdraw || typeof qqdraw !== "object") return false;
  return (qqdraw as { note?: unknown }).note === true;
}

/** A box and its words, wired to each other the way the canvas expects. */
export function noteElements(input: NoteInput): NoteElements {
  const now = input.now ?? Date.now();
  const fontSize = input.fontSize ?? STICKY_FONT;
  const inset = input.inset ?? STICKY_INSET;
  const frameId = input.frameId ?? null;
  const customData = noteData(input.customData);

  const inner = Math.max(1, input.rect.width - inset * 2);
  const height = noteTextHeight(input.text, inner, fontSize);

  const shape: SceneElement = {
    id: input.shapeId,
    type: "rectangle",
    x: input.rect.x,
    y: input.rect.y,
    width: input.rect.width,
    height: input.rect.height,
    angle: 0,
    strokeColor: input.stroke,
    backgroundColor: input.fill,
    fillStyle: "solid",
    strokeWidth: NOTE_STROKE_WIDTH,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    roundness: { type: 3 },
    seed: hashString(input.shapeId),
    version: 1,
    versionNonce: hashString(`${input.shapeId}:nonce`),
    index: input.index?.shape ?? null,
    isDeleted: false,
    groupIds: [],
    frameId,
    boundElements: [{ type: "text" as const, id: input.labelId }],
    updated: now,
    link: null,
    locked: false,
    customData,
  };

  const label: SceneElement = {
    id: input.labelId,
    type: "text",
    x: input.rect.x + inset,
    y: input.rect.y + (input.rect.height - height) / 2,
    width: inner,
    height,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 1,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    roundness: null,
    seed: hashString(input.labelId),
    version: 1,
    versionNonce: hashString(`${input.labelId}:nonce`),
    index: input.index?.label ?? null,
    isDeleted: false,
    groupIds: [],
    frameId,
    boundElements: null,
    updated: now,
    link: null,
    locked: false,
    customData,
    fontSize,
    fontFamily: NOTE_FONT_FAMILY,
    text: input.text,
    originalText: input.text,
    textAlign: input.align ?? "center",
    verticalAlign: "middle",
    containerId: input.shapeId,
    autoResize: false,
    lineHeight: NOTE_LINE_HEIGHT,
  };

  return { shape, label };
}

/**
 * A blank note at a point: what the note button and the agent both start from.
 *
 * `text` is usually empty. An empty bound text is what makes the note editable
 * by double-clicking it — the canvas finds the text bound to the container and
 * opens it for typing, the same way it does for a rectangle someone drew.
 */
export function stickyElements(input: {
  /** Seeds both ids, so the box and its words cannot collide with another note. */
  id: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  text?: string;
  now?: number;
}): SceneElement[] {
  const note = noteElements({
    shapeId: input.id,
    labelId: `${input.id}-text`,
    rect: {
      x: input.x,
      y: input.y,
      width: input.width ?? STICKY_WIDTH,
      height: input.height ?? STICKY_HEIGHT,
    },
    text: input.text ?? "",
    fill: STICKY_FILL,
    stroke: STICKY_STROKE,
    fontSize: STICKY_FONT,
    inset: STICKY_INSET,
    align: "center",
    now: input.now,
  });

  // The box first: both arrive with a null index, and the canvas numbers them in
  // array order, so the words never sort before the box that holds them.
  return [note.shape, note.label];
}
