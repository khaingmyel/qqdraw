import type { BinaryFileData } from "@excalidraw/excalidraw/types";
import type { SceneFile } from "@qqdraw/shared";

/**
 * File and crop plumbing: the one `SceneFile` → `BinaryFileData` mapping, the
 * TeX title a plot keeps, and the downscale-then-encode a recognition crop goes
 * through before it leaves the tab.
 */

/** Enough pixels for OCR, four times smaller on the wire than a retina crop. */
const MAX_CROP_EDGE = 1280;
const CROP_QUALITY = 0.9;

/**
 * The one `SceneFile` → `BinaryFileData` mapping.
 *
 * Both the remote-file path and the recognition swap hand bytes to
 * `api.addFiles`, and the canvas's file type is a superset of ours, so the cast
 * is unavoidable. Keeping it in one place is what stops the two installs from
 * drifting apart.
 */
export function toBinaryFile(file: SceneFile): BinaryFileData {
  return {
    id: file.id,
    mimeType: file.mimeType,
    dataURL: file.dataURL,
    created: file.created,
    version: file.version,
  } as unknown as BinaryFileData;
}

/** The TeX line a plot element was drawn for, so a commit keeps its title. */
export function latexOf(customData: unknown): string | undefined {
  if (typeof customData !== "object" || customData === null) return undefined;
  const qqdraw = (customData as { qqdraw?: unknown }).qqdraw;
  if (typeof qqdraw !== "object" || qqdraw === null) return undefined;
  const recognition = (qqdraw as { recognition?: unknown }).recognition;
  if (typeof recognition !== "object" || recognition === null) return undefined;
  const latex = (recognition as { latex?: unknown }).latex;
  return typeof latex === "string" && latex.length > 0 ? latex : undefined;
}

/**
 * Decodes a blob into something `drawImage` accepts, keeping the size and how to
 * release it with it. `createImageBitmap` is preferred (it decodes off the main
 * thread); an `Image` element is the fallback for browsers that lack it on a
 * blob, and the object URL it needs is revoked when the caller is done.
 */
async function decodeCrop(blob: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  release(): void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch {
      // A format this build cannot decode as a bitmap; try the element path.
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("crop decode failed"));
      element.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/**
 * Downscales a rendered crop to the OCR ceiling and encodes it.
 *
 * WebP first, because it is what makes the crop small enough to post; a browser
 * that cannot encode it returns a PNG data URL instead of a WebP one, and the
 * prefix says which. `null` means this tab could not produce an image at all.
 */
export async function encodeCrop(blob: Blob): Promise<string | null> {
  const decoded = await decodeCrop(blob);

  try {
    if (decoded.width <= 0 || decoded.height <= 0) return null;

    const scale = Math.min(
      1,
      MAX_CROP_EDGE / Math.max(decoded.width, decoded.height),
    );
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(decoded.source, 0, 0, width, height);

    const webp = canvas.toDataURL("image/webp", CROP_QUALITY);
    return webp.startsWith("data:image/webp")
      ? webp
      : canvas.toDataURL("image/png");
  } finally {
    decoded.release();
  }
}
