/**
 * Repairs an SVG a browser cannot parse.
 *
 *   bun run --cwd apps/server repair:svg            # report only
 *   bun run --cwd apps/server repair:svg --apply    # rewrite the bytes
 *
 * An SVG loaded through an `<img>` is parsed as XML, so a namespace prefix that
 * is used without being declared is a parse error: the browser refuses the file
 * and Excalidraw logs "Invalid SVG". MathJax refers to its glyphs as
 * `xlink:href`, and one build rebuilt the root `<svg>` tag without carrying
 * `xmlns:xlink` over, so every equation written by that build is one such file.
 *
 * The bytes are content-addressed, so a repair writes the corrected file as a
 * new blob and points the row at it. The old blob becomes an orphan and
 * `repair:files` collects it. Nothing else changes: element ids, file ids and
 * versions stay as they are, because the picture is the same picture.
 *
 * A room that is already open keeps the files it loaded. Restart the server, or
 * reopen the board, to serve the repaired bytes.
 */
import { and, eq } from "drizzle-orm";
import { db, sql } from "../src/db/index.ts";
import { boardFiles } from "../src/db/schema.ts";
import { decodeDataUrl } from "../src/files/data-url.ts";
import { fileStore } from "../src/files/index.ts";

const apply = process.argv.includes("--apply");
const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} kB`;

/** The bytes of a row, wherever this build kept them. */
async function bytesOf(row: {
  sha256: string | null;
  dataUrl: string | null;
}): Promise<Uint8Array | null> {
  if (row.sha256) return fileStore.read(row.sha256);
  if (!row.dataUrl) return null;
  return decodeDataUrl(row.dataUrl)?.bytes ?? null;
}

/**
 * The same document with the missing declaration added to its root.
 *
 * Inserted rather than re-serialised: there is no XML parser here, and the one
 * thing that has to stay true is that every other byte is untouched.
 */
function declareXlink(text: string): string | null {
  const root = /<svg\b[^>]*>/.exec(text)?.[0];
  if (!root || root.includes("xmlns:xlink")) return null;

  return text.replace(root, root.replace(/>$/, ` ${XLINK}>`));
}

async function main() {
  console.log(`mode: ${apply ? "apply" : "report only (pass --apply)"}\n`);

  const rows = await db
    .select()
    .from(boardFiles)
    .where(eq(boardFiles.mimeType, "image/svg+xml"));

  let broken = 0;
  let repaired = 0;
  let bytes = 0;

  for (const row of rows) {
    const original = await bytesOf(row);
    if (!original) continue;

    const text = Buffer.from(original).toString("utf8");
    // `xmlns:xlink` does not contain the sequence `xlink:`, so this is exactly
    // "the file uses the prefix".
    if (!text.includes("xlink:")) continue;

    const fixed = declareXlink(text);
    if (fixed === null) continue;

    broken += 1;

    if (!apply) {
      console.log(`  would repair ${row.boardId}/${row.id} (${kb(original.byteLength)})`);
      continue;
    }

    const blob = await fileStore.put(new TextEncoder().encode(fixed));
    await db
      .update(boardFiles)
      .set({ sha256: blob.sha256, sizeBytes: blob.sizeBytes, dataUrl: null })
      .where(and(eq(boardFiles.boardId, row.boardId), eq(boardFiles.id, row.id)));

    repaired += 1;
    bytes += blob.sizeBytes;
    console.log(`  repaired ${row.boardId}/${row.id} (${kb(blob.sizeBytes)})`);
  }

  console.log(
    apply
      ? `\n  repaired ${repaired} file${repaired === 1 ? "" : "s"} (${kb(bytes)})`
      : `\n  ${broken} file${broken === 1 ? "" : "s"} to repair`,
  );

  if (repaired > 0) {
    console.log("  the old blobs are orphans now: run repair:files to collect them");
  }

  await sql.end();
}

void main();
