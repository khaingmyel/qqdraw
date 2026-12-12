import type {
  BoardListItem,
  BoardMeta,
  BoardVisibility,
} from "@qqdraw/shared";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import { boardFiles, boards, users } from "../db/schema.ts";
import { removeBlobIfUnreferenced } from "./files.ts";
import { isUuid, normalizeTitle, toMeta } from "./shared.ts";

export async function listBoards(ownerId: string): Promise<BoardListItem[]> {
  const rows = await db
    .select({
      id: boards.id,
      title: boards.title,
      visibility: boards.visibility,
      ownerId: boards.ownerId,
      createdAt: boards.createdAt,
      updatedAt: boards.updatedAt,
      elementCount: sql<number>`coalesce(jsonb_array_length(${boards.elements}), 0)`,
    })
    .from(boards)
    .where(eq(boards.ownerId, ownerId))
    .orderBy(desc(boards.updatedAt));

  return rows.map((row) => ({
    ...toMeta(row),
    elementCount: Number(row.elementCount),
  }));
}

/**
 * How many boards an account owns. Used by the platform board limit; the count
 * is a cheap indexed aggregate, not a scene read.
 */
export async function countBoardsOwnedBy(ownerId: string): Promise<number> {
  if (!isUuid(ownerId)) return 0;

  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(boards)
    .where(eq(boards.ownerId, ownerId));

  return Number(row?.n ?? 0);
}

export async function createBoard(
  title: string | undefined,
  ownerId: string,
  visibility: BoardVisibility = "private",
): Promise<BoardMeta> {
  const [row] = await db
    .insert(boards)
    .values({ title: normalizeTitle(title), ownerId, visibility })
    .returning();

  return toMeta(row!);
}

/**
 * The ownership check for metadata writes, without loading the scene.
 *
 * `null` means "no such board" (404); a row with a different owner means
 * "not yours" (403). Boards created before accounts existed have a null owner
 * and are therefore writable by nobody — they remain reachable by link, which
 * is what they always were.
 */
export async function boardOwner(
  id: string,
): Promise<{ ownerId: string | null } | null> {
  if (!isUuid(id)) return null;

  const [row] = await db
    .select({ ownerId: boards.ownerId })
    .from(boards)
    .where(eq(boards.id, id));

  return row ?? null;
}

/**
 * The owner's display name, so a guest waiting at the door knows who has to let
 * them in. A board with no owner (pre-accounts) has nobody to name.
 */
export async function boardHostName(
  ownerId: string | null,
): Promise<string | null> {
  if (ownerId === null || !isUuid(ownerId)) return null;

  const [row] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, ownerId));

  return row?.name ?? null;
}

export async function getBoard(id: string): Promise<BoardMeta | null> {
  if (!isUuid(id)) return null;

  const [row] = await db.select().from(boards).where(eq(boards.id, id));
  return row ? toMeta(row) : null;
}

type BoardPatch = {
  title?: string;
  visibility?: BoardVisibility;
};

/**
 * Metadata writes. Every patch bumps `updatedAt` so the gallery's ordering
 * reflects the last thing that actually happened to the board.
 */
export async function updateBoard(
  id: string,
  patch: BoardPatch,
): Promise<BoardMeta | null> {
  if (!isUuid(id)) return null;

  const set: Partial<typeof boards.$inferInsert> = { updatedAt: new Date() };
  if (patch.title !== undefined) set.title = normalizeTitle(patch.title);
  if (patch.visibility !== undefined) set.visibility = patch.visibility;

  const [row] = await db
    .update(boards)
    .set(set)
    .where(eq(boards.id, id))
    .returning();

  return row ? toMeta(row) : null;
}

export async function deleteBoard(id: string): Promise<boolean> {
  if (!isUuid(id)) return false;

  // Blobs are named by content and shared across boards, so note which ones
  // this board used before its rows cascade away, then collect the ones nothing
  // else names.
  const shas = await db
    .selectDistinct({ sha256: boardFiles.sha256 })
    .from(boardFiles)
    .where(eq(boardFiles.boardId, id));

  const rows = await db
    .delete(boards)
    .where(eq(boards.id, id))
    .returning({ id: boards.id });

  if (rows.length === 0) return false;

  for (const row of shas) {
    if (row.sha256) await removeBlobIfUnreferenced(row.sha256);
  }

  return true;
}
