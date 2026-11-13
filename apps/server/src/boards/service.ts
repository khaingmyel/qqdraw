import type {
  BoardListItem,
  BoardMeta,
  BoardVisibility,
  SceneElement,
  SceneFile,
} from "@qqdraw/shared";
import { MAX_BOARD_TITLE_LENGTH } from "@qqdraw/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import { boardFiles, boardMembers, boards, type BoardRow } from "../db/schema.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function toMeta(
  row: Pick<
    BoardRow,
    "id" | "title" | "visibility" | "ownerId" | "createdAt" | "updatedAt"
  >,
): BoardMeta {
  return {
    id: row.id,
    title: row.title,
    visibility: row.visibility,
    ownerId: row.ownerId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function normalizeTitle(title: string | undefined): string {
  const trimmed = (title ?? "").trim().slice(0, MAX_BOARD_TITLE_LENGTH);
  return trimmed.length > 0 ? trimmed : "Untitled board";
}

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

export async function createBoard(
  title: string | undefined,
  ownerId: string,
  visibility: BoardVisibility = "public",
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

export async function getBoard(id: string): Promise<BoardMeta | null> {
  if (!isUuid(id)) return null;

  const [row] = await db.select().from(boards).where(eq(boards.id, id));
  return row ? toMeta(row) : null;
}

export async function isBoardMember(
  boardId: string,
  userId: string,
): Promise<boolean> {
  if (!isUuid(boardId) || !isUuid(userId)) return false;

  const [row] = await db
    .select({ userId: boardMembers.userId })
    .from(boardMembers)
    .where(
      and(
        eq(boardMembers.boardId, boardId),
        eq(boardMembers.userId, userId),
      ),
    );

  return row !== undefined;
}

/**
 * The access rule, in one place.
 *
 * `public` is the original product: the link is the invitation and a guest with
 * no account may open and draw on it. `private` narrows that to the owner plus
 * anyone with a row in `board_members`.
 *
 * A viewer who may not see a private board gets `null` — the same answer as a
 * board that does not exist. Distinguishing the two would turn this endpoint
 * into an oracle for "is there a private board with this id", which the ids are
 * deliberately unguessable to prevent anyway.
 */
export async function boardForViewer(
  id: string,
  userId: string | null,
): Promise<BoardMeta | null> {
  if (!isUuid(id)) return null;

  const [row] = await db.select().from(boards).where(eq(boards.id, id));
  if (!row) return null;
  if (row.visibility === "public") return toMeta(row);

  if (userId === null) return null;
  if (row.ownerId === userId) return toMeta(row);
  if (await isBoardMember(id, userId)) return toMeta(row);

  return null;
}

/**
 * Everyone allowed to stay in a private board's live room: the owner and the
 * invited members. Used to evict guests the moment a board turns private.
 */
export async function boardAudience(id: string): Promise<Set<string>> {
  const audience = new Set<string>();
  if (!isUuid(id)) return audience;

  const [board] = await db
    .select({ ownerId: boards.ownerId })
    .from(boards)
    .where(eq(boards.id, id));

  if (board?.ownerId) audience.add(board.ownerId);

  const members = await db
    .select({ userId: boardMembers.userId })
    .from(boardMembers)
    .where(eq(boardMembers.boardId, id));

  for (const member of members) audience.add(member.userId);

  return audience;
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

  const rows = await db
    .delete(boards)
    .where(eq(boards.id, id))
    .returning({ id: boards.id });

  return rows.length > 0;
}

export async function loadScene(boardId: string): Promise<{
  elements: SceneElement[];
  files: SceneFile[];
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

  return {
    elements: board.elements,
    files: fileRows.map((file) => ({
      id: file.id,
      mimeType: file.mimeType,
      dataURL: file.dataUrl,
      created: file.createdAt.getTime(),
      version: file.version === null ? undefined : Number(file.version),
    })),
  };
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

export async function saveFiles(
  boardId: string,
  files: readonly SceneFile[],
): Promise<void> {
  if (files.length === 0) return;

  await db
    .insert(boardFiles)
    .values(
      files.map((file) => ({
        id: file.id,
        boardId,
        mimeType: file.mimeType,
        dataUrl: file.dataURL,
        version: file.version === undefined ? null : String(file.version),
      })),
    )
    .onConflictDoNothing();
}

export async function listFileIds(boardId: string): Promise<string[]> {
  const rows = await db
    .select({ id: boardFiles.id })
    .from(boardFiles)
    .where(eq(boardFiles.boardId, boardId));

  return rows.map((row) => row.id);
}
