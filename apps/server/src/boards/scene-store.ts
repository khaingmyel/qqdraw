import type { SceneElement, SceneFile } from "@qqdraw/shared";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db/index.ts";
import { boardFiles, boards } from "../db/schema.ts";
import { dataUrlByteLength } from "../files/data-url.ts";
import { referencedFileIds } from "../files/references.ts";
import { fileFromRow, removeBlobIfUnreferenced } from "./files.ts";
import { isUuid } from "./shared.ts";

export async function loadScene(boardId: string): Promise<{
  elements: SceneElement[];
  files: SceneFile[];
  /** Decoded size of each file, for the room's quota. */
  fileSizes: Record<string, number>;
} | null> {
  if (!isUuid(boardId)) return null;

  const [board] = await db
    .select({ elements: boards.elements })
    .from(boards)
    .where(eq(boards.id, boardId));

  if (!board) return null;

  const fileRows = await db
    .select()
    .from(boardFiles)
    .where(eq(boardFiles.boardId, boardId));

  // One disk read per file, in parallel: a board's welcome is only as slow as
  // its slowest image, not the sum of them.
  const files = await Promise.all(fileRows.map(fileFromRow));
  const fileSizes: Record<string, number> = {};

  files.forEach((file, index) => {
    if (!file) return;
    const row = fileRows[index]!;
    fileSizes[file.id] = row.sizeBytes ?? dataUrlByteLength(file.dataURL);
  });

  return {
    elements: board.elements,
    files: files.filter((file): file is SceneFile => file !== null),
    fileSizes,
  };
}

/**
 * Drops file rows the scene no longer references.
 *
 * Storage should follow the canvas, not its history. Deleting an image leaves
 * its row behind, and a row is what keeps a blob alive — so without this a
 * board only ever grows. Reconcile once the scene has settled (room eviction,
 * or `repair:files`), and the bytes on disk are what is on the board now.
 *
 * Safe to be aggressive: the client re-sends a file the server is missing when
 * an element still points at it, so a wrong call costs a re-upload, never a
 * blank image.
 */
export async function reconcileBoardFiles(
  boardId: string,
  elements: readonly SceneElement[],
): Promise<{ removed: number; bytes: number }> {
  const referenced = referencedFileIds(elements);

  const rows = await db
    .select()
    .from(boardFiles)
    .where(eq(boardFiles.boardId, boardId));

  const stale = rows.filter((row) => !referenced.has(row.id));
  if (stale.length === 0) return { removed: 0, bytes: 0 };

  await db
    .delete(boardFiles)
    .where(
      and(
        eq(boardFiles.boardId, boardId),
        inArray(
          boardFiles.id,
          stale.map((row) => row.id),
        ),
      ),
    );

  let bytes = 0;
  for (const row of stale) {
    bytes += row.sizeBytes ?? 0;
    if (row.sha256) await removeBlobIfUnreferenced(row.sha256);
  }

  return { removed: stale.length, bytes };
}

export async function saveScene(
  boardId: string,
  elements: readonly SceneElement[],
): Promise<void> {
  await db
    .update(boards)
    .set({ elements: [...elements], updatedAt: new Date() })
    .where(eq(boards.id, boardId));
}
