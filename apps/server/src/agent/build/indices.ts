import { generateNKeysBetween } from "fractional-indexing";
import type { SceneElement } from "@qqdraw/shared";

/** The frame a region owns. Deterministic from request and region. */
export function frameIdFor(requestId: string, regionId: string): string {
  return `${requestId}-frame-${regionId}`;
}

/** FNV-1a: a stable seed and nonce from an id, so nothing is random. */
export function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}

const BASE_62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/**
 * `q` starts an 18-character integer key in fractional-indexing: a key's
 * integer part is as long as its head character implies. A hand-made key is
 * short (`a0`, `b00`), so an 18-character key cannot collide with one — and it
 * sorts after them, which is where newly drawn work belongs.
 */
const INDEX_HEAD = "q";
const INDEX_DIGITS = 17;

/**
 * A region's private key space, derived from the ids rather than random so the
 * supervisor's frame and its worker's contents agree without sharing state.
 *
 * The leading digit is held below the top of the alphabet: incrementing a key
 * must never carry out of its 18-character integer part, because that would
 * change the key's length and so its integer part.
 */
function indexBase(requestId: string, regionId: string): string {
  const seed = `${requestId}:${regionId}`;
  let digits = "";
  for (let position = 0; position < INDEX_DIGITS; position++) {
    const digit = hash(`${seed}:${position}`) % BASE_62.length;
    const capped =
      position === 0 ? Math.min(digit, BASE_62.length - 2) : digit;
    digits += BASE_62[capped];
  }
  return INDEX_HEAD + digits;
}

/**
 * The frame's index, and the anchor its contents are numbered after.
 *
 * Exported because the frame is drawn in an earlier batch than the worker that
 * fills it: two calls, one key, no shared mutable state.
 */
export function frameIndexFor(requestId: string, regionId: string): string {
  return generateNKeysBetween(indexBase(requestId, regionId), null, 1)[0]!;
}

/**
 * Numbers `elements` from `first` onwards, ascending, in the order they were
 * built. The bound-text invariant then holds for free: a shape is pushed
 * immediately before its label, so the label's key sorts after the shape's.
 */
export function assignIndices(
  elements: SceneElement[],
  first: number,
  frameIndex: string,
): void {
  const keys = generateNKeysBetween(frameIndex, null, elements.length - first);
  for (let position = first; position < elements.length; position++) {
    elements[position]!.index = keys[position - first]!;
  }
}
