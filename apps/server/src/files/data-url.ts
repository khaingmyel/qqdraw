/**
 * `data:` URL ↔ bytes.
 *
 * The wire speaks data URLs because that is what Excalidraw's file map holds,
 * but nothing is stored that way any more: a file is decoded once on the way in
 * and encoded once on the way out.
 */

export type Decoded = { mimeType: string; bytes: Uint8Array };

/**
 * Reads a data URL into its media type and bytes.
 *
 * Both encodings are accepted, because an SVG is embedded as percent-encoded
 * text by some tools and as base64 by others, and a board should not care which.
 * Returns null for anything that is not a well-formed `data:` URL.
 */
export function decodeDataUrl(value: string): Decoded | null {
  if (!value.startsWith("data:")) return null;

  const comma = value.indexOf(",");
  if (comma === -1) return null;

  const header = value.slice("data:".length, comma);
  const payload = value.slice(comma + 1);
  const [type, ...parameters] = header.split(";");
  const mimeType = type.trim() || "application/octet-stream";
  const isBase64 = parameters.some(
    (parameter) => parameter.trim().toLowerCase() === "base64",
  );

  try {
    if (isBase64) {
      // Copied out of the Buffer's pool, so callers own plain bytes.
      return { mimeType, bytes: new Uint8Array(Buffer.from(payload, "base64")) };
    }
    return {
      mimeType,
      bytes: new TextEncoder().encode(decodeURIComponent(payload)),
    };
  } catch {
    return null;
  }
}

/** Encodes bytes as the data URL Excalidraw expects. */
export function toDataUrl(mimeType: string, bytes: Uint8Array): string {
  return `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;
}

/**
 * How many bytes a data URL holds, without decoding it.
 *
 * Exact for base64, which is how every binary file arrives; a percent-encoded
 * payload (an SVG, occasionally) is measured as its encoded length, which is an
 * upper bound. Used for quota accounting, where one pass over a data URL that
 * may be tens of megabytes is not worth it.
 */
export function dataUrlByteLength(value: string): number {
  const comma = value.indexOf(",");
  if (comma === -1) return 0;

  const header = value.slice("data:".length, comma);
  const payload = value.slice(comma + 1);
  const isBase64 = header
    .split(";")
    .some((parameter) => parameter.trim().toLowerCase() === "base64");

  if (!isBase64) return payload.length;

  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}
