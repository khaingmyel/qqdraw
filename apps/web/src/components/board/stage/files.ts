"use client";

import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";
import type { SceneFile } from "@qqdraw/shared";
import { shrinkImage } from "@/lib/images/shrink";

export type MissingFile = { file: SceneFile; cropped: boolean };

/**
 * Collects the files behind image elements the server has not seen.
 *
 * Each id is claimed in `sent` before the caller awaits anything, so a scan
 * that runs while an encode is in flight does not send the same bytes twice.
 */
export function collectMissingFiles(
  elements: readonly OrderedExcalidrawElement[],
  files: BinaryFiles,
  sent: Set<string>,
): MissingFile[] {
  const pending: MissingFile[] = [];

  for (const element of elements) {
    if (element.type !== "image" || !element.fileId) continue;
    if (sent.has(element.fileId)) continue;

    const file = files[element.fileId];
    if (!file) continue;

    // Claim it before awaiting the encode, so a scan that runs while this
    // one is in flight does not send the same bytes twice.
    sent.add(element.fileId);
    pending.push({
      file: {
        id: file.id,
        mimeType: file.mimeType,
        dataURL: file.dataURL,
        created: file.created,
        version: file.version,
      },
      cropped: Boolean(element.crop),
    });
  }

  return pending;
}

/**
 * Shrinks each collected file on the way out.
 *
 * A board's images travel to every joiner and are stored for as long as the
 * board lives, so sending the original paste is how a collection grows to
 * hundreds of megabytes. A cropped image is sent untouched, because Excalidraw
 * records the crop against the image's natural size and re-encoding would move
 * the window it shows.
 */
export async function prepareMissingFiles(
  pending: MissingFile[],
): Promise<SceneFile[]> {
  return Promise.all(
    pending.map(async ({ file, cropped }) => {
      if (cropped) return file;
      const shrunk = await shrinkImage(file);
      return { ...file, mimeType: shrunk.mimeType, dataURL: shrunk.dataURL };
    }),
  );
}
