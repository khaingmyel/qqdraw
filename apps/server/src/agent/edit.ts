import type { SceneElement } from "@qqdraw/shared";
import {
  centreFor,
  fillColour,
  placementOf,
  sizeOf,
  styleOf,
  strokeColour,
  SIZE_FRACTION,
  type Rect,
  type SketchPlacement,
  type SketchSize,
  type SketchStyle,
  type SketchViewport,
} from "./sketch.ts";
import type { Point } from "./run.ts";

/**
 * Editing what is already on the board.
 *
 * A drawing agent that can only add is a stamp: ask it to make the circle bigger
 * and it draws a second circle. Revision is most of what a person asks for, so
 * this mode addresses existing elements by a short handle (`e3`) and returns
 * newer versions of them.
 *
 * Nothing here invents geometry for a shape. The model says *what* to change and
 * *roughly where*, in the same words it uses to draw — "centre", "twice as big",
 * "blue" — and this file turns that into coordinates and colours.
 */

export const EDIT_OPS = ["move", "resize", "style", "text", "delete"] as const;
export type EditOp = (typeof EDIT_OPS)[number];

export const MAX_EDITS = 30;
const MAX_TARGET = 32;
const MAX_EDIT_TEXT = 200;
const MAX_INVENTORY = 60;

export type EditAction =
  | {
      op: "move";
      target: string;
      /** Move the element's centre to an anchor. */
      at?: SketchPlacement;
      /** Or nudge it, as fractions of the viewport. Negative is allowed. */
      by?: { x?: number; y?: number };
    }
  | {
      op: "resize";
      target: string;
      /** 1.5 is half again as big; 0.5 is half. */
      scale?: number;
      /** Or a size relative to the view, as in a sketch. */
      size?: SketchSize;
      w?: number;
      h?: number;
    }
  | { op: "style"; target: string; style: SketchStyle }
  | { op: "text"; target: string; text: string }
  | { op: "delete"; target: string };

export type EditParse =
  | { ok: true; edits: EditAction[] }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim().slice(0, max);
  return trimmed.length === 0 ? null : trimmed;
}

/** A nudge may be negative, unlike an anchor fraction. */
function nudge(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(1, Math.max(-1, value))
    : undefined;
}

function offsetOf(value: unknown): { x?: number; y?: number } | undefined {
  if (!isRecord(value)) return undefined;
  const x = nudge(value.x);
  const y = nudge(value.y);
  if (x === undefined && y === undefined) return undefined;
  return { ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}) };
}

function scaleOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(10, Math.max(0.1, value))
    : undefined;
}

/**
 * Validates edits, naming the failing path.
 *
 * Whether a target exists is deliberately *not* checked here: that depends on
 * the board, and the executor knows the board. This only checks that the answer
 * is well-formed enough to attempt.
 */
