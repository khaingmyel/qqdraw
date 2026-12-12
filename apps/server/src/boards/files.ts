import type { SceneFile } from "@qqdraw/shared";
import { and, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { boardFiles, type BoardFileRow } from "../db/schema.ts";
import { decodeDataUrl, toDataUrl } from "../files/data-url.ts";
import { fileStore } from "../files/index.ts";

/** Deletes a blob only once no row names it: dedupe means it may have siblings. */
export async function removeBlobIfUnreferenced(sha256: string): Promise<void> {
  const [stillNamed] = await db
    .select({ id: boardFiles.id })
    .from(boardFiles)
    .where(eq(boardFiles.sha256, sha256))
    .limit(1);

  if (!stillNamed) await fileStore.remove(sha256);
}

/**
 * Rebuilds one row's data URL, adopting a pre-blob-store row on the way.
 *
 * A file whose bytes cannot be found is dropped rather than failing the load:
 * one missing image should cost one image, not the whole board.
 */
export async function fileFromRow(row: BoardFileRow): Promise<SceneFile | null> {
  const meta = {
    id: row.id,
    mimeType: row.mimeType,
    created: row.createdAt.getTime(),
    version: row.version === null ? undefined : Number(row.version),
  };

  if (row.sha256) {
    const bytes = await fileStore.read(row.sha256);
    if (!bytes) {
      console.error(
        `[files] blob ${row.sha256} for board ${row.boardId}/${row.id} is missing`,
      );
      return null;
    }
    return { ...meta, dataURL: toDataUrl(row.mimeType, bytes) };
  }

  // Legacy row: the bytes are still in the table. Hand them back as they are and
  // move them to the store in the background, so this happens once per file.
  if (!row.dataUrl) return null;

  const decoded = decodeDataUrl(row.dataUrl);
  if (decoded) void adoptFile(row, decoded.bytes);

  return { ...meta, dataURL: row.dataUrl };
}

async function adoptFile(row: BoardFileRow, bytes: Uint8Array): Promise<void> {
  try {
    const blob = await fileStore.put(bytes);
    await db
      .update(boardFiles)
      .set({ sha256: blob.sha256, sizeBytes: blob.sizeBytes, dataUrl: null })
      .where(and(eq(boardFiles.boardId, row.boardId), eq(boardFiles.id, row.id)));
  } catch (error) {
    console.error(
      `[files] could not adopt board ${row.boardId}/${row.id}`,
      error,
    );
  }
}

export async function saveFiles(
  boardId: string,
  files: readonly SceneFile[],
): Promise<void> {
  if (files.length === 0) return;

  const rows: (typeof boardFiles.$inferInsert)[] = [];

  for (const file of files) {
    const decoded = decodeDataUrl(file.dataURL);
    if (!decoded) {
      // Refusing here keeps the row honest: a row names a blob, so a row
      // without bytes would be a picture that never renders.
      console.error(`[files] board ${boardId} sent ${file.id} without a data URL`);
      continue;
    }

    // Bytes first, row second: a blob nobody names is collectable, while a row
    // with no blob would read as a broken image.
    const blob = await fileStore.put(decoded.bytes);
    rows.push({
      id: file.id,
      boardId,
      mimeType: file.mimeType,
      sha256: blob.sha256,
      sizeBytes: blob.sizeBytes,
      version: file.version === undefined ? null : String(file.version),
    });
  }

  if (rows.length === 0) return;

  await db.insert(boardFiles).values(rows).onConflictDoNothing();
}

export async function listFileIds(boardId: string): Promise<string[]> {
  const rows = await db
    .select({ id: boardFiles.id })
    .from(boardFiles)
    .where(eq(boardFiles.boardId, boardId));

  return rows.map((row) => row.id);
}
