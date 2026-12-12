/**
 * The base every sketch element is built from.
 *
 * One place sets the fields Excalidraw expects on every element, so a shape, a
 * label and a stroke differ only where they should.
 */
import type { SceneElement } from "@qqdraw/shared";

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return Math.abs(result);
}

export function element(input: {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor: string;
  strokeStyle?: "solid" | "dashed";
  strokeWidth?: number;
  backgroundColor?: string;
  roundness?: null | { type: number; value?: number };
  angle?: number;
  opacity?: number;
  frameId: string | null;
  customData: Record<string, unknown>;
  now: number;
}): SceneElement {
  return {
    id: input.id,
    type: input.type,
    x: input.x,
    y: input.y,
    width: input.width,
    height: input.height,
    angle: input.angle ?? 0,
    strokeColor: input.strokeColor,
    backgroundColor: input.backgroundColor ?? "transparent",
    fillStyle: "solid",
    strokeWidth: input.strokeWidth ?? 2,
    strokeStyle: input.strokeStyle ?? "solid",
    roughness: 0,
    opacity: input.opacity ?? 100,
    roundness: input.roundness ?? null,
    seed: hash(input.id),
    version: 1,
    versionNonce: hash(`${input.id}:nonce`),
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: input.frameId,
    boundElements: null,
    updated: input.now,
    link: null,
    locked: false,
    customData: input.customData,
  };
}