export function parseEdits(value: unknown): EditParse {
  if (!Array.isArray(value) || value.length === 0) {
    return { ok: false, error: "edits must be a non-empty array" };
  }
  if (value.length > MAX_EDITS) {
    return { ok: false, error: `too many edits: ${value.length} > ${MAX_EDITS}` };
  }

  const edits: EditAction[] = [];

  for (const [index, raw] of value.entries()) {
    if (!isRecord(raw)) {
      return { ok: false, error: `edits[${index}] must be an object` };
    }

    const op = raw.op;
    if (typeof op !== "string" || !(EDIT_OPS as readonly string[]).includes(op)) {
      return {
        ok: false,
        error: `edits[${index}].op must be one of: ${EDIT_OPS.join(", ")}`,
      };
    }

    const target = text(raw.target, MAX_TARGET);
    if (!target) {
      return {
        ok: false,
        error: `edits[${index}].target must be the handle of an element on the board`,
      };
    }

    if (op === "move") {
      const at = placementOf(raw.at);
      const by = offsetOf(raw.by);
      if (!at && !by) {
        return {
          ok: false,
          error: `edits[${index}] needs "at" or "by" so there is somewhere to move to`,
        };
      }
      edits.push({ op: "move", target, ...(at ? { at } : {}), ...(by ? { by } : {}) });
      continue;
    }

    if (op === "resize") {
      const scale = scaleOf(raw.scale);
      const size = sizeOf(raw.size);
      const w = typeof raw.w === "number" && Number.isFinite(raw.w) ? raw.w : undefined;
      const h = typeof raw.h === "number" && Number.isFinite(raw.h) ? raw.h : undefined;
      if (scale === undefined && !size && w === undefined && h === undefined) {
        return {
          ok: false,
          error: `edits[${index}] needs "scale", "size", "w" or "h"`,
        };
      }
      edits.push({
        op: "resize",
        target,
        ...(scale !== undefined ? { scale } : {}),
        ...(size ? { size } : {}),
        ...(w !== undefined ? { w } : {}),
        ...(h !== undefined ? { h } : {}),
      });
      continue;
    }

    if (op === "style") {
      const style = styleOf(raw.style);
      if (!style) {
        return { ok: false, error: `edits[${index}].style must name a change` };
      }
      edits.push({ op: "style", target, style });
      continue;
    }

    if (op === "text") {
      const body = text(raw.text, MAX_EDIT_TEXT);
      if (!body) {
        return {
          ok: false,
          error: `edits[${index}].text must be non-empty text up to ${MAX_EDIT_TEXT} characters`,
        };
      }
      edits.push({ op: "text", target, text: body });
      continue;
    }

    edits.push({ op: "delete", target });
  }

  return { ok: true, edits };
}

/** One element the model may address, with the handle it addresses it by. */
export type EditCandidate = {
  handle: string;
  element: SceneElement;
  /** The words a person would use for it. */
  label: string;
  selected: boolean;
};

function legal(element: SceneElement): Rect {
  return {
    x: Number(element.x) || 0,
    y: Number(element.y) || 0,
    width: Number(element.width) || 0,
    height: Number(element.height) || 0,
  };
}

function labelText(element: SceneElement, elements: readonly SceneElement[]): string {
  if (element.type === "text" && typeof element.text === "string") {
    return element.text;
  }

  const bound = elements.find(
    (other) =>
      other.isDeleted !== true &&
      other.containerId === element.id &&
      typeof other.text === "string",
  );

  return bound && typeof bound.text === "string" ? bound.text : "";
}

/**
 * Lists what the model may edit, in board order, with the asker's selection
 * marked.
 *
 * Bound labels are skipped: they are part of their container, so editing "the
 * box" has to move its words too, and offering the label as a separate target
 * would let a model move half a shape.
 */
export function editCandidates(
  elements: readonly SceneElement[],
  selectedIds: readonly string[] = [],
): EditCandidate[] {
  const selected = new Set(selectedIds);
  const candidates: EditCandidate[] = [];
  let handle = 0;

  for (const element of elements) {
    if (element.isDeleted === true) continue;
    if (typeof element.containerId === "string") continue;

    candidates.push({
      handle: `e${++handle}`,
      element,
      label: labelText(element, elements),
      selected: selected.has(element.id),
    });
  }

  return candidates;
}

/** The inventory the planner reads, selected elements first and always shown. */
export function inventoryText(candidates: readonly EditCandidate[]): string {
  const shown = new Map<string, EditCandidate>();

  for (const candidate of candidates) {
    if (candidate.selected) shown.set(candidate.handle, candidate);
  }
  for (const candidate of candidates) {
    if (shown.size >= MAX_INVENTORY) break;
    shown.set(candidate.handle, candidate);
  }

  const ordered = [
    ...candidates.filter((candidate) => candidate.selected),
    ...candidates.filter(
      (candidate) => !candidate.selected && shown.has(candidate.handle),
    ),
  ];
  const lines = ordered.map((candidate) => {
    const label = candidate.label ? ` "${candidate.label}"` : "";
    const mark = candidate.selected ? "  [selected]" : "";
    return `${candidate.handle}  ${candidate.element.type}${label}${mark}`;
  });

  const hidden = candidates.length - ordered.length;
  if (hidden > 0) lines.push(`… ${hidden} more not listed`);

  return lines.length > 0 ? lines.join("\n") : "(the board is empty)";
}

