import { describe, expect, test } from "bun:test";
import type { SceneElement } from "@qqdraw/shared";
import { referencedFileIds } from "./references.ts";

function image(id: string, fileId: string | undefined, deleted = false) {
  return {
    id,
    type: "image",
    version: 1,
    versionNonce: 1,
    fileId,
    ...(deleted ? { isDeleted: true } : {}),
  } as SceneElement;
}

describe("referencedFileIds", () => {
  test("collects the file behind every live image", () => {
    const ids = referencedFileIds([
      image("a", "file-a"),
      image("b", "file-b"),
    ]);

    expect([...ids].sort()).toEqual(["file-a", "file-b"]);
  });

  test("ignores an element with no file", () => {
    const ids = referencedFileIds([
      { id: "rect", type: "rectangle", version: 1, versionNonce: 1 },
    ]);

    expect(ids.size).toBe(0);
  });

  test("ignores a tombstone, so deleting an image frees it", () => {
    const ids = referencedFileIds([image("a", "file-a", true)]);

    expect(ids.size).toBe(0);
  });

  test("ignores a file id that is not a string", () => {
    const ids = referencedFileIds([image("a", undefined), image("b", "")]);

    expect(ids.size).toBe(0);
  });
});
