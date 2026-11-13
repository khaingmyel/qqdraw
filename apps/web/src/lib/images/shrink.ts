/**
 * Shrinks an image before it is sent.
 *
 * A photo from a phone is several megabytes, and a board does not need it at
 * screen resolution: the longest edge is capped and the bytes are re-encoded,
 * which is what keeps a board's collection from growing by megabytes every time
 * someone pastes a picture. It also cuts what every joiner downloads, since the
 * welcome payload carries the bytes.
 *
 * This is an optimisation, never a gate. Anything that cannot be improved —
 * a vector, an animation, an already-small file, a browser that will not decode
 * it — is handed back exactly as it arrived.
 */

/** Screens are not wider than this, and neither is a mood board. */
export const MAX_IMAGE_EDGE = 2048;

/** Below this, re-encoding risks quality for bytes nobody will notice. */
export const MAX_IMAGE_BYTES = 512 * 1024;

const QUALITY = 0.82;

/**
 * Raster formats worth re-encoding. SVG is already vector, and re-encoding a
 * GIF would lose its animation.
 */
const RASTER = new Set(["image/png", "image/jpeg", "image/webp"]);

export type Shrinkable = { mimeType: string; dataURL: string };

export async function shrinkImage(file: Shrinkable): Promise<Shrinkable> {
  if (!RASTER.has(file.mimeType)) return file;

  try {
    const source = await (await fetch(file.dataURL)).blob();
    if (source.size <= MAX_IMAGE_BYTES) return file;

    const bitmap = await createImageBitmap(source);

    try {
      const scale = Math.min(
        1,
        MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height),
      );
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const context = canvas.getContext("2d");
      if (!context) return file;
      context.drawImage(bitmap, 0, 0, width, height);

      const encoded = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, "image/webp", QUALITY);
      });

      // Re-encoding can grow a small or already-compressed image. The point is
      // fewer bytes, so anything that does not achieve that is discarded.
      if (!encoded || encoded.size >= source.size) return file;

      return { mimeType: "image/webp", dataURL: await readAsDataUrl(encoded) };
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