export type EditStop = {
  /** Where the cursor goes for this edit. */
  at: Point;
  elements: SceneElement[];
};

export type ResolvedEdits = {
  stops: EditStop[];
  /** Edits that could not be applied, with the reason. */
  skipped: string[];
};

const MIN_SIZE = 20;
const TEXT_PAD = 16;

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}

function centreOf(element: SceneElement): Point {
  const rect = legal(element);
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function roundnessFor(type: string): { type: number } | null {
  if (type === "rectangle") return { type: 3 };
  if (type === "diamond") return { type: 2 };
  return null;
}

/**
 * Applies edits to the board it is handed.
 *
 * Returns the new versions in the order the edits were asked for, so the
 * orchestrator can walk a cursor to each one. Edits compose: a later edit sees
 * an earlier edit's result, so "move it up, then colour it blue" works.
 */
export function resolveEdits(
  actions: readonly EditAction[],
  options: {
    candidates: readonly EditCandidate[];
    elements: readonly SceneElement[];
    requestId: string;
    by: string;
    viewport?: SketchViewport | null;
    origin?: Point;
    now?: number;
  },
): ResolvedEdits {
  const now = options.now ?? Date.now();
  const origin = options.origin ?? { x: 0, y: 0 };
  const viewport: SketchViewport = options.viewport ?? {
    x: origin.x,
    y: origin.y,
    width: 1100,
    height: 760,
  };

  // A working copy, so edits compose without mutating the caller's elements.
  const working = new Map<string, SceneElement>();
  for (const element of options.elements) {
    if (element.isDeleted === true) continue;
    working.set(element.id, element);
  }

  const byHandle = new Map(options.candidates.map((entry) => [entry.handle, entry]));
  const stops: EditStop[] = [];
  const skipped: string[] = [];

  const bump = (element: SceneElement, patch: Record<string, unknown>): SceneElement => {
    const version = Number(element.version) || 0;
    const next: SceneElement = {
      ...element,
      ...patch,
      version: version + 1,
      versionNonce: hash(`${element.id}:${version + 1}:${options.requestId}`),
      updated: now,
    };
    working.set(next.id, next);
    return next;
  };

  const childrenOf = (id: string): SceneElement[] =>
    [...working.values()].filter(
      (element) => element.frameId === id && element.id !== id,
    );

  const labelsOf = (id: string): SceneElement[] =>
    [...working.values()].filter((element) => element.containerId === id);

  const arrowsInto = (id: string): SceneElement[] =>
    [...working.values()].filter((element) => {
      const start = element.startBinding as { elementId?: unknown } | null;
      const end = element.endBinding as { elementId?: unknown } | null;
      return start?.elementId === id || end?.elementId === id;
    });

  const shift = (elements: SceneElement[], dx: number, dy: number): SceneElement[] =>
    elements.map((element) =>
      bump(element, {
        x: legal(element).x + dx,
        y: legal(element).y + dy,
      }),
    );

  for (const action of actions) {
    const candidate = byHandle.get(action.target);
    if (!candidate) {
      skipped.push(`${action.target}: no such element on the board`);
      continue;
    }

    const current = working.get(candidate.element.id);
    if (!current || current.isDeleted === true) {
      skipped.push(`${action.target}: already gone`);
      continue;
    }

    const rect = legal(current);
    const centre = centreOf(current);

    if (action.op === "move") {
      const destination = action.at ? centreFor(action.at, viewport) : null;
      const dx = destination
        ? destination.x - centre.x
        : (action.by?.x ?? 0) * viewport.width;
      const dy = destination
        ? destination.y - centre.y
        : (action.by?.y ?? 0) * viewport.height;

      const changed = [bump(current, { x: rect.x + dx, y: rect.y + dy })];
      changed.push(...shift(labelsOf(current.id), dx, dy));
      if (current.type === "frame") changed.push(...shift(childrenOf(current.id), dx, dy));

      stops.push({ at: { x: centre.x + dx, y: centre.y + dy }, elements: changed });
      continue;
    }

    if (action.op === "resize") {
      const unit = Math.min(viewport.width, viewport.height);
      const square = current.type === "ellipse" || current.type === "diamond";

      let width = rect.width;
      let height = rect.height;

      if (action.scale !== undefined) {
        width = rect.width * action.scale;
        height = rect.height * action.scale;
      } else if (action.size) {
        const fraction = SIZE_FRACTION[action.size];
        width = square ? fraction * unit : fraction * viewport.width;
        height = square ? fraction * unit : fraction * unit;
      } else {
        if (action.w !== undefined) width = action.w * viewport.width;
        if (action.h !== undefined) height = action.h * viewport.height;
      }

      width = Math.max(MIN_SIZE, width);
      height = Math.max(MIN_SIZE, height);

      // Grow and shrink around the centre: a box that keeps its top-left corner
      // while getting bigger reads as moving as well as resizing.
      const x = centre.x - width / 2;
      const y = centre.y - height / 2;

      const changed = [bump(current, { x, y, width, height })];

      for (const label of labelsOf(current.id)) {
        const textHeight = Number(label.height) || 0;
        changed.push(
          bump(label, {
            x: x + TEXT_PAD,
            y: y + (height - textHeight) / 2,
            width: Math.max(1, width - TEXT_PAD * 2),
          }),
        );
      }

      stops.push({ at: centre, elements: changed });
      continue;
    }

    if (action.op === "style") {
      const patch: Record<string, unknown> = {};

      if (action.style.fill !== undefined) {
        patch.backgroundColor = fillColour(action.style.fill);
      }
      if (action.style.stroke !== undefined) {
        patch.strokeColor = strokeColour(action.style.stroke);
      }
      if (action.style.dashed !== undefined) {
        patch.strokeStyle = action.style.dashed ? "dashed" : "solid";
      }
      if (action.style.opacity !== undefined) {
        patch.opacity = action.style.opacity;
      }
      if (action.style.rounded !== undefined) {
        patch.roundness = action.style.rounded ? roundnessFor(current.type) : null;
      }

      const changed = [bump(current, patch)];

      // A label sits inside its shape, so a stroke change has to reach it or the
      // words keep the old colour on the new fill.
      if (patch.strokeColor !== undefined) {
        for (const label of labelsOf(current.id)) {
          changed.push(bump(label, { strokeColor: patch.strokeColor }));
        }
      }

      stops.push({ at: centre, elements: changed });
      continue;
    }

    if (action.op === "text") {
      const label =
        current.type === "text"
          ? current
          : labelsOf(current.id).find((element) => element.type === "text");

      if (!label) {
        skipped.push(`${action.target}: has no text to change`);
        continue;
      }

      const changed = [
        bump(label, { text: action.text, originalText: action.text }),
      ];

      stops.push({ at: centre, elements: changed });
      continue;
    }

    // delete
    const doomed = [current, ...labelsOf(current.id), ...arrowsInto(current.id)];
    if (current.type === "frame") doomed.push(...childrenOf(current.id));

    const changed: SceneElement[] = [];
    for (const element of doomed) {
      if (element.isDeleted === true) continue;
      changed.push(bump(element, { isDeleted: true }));
    }

    stops.push({ at: centre, elements: changed });
  }

  return { stops, skipped };
}
