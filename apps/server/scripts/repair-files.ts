/**
 * Keeps the file store honest.
 *
 *   bun run --cwd apps/server repair:files            # report only
 *   bun run --cwd apps/server repair:files --apply    # adopt and prune
 *
 * Two jobs, because the store can drift in two directions.
 *
 * A row written before the blob store still carries its bytes in `data_url`.
 * Adopting them gives that row a `sha256` like every other, so the column can
 * eventually be dropped. This also happens lazily when a board is opened; the
 * script is for finishing the job in one pass.
 *
 * A row for a file nothing on the canvas points at is history, not content: a
 * deleted image leaves it behind, and while it exists its blob cannot be
 * collected. Reconciling each board against its own scene makes storage follow
 * the canvas. The room does the same thing when it is evicted, so this is for
 * boards nobody has opened since.
 *
 * A blob no row names is garbage — a board was deleted, or a file id was
 * replaced — and can go. A blob younger than the grace window is left alone: a
 * save writes the bytes before the row that names them, so an upload in flight
 * looks exactly like an orphan for a moment.
 *
 * A row whose blob is missing is reported and left untouched. The bytes are
 * gone and nothing here can bring them back; deleting the row would quietly
 * remove a picture from someone's board, which is not a repair.
 */
import { eq, isNotNull } from "drizzle-orm";
import { db, sql } from "../src/db/index.ts";
import { boardFiles, boards } from "../src/db/schema.ts";
import { reconcileBoardFiles } from "../src/boards/service.ts";
import { decodeDataUrl } from "../src/files/data-url.ts";
import { fileStore } from "../src/files/index.ts";
import { referencedFileIds } from "../src/files/references.ts";

const apply = process.argv.includes("--apply");
const GRACE_MS = 10 * 60_000;

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;

async function adoptLegacyRows(): Promise<{ adopted: number; bytes: number }> {
  const rows = await db
    .select()
    .from(boardFiles)
    .where(isNotNull(boardFiles.dataUrl));

  let adopted = 0;
  let bytes = 0;

  for (const row of rows) {
    const decoded = decodeDataUrl(row.dataUrl!);
    if (!decoded) {
      console.warn(`  skipped ${row.boardId}/${row.id}: not a data URL`);
      continue;
    }

    if (!apply) {
      adopted += 1;
      bytes += decoded.bytes.byteLength;
      continue;
    }

    const blob = await fileStore.put(decoded.bytes);
    await db
      .update(boardFiles)
      .set({ sha256: blob.sha256, sizeBytes: blob.sizeBytes, dataUrl: null })
      .where(sql`${boardFiles.boardId} = ${row.boardId} and ${boardFiles.id} = ${row.id}`);

    adopted += 1;
    bytes += blob.sizeBytes;
  }

  return { adopted, bytes };
}

async function collectOrphans(): Promise<{ removed: number; bytes: number }> {
  const named = new Set(
    (
      await db
        .selectDistinct({ sha256: boardFiles.sha256 })
        .from(boardFiles)
        .where(isNotNull(boardFiles.sha256))
    ).flatMap((row) => (row.sha256 ? [row.sha256] : [])),
  );

  const blobs = await fileStore.list();
  const now = Date.now();
  let removed = 0;
  let bytes = 0;
  let waiting = 0;

  for (const blob of blobs) {
    if (named.has(blob.sha256)) continue;

    if (now - blob.modifiedAt < GRACE_MS) {
      waiting += 1;
      continue;
    }

    if (apply) await fileStore.remove(blob.sha256);
    removed += 1;
    bytes += blob.sizeBytes;
  }

  if (waiting > 0) {
    console.log(
      `  left ${waiting} young blob${waiting === 1 ? "" : "s"} alone (possible upload in flight)`,
    );
  }

  return { removed, bytes };
}

async function reconcileUnusedRows(): Promise<{ removed: number; bytes: number }> {
  const boardRows = await db
    .select({ id: boards.id, elements: boards.elements })
    .from(boards);

  let removed = 0;
  let bytes = 0;

  for (const board of boardRows) {
    const referenced = referencedFileIds(board.elements);
    const rows = await db
      .select()
      .from(boardFiles)
      .where(eq(boardFiles.boardId, board.id));

    const stale = rows.filter((row) => !referenced.has(row.id));
    if (stale.length === 0) continue;

    if (!apply) {
      removed += stale.length;
      bytes += stale.reduce((sum, row) => sum + (row.sizeBytes ?? 0), 0);
      continue;
    }

    const result = await reconcileBoardFiles(board.id, board.elements);
    removed += result.removed;
    bytes += result.bytes;
  }

  return { removed, bytes };
}

async function reportMissing(): Promise<number> {
  const rows = await db
    .select({
      boardId: boardFiles.boardId,
      id: boardFiles.id,
      sha256: boardFiles.sha256,
    })
    .from(boardFiles)
    .where(isNotNull(boardFiles.sha256));

  let missing = 0;
  for (const row of rows) {
    if (!row.sha256) continue;
    if (await fileStore.has(row.sha256)) continue;

    missing += 1;
    console.warn(
      `  missing blob for ${row.boardId}/${row.id} (${row.sha256.slice(0, 12)}…)`,
    );
  }

  return missing;
}

async function main() {
  console.log(`file store: ${fileStore.dir}`);
  console.log(`mode: ${apply ? "apply" : "report only (pass --apply)"}\n`);

  const legacy = await adoptLegacyRows();
  console.log(
    `  ${apply ? "adopted" : "to adopt"} ${legacy.adopted} legacy row${legacy.adopted === 1 ? "" : "s"} (${mb(legacy.bytes)})`,
  );

  const unused = await reconcileUnusedRows();
  console.log(
    `  ${apply ? "removed" : "to remove"} ${unused.removed} file row${unused.removed === 1 ? "" : "s"} no element points at (${mb(unused.bytes)})`,
  );

  const orphans = await collectOrphans();
  console.log(
    `  ${apply ? "removed" : "to remove"} ${orphans.removed} orphaned blob${orphans.removed === 1 ? "" : "s"} (${mb(orphans.bytes)})`,
  );

  const missing = await reportMissing();
  if (missing > 0) {
    console.log(`  ${missing} row${missing === 1 ? "" : "s"} point at a blob that is gone`);
  }

  console.log("\ndone");
  await sql.end();
}

void main();
